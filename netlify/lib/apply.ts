import { createHash } from 'node:crypto';
import { sql, getLimits, istToday, istTime } from './db';
import { HttpError, type User } from './auth';
import { readEntry, type Action, type Reading, type VoiceNote } from './ai';
import { describe, type Ask } from './verify';
import { addDays, carScore, isDay, matchName, withBone, GYM_MAX_STAY } from './util';
import { normBrand, normSeries } from '../../src/diecast';
import { dueBetween, payingFor } from '../../src/bills';
import { sendPush } from './push';

const rupee = (v: number) => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const r1 = (v: unknown) => Math.round(Number(v ?? 0) * 10) / 10;
const NUT = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const;
const bonePct = (pct?: number | null) => (pct && pct > 0 && pct < 100 ? Math.round(pct) : null);
const carYear = (y: unknown) => (Number.isInteger(y) && (y as number) >= 1950 && (y as number) <= 2100 ? (y as number) : null);

// Which section each kind of voice entry needs; the admin turns sections on per user.
const NEEDS: Record<string, string> = {
  expense: 'expenses', food: 'food', food_repeat: 'food', diecast_add: 'diecast', diecast_want: 'diecast', diecast_check: 'diecast', gym: 'gym', weight: 'gym',
  bill_paid: 'bills',
};
export const SECTION_NAMES: Record<string, string> = { expenses: 'Money', bills: 'Bills', food: 'Food', gym: 'Gym', diecast: 'Diecast' };

type Made =
  | { t: 'expenses' | 'foods' | 'cars'; id: number }
  | { t: 'wish'; id: number; prev?: Record<string, unknown> }
  | { t: 'paid'; id: number; prev: string | null; none: boolean }
  | { t: 'gym' | 'weight'; day: string; prev: boolean | number | null };
type Counts = { saved: number; review: number; unsupported: number };
type Pending = Ask & { line: string };

async function context(user: User) {
  const [cats, accs, mine, past, bills] = await Promise.all([
    sql`SELECT id, name FROM categories WHERE user_id = ${user.id}`,
    sql`SELECT id, name FROM accounts WHERE user_id = ${user.id}`,
    sql`SELECT * FROM my_foods WHERE user_id = ${user.id}`,
    // The category each item went into last time, so a disagreement on category follows the user's own books.
    sql`SELECT DISTINCT ON (lower(e.item)) lower(e.item) AS item, c.name FROM expenses e JOIN categories c ON c.id = e.category_id
        WHERE e.user_id = ${user.id} ORDER BY lower(e.item), e.id DESC LIMIT 500`,
    sql`SELECT id, item AS name FROM recurring WHERE user_id = ${user.id} AND active ORDER BY id`,
  ]);
  return { cats, accs, mine, bills, past: Object.fromEntries(past.map((p: any) => [p.item, p.name])) } as
    { cats: any[]; accs: any[]; mine: any[]; bills: any[]; past: Record<string, string> };
}

export async function findCars(userId: number, name: string, wanted = false) {
  const cars = (await sql`SELECT id, name, brand, series, year, color, got_how FROM cars WHERE user_id = ${userId} AND wanted = ${wanted}`) as any[];
  return cars
    .map((c) => ({ ...c, score: carScore(name, c.name) }))
    .filter((c) => c.score >= 0.5)
    .sort((a, b) => b.score - a.score);
}

const describeCar = (c: any) => [c.brand ? `${c.brand} ${c.name}` : c.name, c.series, c.color, c.year].filter(Boolean).join(' · ');

async function saveHistory(user: User, text: string, source: string, status: string, summary: string, made: Made[], historyId?: number,
  pending: Pending[] = [], checks: unknown = null, keepTime = false) {
  if (historyId) {
    await sql`UPDATE history SET status = ${status}, summary = ${summary}, created = ${JSON.stringify(made)}, pending = ${JSON.stringify(pending)},
              checks = ${checks == null ? null : JSON.stringify(checks)}, created_at = CASE WHEN ${keepTime} THEN created_at ELSE now() END
              WHERE id = ${historyId} AND user_id = ${user.id}`;
    return historyId;
  }
  const [h] = await sql`INSERT INTO history (user_id, text, source, status, summary, created, pending, checks)
                        VALUES (${user.id}, ${text}, ${source}, ${status}, ${summary}, ${JSON.stringify(made)}, ${JSON.stringify(pending)},
                                ${checks == null ? null : JSON.stringify(checks)}) RETURNING id`;
  return h.id as number;
}

const statusOf = (c: Counts, asks: number) =>
  asks ? 'ask'
  : !c.saved && !c.review && !c.unsupported ? 'skipped'
  : c.unsupported && !c.saved && !c.review ? 'unsupported'
  : c.review ? 'needs_review'
  : c.unsupported ? 'partly' : 'saved';

const askLine = (q: Ask) =>
  q.options.length === 1 ? `Check: did you mean ${q.options[0].label}? Open Astryx to answer.` : `Check: ${q.options.map((o) => o.label).join(' or ')}? Open Astryx to pick.`;

// Said when only one AI answered, so the entry is known to be less checked.
function oneAI(m: Reading['models']) {
  const ok = (['gemini', 'groq'] as const).filter((k) => m[k] === 'ok');
  if (ok.length !== 1) return null;
  const other = ok[0] === 'gemini' ? 'groq' : 'gemini';
  if (m[other] === 'not set up' || m[other] === 'checking') return null;
  return 'Checked by one AI only, as the other did not answer. Check it in Astryx.';
}

// The same words saved again within two minutes (a double tap, or the Shortcut sending twice) are not saved twice.
async function sameAsJustNow(user: User, text: string) {
  const [d] = await sql`SELECT id, summary FROM history WHERE user_id = ${user.id} AND lower(trim(text)) = lower(trim(${text}))
                        AND status IN ('saved', 'partly', 'needs_review', 'ask') AND created_at > now() - interval '2 minutes'
                        ORDER BY id DESC LIMIT 1`;
  if (!d) return null;
  return { status: 'duplicate', message: `You said the same a moment ago, so it was not saved twice (${d.summary}). If it really was twice, add it with +.`,
           historyId: d.id as number, canUndo: false };
}

// Claimed before the AI is asked, so two copies sent at the same moment (a double tap, a Shortcut sending again) cannot both be saved.
const entryKey = (text: string, note?: VoiceNote) =>
  createHash('sha256').update(note ? note.data : 't:' + text.trim().toLowerCase()).digest('hex');
async function claimEntry(user: User, key: string) {
  const r = await sql`INSERT INTO recent_entries (user_id, key) VALUES (${user.id}, ${key})
                      ON CONFLICT (user_id, key) DO UPDATE SET at = now() WHERE recent_entries.at < now() - interval '2 minutes'
                      RETURNING 1`;
  return r.length > 0;
}
const releaseEntry = (user: User, key: string) => sql`DELETE FROM recent_entries WHERE user_id = ${user.id} AND key = ${key}`;

const istDay = (t: string | Date) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

type Env = { user: User; ctx: Awaited<ReturnType<typeof context>>; today: string; source: string; text: string };

// Saves one checked entry. Used for what both AIs settled and for the user's answer to a question.
async function applyAction(env: Env, a: Action): Promise<{ line: string; made: Made[]; kind: keyof Counts }> {
  const { user, ctx, today, source } = env;
  const day = isDay(a.date) && a.date <= today ? a.date : today;
  const has = (section: string) => user.sections.includes(section);
  const need = NEEDS[a.intent];
  if (need && !has(need)) return { line: `${SECTION_NAMES[need]} is not turned on for you. Ask the admin.`, made: [], kind: 'unsupported' };
  const other = ctx.cats.find((c) => c.name === 'Other');
  const catId = (name?: string | null) => (matchName(ctx.cats, name) ?? other)?.id ?? null;
  // With only one account there is nothing to ask, so it is used.
  const accId = (name?: string | null) => (matchName(ctx.accs, name) ?? (ctx.accs.length === 1 ? ctx.accs[0] : undefined))?.id ?? null;
  const made: Made[] = [];

  if (a.intent === 'expense' && a.item) {
    const amount = a.amount != null && a.amount > 0 ? a.amount : null;
    const acc = accId(a.account);
    const [e] = await sql`INSERT INTO expenses (user_id, item, amount, category_id, account_id, spent_on, source)
                          VALUES (${user.id}, ${a.item}, ${amount}, ${catId(a.category)}, ${acc}, ${day}, ${source}) RETURNING id`;
    made.push({ t: 'expenses', id: e.id });
    if (amount == null) return { line: `${a.item}: amount missing`, made, kind: 'review' };
    return { line: `${rupee(amount)} ${a.item}${acc ? '' : ' (account not set)'}`, made, kind: 'saved' };
  }

  if (a.intent === 'food' && a.food) {
    const qty = a.qty && a.qty > 0 ? a.qty : 1;
    // A saved food is used only when both say "with bone" or both do not.
    const mf = matchName(ctx.mine.filter((m) => withBone(m.name) === withBone(a.food!)), a.food);
    const v = mf
      ? Object.fromEntries(NUT.map((k) => [k, Number(mf[k]) * qty]))
      : { calories: a.calories, protein: a.protein_g, carbs: a.carbs_g, fat: a.fat_g, fiber: a.fiber_g, sugar: a.sugar_g };
    const name = mf?.name ?? (a.cooked === 'raw' && !/\b(raw|uncooked)\b/i.test(a.food) ? `${a.food} (raw)` : a.food);
    // A saved food is one serving of the user's own numbers, so its weight is not known.
    const grams = !mf && a.grams && a.grams > 0 ? r1(a.grams) : null;
    const [f] = await sql`INSERT INTO foods (user_id, name, qty, grams, meal, calories, protein, carbs, fat, fiber, sugar, from_my_foods, eaten_on, source)
                          VALUES (${user.id}, ${name}, ${qty}, ${grams}, ${a.meal ?? 'snack'}, ${r1(v.calories)}, ${r1(v.protein)}, ${r1(v.carbs)},
                                  ${r1(v.fat)}, ${r1(v.fiber)}, ${r1(v.sugar)}, ${!!mf}, ${day}, ${source}) RETURNING id`;
    made.push({ t: 'foods', id: f.id });
    // AI nutrition is an estimate from food tables, and says so; a saved food is the user's own numbers.
    const bone = mf ? null : bonePct(a.bone_pct);
    const note = mf ? '' : ` (estimate${bone ? `, about ${bone}% bone weight left out` : ''})`;
    return { line: `${name}${qty !== 1 ? ' × ' + qty : ''}${grams ? ` · ${grams} g` : ''}: ${r1(v.protein)}g protein, ${Math.round(Number(v.calories ?? 0))} kcal${note}`, made, kind: 'saved' };
  }

  if (a.intent === 'food_repeat') {
    const from = isDay(a.from_date) && a.from_date < day ? a.from_date : addDays(day, -1);
    const rows = a.meal
      ? await sql`SELECT * FROM foods WHERE user_id = ${user.id} AND eaten_on = ${from} AND meal = ${a.meal} ORDER BY id`
      : await sql`SELECT * FROM foods WHERE user_id = ${user.id} AND eaten_on = ${from} ORDER BY id`;
    for (const r of rows) {
      const [f] = await sql`INSERT INTO foods (user_id, name, qty, grams, meal, calories, protein, carbs, fat, fiber, sugar, from_my_foods, eaten_on, source)
                            VALUES (${user.id}, ${r.name}, ${r.qty}, ${r.grams}, ${r.meal}, ${r.calories}, ${r.protein}, ${r.carbs}, ${r.fat}, ${r.fiber}, ${r.sugar},
                                    ${r.from_my_foods}, ${day}, ${source}) RETURNING id`;
      made.push({ t: 'foods', id: f.id });
    }
    if (!rows.length) return { line: `No ${a.meal ?? 'food'} found on ${from}`, made, kind: 'review' };
    return { line: `Repeated ${a.meal ?? 'all meals'} from ${from}: ${rows.map((r) => r.name).join(', ')}`, made, kind: 'saved' };
  }

  if (a.intent === 'diecast_add' && a.car_name) {
    const gotHow = a.got_how ?? 'bought';
    const brand = normBrand(a.car_brand) ?? 'Hot Wheels';
    const series = normSeries(a.car_series);
    const year = carYear(a.car_year);
    // Only Hot Wheels cars have a series; one with none is a Mainline car.
    const line = brand === 'Hot Wheels' ? series ?? 'Mainline' : null;
    const price = gotHow === 'bought' && a.amount != null && a.amount > 0 ? a.amount : null;
    // A car bought before Astryx keeps its price for the diecast total but stays out of this month's expenses.
    const toExpense = price != null && a.to_expense === true && has('expenses');
    let expenseId: number | null = null;
    if (toExpense) {
      const [e] = await sql`INSERT INTO expenses (user_id, item, amount, category_id, account_id, spent_on, source)
                            VALUES (${user.id}, ${brand + ' ' + a.car_name}, ${price}, ${catId('Diecast')}, ${accId(a.account)}, ${day}, ${source}) RETURNING id`;
      expenseId = e.id;
      made.push({ t: 'expenses', id: e.id });
    }
    const priceNote = price == null ? '' : ` · ${rupee(price)}${toExpense ? ', added to expenses' : ', not added to expenses'}`;
    const wish = (await findCars(user.id, a.car_name, true)).find((c) => c.score >= 0.75);
    if (wish) {
      const [prev] = await sql`SELECT got_how, gift_from, price, expense_id, to_expense, color, series, brand, year, photo_wanted FROM cars WHERE id = ${wish.id} AND user_id = ${user.id}`;
      // The wishlist car's own brand decides: a Hot Wheels one keeps its series unless another line is said.
      await sql`UPDATE cars SET wanted = FALSE, got_how = ${gotHow}, gift_from = ${a.gift_from ?? null}, price = ${price}, expense_id = ${expenseId},
                to_expense = ${toExpense}, color = COALESCE(${a.car_color ?? null}, color), series = CASE WHEN COALESCE(brand, ${brand}) <> 'Hot Wheels' THEN series WHEN ${series}::text IS NULL OR ${series}::text = 'Mainline' THEN COALESCE(series, 'Mainline') ELSE ${series}::text END,
                brand = COALESCE(brand, ${brand}), year = COALESCE(${year}, year), photo_wanted = (photo_v IS NULL)
                WHERE id = ${wish.id} AND user_id = ${user.id}`;
      made.push({ t: 'wish', id: wish.id, prev });
      return { line: `Diecast added: ${wish.name} (moved from your wishlist)${priceNote}`, made, kind: 'saved' };
    }
    const dupes = await findCars(user.id, a.car_name);
    // The photo is looked up later by the checked casting name, not by the words heard.
    const [c] = await sql`INSERT INTO cars (user_id, name, brand, series, year, color, got_how, gift_from, price, to_expense, expense_id, photo_wanted)
                          VALUES (${user.id}, ${a.car_name}, ${brand}, ${line}, ${year}, ${a.car_color ?? null},
                                  ${gotHow}, ${a.gift_from ?? null}, ${price}, ${toExpense}, ${expenseId}, TRUE) RETURNING id`;
    made.push({ t: 'cars', id: c.id });
    return {
      line: `Diecast added: ${brand} ${a.car_name}${gotHow === 'gift' ? ' (gift)' : ''}${priceNote}` +
        (dupes.length ? ` — you already had ${dupes.length}: ${dupes.slice(0, 2).map(describeCar).join('; ')}` : ''),
      made, kind: 'saved',
    };
  }

  if (a.intent === 'diecast_want' && a.car_name) {
    const wantBrand = normBrand(a.car_brand) ?? 'Hot Wheels';
    const owned = await findCars(user.id, a.car_name);
    const listed = await findCars(user.id, a.car_name, true);
    if (owned.length) return { line: `You already have it: ${owned.slice(0, 2).map(describeCar).join('; ')}`, made, kind: 'saved' };
    if (listed.length) return { line: `Already on your wishlist: ${listed[0].name}`, made, kind: 'saved' };
    const [c] = await sql`INSERT INTO cars (user_id, name, brand, series, year, color, wanted, photo_wanted)
                          VALUES (${user.id}, ${a.car_name}, ${wantBrand}, ${wantBrand === 'Hot Wheels' ? normSeries(a.car_series) ?? 'Mainline' : null},
                                  ${carYear(a.car_year)}, ${a.car_color ?? null}, TRUE, TRUE) RETURNING id`;
    made.push({ t: 'cars', id: c.id });
    return { line: `Added to wishlist: ${a.car_name}`, made, kind: 'saved' };
  }

  if (a.intent === 'diecast_check' && a.car_name) {
    const found = await findCars(user.id, a.car_name);
    const listed = await findCars(user.id, a.car_name, true);
    return {
      line: (found.length ? `Yes, you have ${found.length}: ${found.slice(0, 3).map(describeCar).join('; ')}` : `No, you don't have ${a.car_name} yet.`) +
        (listed.length ? ` It's on your wishlist.` : ''),
      made, kind: 'saved',
    };
  }

  // "I paid Netflix": no more reminders for that due date. The expense, if any, is added on the due date by the bill itself.
  if (a.intent === 'bill_paid' && a.item) {
    const hit = matchName(ctx.bills, a.item) ?? ctx.bills.map((b) => ({ ...b, s: carScore(a.item!, b.name) })).filter((b) => b.s >= 0.5).sort((x, y) => y.s - x.s)[0];
    if (!hit) return { line: `No bill named "${a.item}" in Bills`, made, kind: 'review' };
    const [b] = await sql`SELECT * FROM recurring WHERE id = ${hit.id} AND user_id = ${user.id}`;
    const due = payingFor(b, today);
    await sql`UPDATE recurring SET paid_for = ${due}, paid_none = FALSE WHERE id = ${b.id}`;
    made.push({ t: 'paid', id: b.id, prev: b.paid_for ?? null, none: !!b.paid_none });
    const when = due ? new Date(due + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
    return { line: `Marked paid: ${b.item}${when ? ` (due ${when})` : ''}. No more reminders for it this time.`, made, kind: 'saved' };
  }

  if (a.intent === 'gym') {
    const went = a.went !== false;
    const [old] = await sql`SELECT went FROM gym_days WHERE user_id = ${user.id} AND day = ${day}`;
    await sql`INSERT INTO gym_days (user_id, day, went) VALUES (${user.id}, ${day}, ${went})
              ON CONFLICT (user_id, day) DO UPDATE SET went = ${went}`;
    made.push({ t: 'gym', day, prev: old ? old.went : null });
    return { line: went ? 'Gym day marked' : 'Gym skipped', made, kind: 'saved' };
  }

  if (a.intent === 'weight' && a.kg && a.kg >= 20 && a.kg <= 300) {
    const [old] = await sql`SELECT kg FROM weights WHERE user_id = ${user.id} AND day = ${day}`;
    await sql`INSERT INTO weights (user_id, day, kg) VALUES (${user.id}, ${day}, ${r1(a.kg)})
              ON CONFLICT (user_id, day) DO UPDATE SET kg = ${r1(a.kg)}`;
    made.push({ t: 'weight', day, prev: old ? Number(old.kg) : null });
    return { line: `Weight ${r1(a.kg)} kg saved`, made, kind: 'saved' };
  }

  return { line: `Not supported: "${a.text ?? env.text}". Please contact the admin.`, made, kind: 'unsupported' };
}

// With a voice note, text starts empty and becomes what the AI heard.
type Result = { status: string; message: string; historyId?: number; canUndo: boolean; heard?: string };
// Runs work after the reply has gone (Netlify's waitUntil), or right away when there is none.
export type Later = (job: Promise<unknown>) => void;

export async function handleSentence(user: User, text: string, source: 'voice' | 'typed', historyId?: number, started = Date.now(), note?: VoiceNote, later?: Later): Promise<Result> {
  const ctx = await context(user);
  const today = istToday();
  let key: string | null = null;
  if (!historyId) {
    if (!note) {
      const same = await sameAsJustNow(user, text);
      if (same) return same;
    }
    key = entryKey(text, note);
    if (!(await claimEntry(user, key))) {
      const same = note ? null : await sameAsJustNow(user, text);
      return same ?? { status: 'duplicate', canUndo: false,
        message: note ? 'The same recording came in a moment ago, so it was not saved twice.' : 'The same words came in a moment ago, so they were not saved twice.' };
    }
  }
  const aiCtx = {
    today,
    now: istTime(),
    categories: ctx.cats.map((c) => c.name),
    accounts: ctx.accs.map((a) => a.name),
    myFoods: ctx.mine.map((m) => m.name),
    bills: ctx.bills.map((b) => b.name),
  };
  let reading: Reading;
  try {
    reading = await readEntry(user, note ?? text, aiCtx, started, ctx.past, !!later);
    if (note) text = reading.heard;
  } catch (e: any) {
    if (!(e instanceof HttpError)) console.error(e);
    // Nothing was saved, so sending it again must work.
    if (key) await releaseEntry(user, key);
    if (note && e?.heard) text = e.heard;
    // Nothing was heard, so there is nothing to keep for a retry.
    if (note && !text) {
      const limit = e instanceof HttpError && e.status === 429 && /limit|used all/.test(e.message);
      return { status: 'failed', message: `${e instanceof HttpError ? e.message : 'Something went wrong.'}${limit ? '' : ' Try again.'}`, canUndo: false };
    }
    const waiting = e instanceof HttpError && e.status === 429;
    const message = `${e instanceof HttpError ? e.message : 'Something went wrong.'} Saved in History, tap Retry ${waiting ? 'after the reset' : 'to try again'}.`;
    const id = await saveHistory(user, text, source, waiting ? 'waiting' : 'failed', message, [], historyId);
    return { status: waiting ? 'waiting' : 'failed', message, historyId: id, canUndo: false };
  }
  if (note && !historyId) {
    const same = await sameAsJustNow(user, text);
    if (same) {
      // The second AI's call is still counted.
      if (reading.later) later?.(reading.later);
      return { ...same, heard: text };
    }
  }

  const env: Env = { user, ctx, today, source, text };
  const out = await applyReading(env, reading);
  const id = await saveHistory(user, text, source, out.status, out.message, out.made, historyId, out.pending, out.checks);
  if (reading.later) {
    const job = recheck(env, id, reading, out);
    if (later) later(job); else await job.catch((e) => console.error('second check failed', e));
  }
  return { status: out.status, message: out.message, historyId: id, canUndo: out.made.length > 0, heard: note ? text : undefined };
}

const CHECKING = 'The second AI is checking this entry. Try again in a moment.';

type Applied = { status: string; message: string; made: Made[]; pending: Pending[]; checks: unknown };

// Saves what the AIs settled; what they could not settle is not saved: the user picks in the app.
async function applyReading(env: Env, reading: Reading, made: Made[] = []): Promise<Applied> {
  const lines: string[] = [];
  const counts: Counts = { saved: 0, review: 0, unsupported: 0 };
  const { save, asks, info } = reading.verdict;
  for (const c of save) {
    const r = await applyAction(env, c.action);
    lines.push(r.line);
    made.push(...r.made);
    counts[r.kind]++;
  }
  for (const t of info) { counts.unsupported++; lines.push(`Not supported: "${t || env.text}". Please contact the admin.`); }
  const pending: Pending[] = asks.map((q) => ({ ...q, line: askLine(q) }));
  for (const q of pending) lines.push(q.line);
  if (!save.length && !info.length && !pending.length) { counts.unsupported++; lines.push('Not supported. Please contact the admin.'); }
  const one = oneAI(reading.models);
  if (one) lines.push(one);
  const checks = {
    models: reading.models,
    judged: reading.judged,
    counts,
    items: save.map((c) => ({ what: describe(c.action), confidence: c.confidence, how: c.how })),
  };
  return { status: statusOf(counts, pending.length), message: lines.join(' · '), made, pending, checks };
}

// The numbers the person said, per entry: when the second AI changes one of these, they are told.
const saidKey = (a: Action) => JSON.stringify([a.intent, a.amount ?? null, a.qty ?? 1, a.kg ?? null, a.went !== false, a.date ?? null]);
const said = (r: Reading) => JSON.stringify(r.verdict.save.map((c) => saidKey(c.action)).sort());
// Defaults left out, so "qty 1" and no qty are the same answer.
const tidy = (a: object) => Object.fromEntries(Object.entries(a)
  .filter(([k, v]) => v != null && v !== '' && !(k === 'qty' && v === 1) && !(k === 'went' && v === true))
  .sort(([x], [y]) => x.localeCompare(y)));
const whole = (r: Reading) => JSON.stringify([r.verdict.save.map((c) => JSON.stringify(tidy(c.action))).sort(), r.verdict.asks.length, [...r.verdict.info].sort()]);

// What the entry's rows hold now, to see whether the person changed them while the second AI was reading.
async function snapshot(user: User, made: Made[]) {
  const out: unknown[] = [];
  for (const m of made) {
    if (m.t === 'expenses') out.push((await sql`SELECT * FROM expenses WHERE id = ${m.id} AND user_id = ${user.id}`)[0] ?? null);
    else if (m.t === 'foods') out.push((await sql`SELECT * FROM foods WHERE id = ${m.id} AND user_id = ${user.id}`)[0] ?? null);
    // Photo columns change on their own after a car is added, so they are left out.
    else if (m.t === 'cars' || m.t === 'wish') out.push((await sql`SELECT name, brand, series, year, color, got_how, gift_from, price, to_expense, wanted, expense_id
                                                                     FROM cars WHERE id = ${m.id} AND user_id = ${user.id}`)[0] ?? null);
    else if (m.t === 'paid') out.push((await sql`SELECT paid_for, paid_none FROM recurring WHERE id = ${m.id} AND user_id = ${user.id}`)[0] ?? null);
    else if (m.t === 'gym') out.push((await sql`SELECT went FROM gym_days WHERE user_id = ${user.id} AND day = ${m.day}`)[0] ?? null);
    else if (m.t === 'weight') out.push((await sql`SELECT kg FROM weights WHERE user_id = ${user.id} AND day = ${m.day}`)[0] ?? null);
  }
  return JSON.stringify(out);
}

const checkPush = (env: Env, title: string, body: string) =>
  sendPush(env.user.id, { title, body: `"${env.text}": ${body}`.slice(0, 180), url: '/?open=history' }).catch((e) => console.error('push failed', e));

// The slower AI's answer, after the reply went out. If it agrees, only the check is noted. If not, the checked result
// replaces the quick one, and the person gets a notification when a number they said changed or a question needs them.
// Undone, answered or edited in the meantime: the person's own change stays.
async function recheck(env: Env, id: number, quick: Reading, saved: Applied) {
  const before = await snapshot(env.user, saved.made);
  const full = await quick.later!;
  // Notes the check; false when the entry was undone, answered or changed in the meantime.
  const note = async (summary: string) => (await sql`UPDATE history SET checks = ${JSON.stringify({ ...(saved.checks as object), models: full.models, judged: full.judged })}, summary = ${summary}
              WHERE id = ${id} AND user_id = ${env.user.id} AND summary = ${saved.message} AND status = ${saved.status} AND pending = ${JSON.stringify(saved.pending)}::jsonb RETURNING id`).length > 0;
  if (whole(full) === whole(quick)) {
    const one = oneAI(full.models);
    await note(one ? saved.message + ' · ' + one : saved.message);
    return;
  }
  if ((await snapshot(env.user, saved.made)) !== before) {
    if ((await note(saved.message)) && (full.verdict.asks.length || said(full) !== said(quick))) {
      const other = [...full.verdict.save.map((c) => describe(c.action)), ...full.verdict.asks.map(askLine)].join(' · ');
      await checkPush(env, 'Please check an entry', `you changed it, so it was kept. The other AI read: ${other}`);
    }
    return;
  }
  // Claimed first: Undo and answers wait while it is replaced, and a change by the person since stops it.
  const claimed = await sql`UPDATE history SET status = 'working', tried_at = now()
                            WHERE id = ${id} AND user_id = ${env.user.id} AND summary = ${saved.message} AND status = ${saved.status}
                              AND pending = ${JSON.stringify(saved.pending)}::jsonb RETURNING id`;
  if (!claimed.length) return;
  const made: Made[] = [];
  let out: Applied;
  try {
    await undoMade(env.user, saved.made);
    out = await applyReading(env, full, made);
  } catch (e) {
    console.error('second check failed', e);
    // Nothing half-done is left: what was saved goes, and the entry waits for Retry.
    await undoMade(env.user, made).catch(() => {});
    await undoMade(env.user, saved.made).catch(() => {});
    const msg = 'Something went wrong while checking this entry. Saved in History, tap Retry to try again.';
    await saveHistory(env.user, env.text, env.source, 'failed', msg, [], id, [], null, true);
    await checkPush(env, 'An entry was not saved', msg);
    return;
  }
  await saveHistory(env.user, env.text, env.source, out.status, out.message, out.made, id, out.pending, out.checks, true);
  if (out.pending.length || said(full) !== said(quick)) {
    await checkPush(env, out.pending.length ? 'Please check an entry' : 'An entry was corrected', out.message);
  }
}

// The user's answer to a question the two AIs could not settle. pick = null skips it.
export async function answerHistory(user: User, id: number, n: number, pick: number | null) {
  const [h] = await sql`SELECT * FROM history WHERE id = ${id} AND user_id = ${user.id}`;
  if (!h) throw new HttpError(404, 'Not found');
  const pending = (h.pending ?? []) as Pending[];
  const q = pending.find((x) => x.n === n);
  if (h.status === 'working') throw new HttpError(409, CHECKING);
  if (!q || h.status === 'undone') throw new HttpError(409, 'Already answered');
  const opt = pick == null ? null : q.options[pick];
  if (pick != null && !opt) throw new HttpError(400, 'Pick one of the choices');
  // Only this question is taken off, so another one can be answered at the same time, and two taps on this one cannot both save.
  const claimed = await sql`UPDATE history SET pending = (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(pending) x WHERE (x->>'n')::int <> ${n})
                            WHERE id = ${id} AND user_id = ${user.id} AND status NOT IN ('undone', 'working')
                              AND EXISTS (SELECT 1 FROM jsonb_array_elements(pending) x WHERE (x->>'n')::int = ${n})
                            RETURNING id`;
  if (!claimed.length) {
    const [now] = await sql`SELECT status FROM history WHERE id = ${id} AND user_id = ${user.id}`;
    throw new HttpError(409, now?.status === 'working' ? CHECKING : 'Already answered');
  }
  let line = `Skipped: ${q.options.map((o) => o.label).join(' / ')}`;
  let made: Made[] = [];
  let kind: keyof Counts = 'saved', add = 0;
  if (opt) {
    // Saved on the day it was said, not the day it was answered.
    const r = await applyAction({ user, ctx: await context(user), today: istDay(h.created_at), source: h.source, text: h.text }, opt.action);
    line = r.line;
    made = r.made;
    kind = r.kind;
    add = 1;
  }
  // Changed in the database itself, so two answers at the same time both keep their line and their count.
  const done = await sql`UPDATE history SET
      summary = CASE WHEN position(${q.line}::text in summary) > 0
                     THEN overlay(summary placing ${line}::text from position(${q.line}::text in summary) for length(${q.line}::text))
                     ELSE summary || ' · ' || ${line}::text END,
      created = created || ${JSON.stringify(made)}::jsonb,
      checks = COALESCE(checks, '{}'::jsonb) || jsonb_build_object('counts', COALESCE(checks->'counts', '{}'::jsonb)
                 || jsonb_build_object(${kind}::text, COALESCE((checks->'counts'->>${kind}::text)::int, 0) + ${add}::int))
    WHERE id = ${id} AND user_id = ${user.id} AND status NOT IN ('undone', 'working') RETURNING id`;
  if (!done.length) {
    // Undone while this answer was saving: what it just made goes too.
    await undoMade(user, made);
    throw new HttpError(409, 'That entry was undone');
  }
  await sql`UPDATE history SET status = CASE
      WHEN jsonb_array_length(pending) > 0 THEN 'ask'
      WHEN COALESCE((checks->'counts'->>'review')::int, 0) > 0 THEN 'needs_review'
      WHEN COALESCE((checks->'counts'->>'saved')::int, 0) > 0
        THEN CASE WHEN COALESCE((checks->'counts'->>'unsupported')::int, 0) > 0 THEN 'partly' ELSE 'saved' END
      WHEN COALESCE((checks->'counts'->>'unsupported')::int, 0) > 0 THEN 'unsupported'
      ELSE 'skipped' END
    WHERE id = ${id} AND user_id = ${user.id} AND status <> 'undone'`;
  return { message: line, historyId: id, canUndo: made.length > 0 };
}

export async function undoHistory(user: User, id: number) {
  const [h] = await sql`SELECT * FROM history WHERE id = ${id} AND user_id = ${user.id}`;
  if (!h) throw new HttpError(404, 'Not found');
  if (h.status === 'undone') throw new HttpError(400, 'Already undone');
  if (h.status === 'working') throw new HttpError(409, CHECKING);
  const made = (h.created ?? []) as Made[];
  if (!made.length) throw new HttpError(400, 'Nothing to undo');
  // Claimed first, so the second AI's check cannot save the entry again at the same time.
  const claimed = await sql`UPDATE history SET status = 'undone', summary = ${'Undone: ' + h.summary}, pending = '[]'
                            WHERE id = ${id} AND user_id = ${user.id} AND status = ${h.status} AND summary = ${h.summary} RETURNING id`;
  if (!claimed.length) throw new HttpError(409, CHECKING);
  try {
    await undoMade(user, made);
  } catch (e) {
    await sql`UPDATE history SET status = ${h.status}, summary = ${h.summary}, pending = ${JSON.stringify(h.pending ?? [])} WHERE id = ${id} AND user_id = ${user.id}`;
    throw e;
  }
  return { message: 'Undone' };
}

async function undoMade(user: User, made: Made[]) {
  for (const m of [...made].reverse()) {
    if (m.t === 'cars') await sql`DELETE FROM cars WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'expenses') await sql`DELETE FROM expenses WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'foods') await sql`DELETE FROM foods WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'wish' && m.prev) {
      const p = m.prev as any;
      await sql`UPDATE cars SET wanted = TRUE, got_how = ${p.got_how}, gift_from = ${p.gift_from}, price = ${p.price}, expense_id = ${p.expense_id}, to_expense = ${p.to_expense},
                color = ${p.color}, series = ${p.series}, brand = ${p.brand}, year = ${p.year}, photo_wanted = ${p.photo_wanted} WHERE id = ${m.id} AND user_id = ${user.id}`;
    } else if (m.t === 'wish') await sql`UPDATE cars SET wanted = TRUE, price = NULL, expense_id = NULL, to_expense = FALSE WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'paid') await sql`UPDATE recurring SET paid_for = ${m.prev}, paid_none = ${m.none} WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'gym') {
      if (m.prev == null) await sql`DELETE FROM gym_days WHERE user_id = ${user.id} AND day = ${m.day}`;
      else await sql`UPDATE gym_days SET went = ${m.prev as boolean} WHERE user_id = ${user.id} AND day = ${m.day}`;
    } else if (m.t === 'weight') {
      if (m.prev == null) await sql`DELETE FROM weights WHERE user_id = ${user.id} AND day = ${m.day}`;
      else await sql`UPDATE weights SET kg = ${m.prev as number} WHERE user_id = ${user.id} AND day = ${m.day}`;
    }
  }
}

export async function retryHistory(user: User, id: number, started = Date.now(), later?: Later) {
  const [h] = await sql`UPDATE history SET status = 'working', tried_at = now()
                        WHERE id = ${id} AND user_id = ${user.id}
                          AND (status IN ('failed', 'waiting') OR (status = 'working' AND tried_at < now() - interval '1 minute'))
                        RETURNING text, source`;
  if (!h) {
    const [x] = await sql`SELECT status FROM history WHERE id = ${id} AND user_id = ${user.id}`;
    if (!x) throw new HttpError(404, 'Not found');
    throw new HttpError(409, x.status === 'working' ? 'Already trying this one' : 'This one is already saved');
  }
  try {
    return await handleSentence(user, h.text, h.source === 'voice' ? 'voice' : 'typed', id, started, undefined, later);
  } catch (e) {
    await sql`UPDATE history SET status = 'failed' WHERE id = ${id} AND user_id = ${user.id} AND status = 'working'`;
    throw e;
  }
}

const clock = (d: Date) => d.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const duration = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`);

// Called by the iPhone's Arrive and Leave automations for the user's gym.
export async function gymAuto(user: User, event: 'arrive' | 'leave') {
  const { gymMinutes } = await getLimits();
  if (event === 'arrive') {
    await sql`UPDATE users SET gym_arrived_at = now() WHERE id = ${user.id}`;
    return `At the gym since ${clock(new Date())}. Stay ${gymMinutes} min or more and it is marked when you leave.`;
  }
  // The self-join returns the arrival time from before it is cleared, so two leave calls cannot both count.
  const [r] = await sql`UPDATE users u SET gym_arrived_at = NULL FROM users old
                        WHERE u.id = ${user.id} AND old.id = u.id AND u.gym_arrived_at IS NOT NULL
                        RETURNING old.gym_arrived_at AS at`;
  if (!r?.at) return 'Left the gym, but no arrival was recorded, so nothing was marked.';
  const at = new Date(r.at), now = new Date();
  const mins = Math.round((now.getTime() - at.getTime()) / 6e4);
  if (mins < gymMinutes) return `Left after ${duration(mins)}. Less than ${gymMinutes} min, so it was not counted.`;
  if (mins > GYM_MAX_STAY) return `Arrived ${duration(mins)} ago, which looks like a missed check-in, so it was not counted.`;
  const day = istToday(at);
  const [old] = await sql`SELECT went FROM gym_days WHERE user_id = ${user.id} AND day = ${day}`;
  if (old?.went) return `Gym was already marked for today. You stayed ${duration(mins)}.`;
  await sql`INSERT INTO gym_days (user_id, day, went) VALUES (${user.id}, ${day}, TRUE)
            ON CONFLICT (user_id, day) DO UPDATE SET went = TRUE`;
  const summary = `Gym marked: ${clock(at)} to ${clock(now)} (${duration(mins)})`;
  await saveHistory(user, 'Gym check-in by location', 'auto', 'saved', summary, [{ t: 'gym', day, prev: old ? old.went : null }]);
  return summary;
}

// Keeps a bought car's price and its expense in step, when the user ticked "Add to expenses".
export async function syncCarExpense(user: User, carId: number) {
  if (!user.sections.includes('expenses')) return;
  const [car] = await sql`SELECT * FROM cars WHERE id = ${carId} AND user_id = ${user.id}`;
  if (!car) return;
  const price = car.price == null ? null : Number(car.price);
  const counts = car.to_expense && car.got_how === 'bought' && !car.wanted && price != null && price > 0;
  if (counts && car.expense_id) {
    await sql`UPDATE expenses SET amount = ${price} WHERE id = ${car.expense_id} AND user_id = ${user.id}`;
  } else if (counts) {
    const [cat] = await sql`SELECT id FROM categories WHERE user_id = ${user.id} AND name = 'Diecast'`;
    const [e] = await sql`INSERT INTO expenses (user_id, item, amount, category_id, spent_on)
                          VALUES (${user.id}, ${(car.brand ?? 'Diecast') + ' ' + car.name}, ${price}, ${cat?.id ?? null}, ${istToday()}) RETURNING id`;
    await sql`UPDATE cars SET expense_id = ${e.id} WHERE id = ${car.id}`;
  } else if (car.expense_id) {
    await sql`DELETE FROM expenses WHERE id = ${car.expense_id} AND user_id = ${user.id}`;
    if (car.got_how !== 'bought' || car.wanted) await sql`UPDATE cars SET price = NULL, to_expense = FALSE WHERE id = ${car.id}`;
  }
}

// For the manual food form: the AI fills in nutrition for what the user typed. Counts as one AI call.
export async function estimateFood(user: User, name: string, qty: number, started = Date.now(), grams: number | null = null) {
  const sentence = `I ate ${qty === 1 ? '' : `${qty} × `}${name}${grams ? `, ${grams} g in all` : ''}`;
  const r = await readEntry(user, sentence, { today: istToday(), now: istTime(), categories: ['Other'], accounts: [], myFoods: [] }, started);
  const settled = r.verdict.save.find((c) => c.action.intent === 'food')?.action;
  // When the two AIs could not agree, the form still gets numbers to start from, with a warning; the user can change them.
  const a = settled ?? r.verdict.asks.flatMap((q) => q.options.map((o) => o.action)).find((x) => x.intent === 'food');
  if (!a) throw new HttpError(422, 'The AI could not work this out as a food. Type the values yourself.');
  const bone = bonePct(a.bone_pct);
  const both = r.models.gemini === 'ok' && r.models.groq === 'ok';
  return {
    ...Object.fromEntries(NUT.map((k) => [k, r1(k === 'calories' ? a.calories : (a as any)[`${k}_g`])])),
    // The weight typed is kept; else the AI's, as said or the usual portion.
    grams: grams ?? (a.grams && a.grams > 0 ? r1(a.grams) : null),
    bone: bone ? `About ${bone}% bone weight left out.` : null,
    note: !settled ? 'The two AIs did not agree on this food. Check the values.'
      : both ? 'Estimate from food tables, checked by two AIs.' : 'Estimate from food tables, checked by one AI only. Check the values.',
    raw: a.cooked === 'raw',
  };
}

// Adds monthly bills whose day has come. The UPDATE claims the month first so two app opens cannot add it twice.
export async function runBills(user: User) {
  if (!user.sections.includes('bills') || !user.sections.includes('expenses')) return;
  const today = istToday();
  const bills = await sql`SELECT * FROM recurring WHERE user_id = ${user.id} AND active AND add_expense AND amount IS NOT NULL AND card_id IS NULL
                            AND (last_on IS NULL OR last_on < ${today})`;
  for (const b of bills) {
    const dates = dueBetween(b, b.last_on ?? addDays(`${today.slice(0, 7)}-01`, -1), today);
    // Claimed first, so two requests at the same moment do not both add them.
    const claimed = await sql`UPDATE recurring SET last_on = ${today} WHERE id = ${b.id} AND last_on IS NOT DISTINCT FROM ${b.last_on} RETURNING id`;
    if (!claimed.length || !dates.length) continue;
    await sql`INSERT INTO expenses (user_id, item, amount, category_id, account_id, spent_on, source)
              SELECT ${user.id}, ${b.item}, ${b.amount}, ${b.category_id}, ${b.account_id}, d, 'bill' FROM unnest(${dates}::date[]) AS d`;
  }
}
