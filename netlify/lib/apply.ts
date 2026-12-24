import { sql, istToday, istTime } from './db';
import { HttpError, type User } from './auth';
import { parseSentence, parseVoiceNote, type VoiceNote } from './ai';
import { addDays, billDates, carScore, isDay, matchName, withBone, GYM_MIN_STAY, GYM_MAX_STAY } from './util';

const rupee = (v: number) => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const r1 = (v: unknown) => Math.round(Number(v ?? 0) * 10) / 10;
const NUT = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const;

type Made =
  | { t: 'expenses' | 'foods' | 'cars'; id: number }
  | { t: 'wish'; id: number }
  | { t: 'gym' | 'weight'; day: string; prev: boolean | number | null };

async function context(user: User) {
  const [cats, accs, mine] = await Promise.all([
    sql`SELECT id, name FROM categories WHERE user_id = ${user.id}`,
    sql`SELECT id, name FROM accounts WHERE user_id = ${user.id}`,
    sql`SELECT * FROM my_foods WHERE user_id = ${user.id}`,
  ]);
  return { cats, accs, mine } as { cats: any[]; accs: any[]; mine: any[] };
}

export async function findCars(userId: number, name: string, wanted = false) {
  const cars = (await sql`SELECT id, name, series, year, color, kind, got_how FROM cars WHERE user_id = ${userId} AND wanted = ${wanted}`) as any[];
  return cars
    .map((c) => ({ ...c, score: carScore(name, c.name) }))
    .filter((c) => c.score >= 0.5)
    .sort((a, b) => b.score - a.score);
}

const describeCar = (c: any) => [c.name, c.color, c.year].filter(Boolean).join(' · ');

async function saveHistory(user: User, text: string, source: string, status: string, summary: string, made: Made[], historyId?: number) {
  if (historyId) {
    await sql`UPDATE history SET status = ${status}, summary = ${summary}, created = ${JSON.stringify(made)}, created_at = now()
              WHERE id = ${historyId} AND user_id = ${user.id}`;
    return historyId;
  }
  const [h] = await sql`INSERT INTO history (user_id, text, source, status, summary, created)
                        VALUES (${user.id}, ${text}, ${source}, ${status}, ${summary}, ${JSON.stringify(made)}) RETURNING id`;
  return h.id as number;
}

// With a voice note, text starts empty and becomes what the AI heard.
export async function handleSentence(user: User, text: string, source: 'voice' | 'typed', historyId?: number, started = Date.now(), note?: VoiceNote) {
  const ctx = await context(user);
  const today = istToday();
  const aiCtx = {
    today,
    now: istTime(),
    categories: ctx.cats.map((c) => c.name),
    accounts: ctx.accs.map((a) => a.name),
    myFoods: ctx.mine.map((m) => m.name),
  };
  let actions;
  try {
    if (note) ({ heard: text, actions } = await parseVoiceNote(user, note, aiCtx, started));
    else actions = await parseSentence(user, text, aiCtx, started);
  } catch (e: any) {
    if (!(e instanceof HttpError)) console.error(e);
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

  const lines: string[] = [];
  const made: Made[] = [];
  let saved = 0, review = 0, unsupported = 0;
  const other = ctx.cats.find((c) => c.name === 'Other');
  const catId = (name?: string | null) => (matchName(ctx.cats, name) ?? other)?.id ?? null;
  // With only one account there is nothing to ask, so it is used.
  const accId = (name?: string | null) => (matchName(ctx.accs, name) ?? (ctx.accs.length === 1 ? ctx.accs[0] : undefined))?.id ?? null;

  for (const a of actions) {
    const day = isDay(a.date) && a.date <= today ? a.date : today;

    if (a.intent === 'expense' && a.item) {
      const amount = a.amount != null && a.amount > 0 ? a.amount : null;
      const acc = accId(a.account);
      const [e] = await sql`INSERT INTO expenses (user_id, item, amount, category_id, account_id, spent_on, source)
                            VALUES (${user.id}, ${a.item}, ${amount}, ${catId(a.category)}, ${acc}, ${day}, ${source}) RETURNING id`;
      made.push({ t: 'expenses', id: e.id });
      if (amount == null) { review++; lines.push(`${a.item}: amount missing`); }
      else { saved++; lines.push(`${rupee(amount)} ${a.item}${acc ? '' : ' (account not set)'}`); }

    } else if (a.intent === 'food' && a.food) {
      const qty = a.qty && a.qty > 0 ? a.qty : 1;
      // A saved food is used only when both say "with bone" or both do not.
      const mf = matchName(ctx.mine.filter((m) => withBone(m.name) === withBone(a.food!)), a.food);
      const v = mf
        ? Object.fromEntries(NUT.map((k) => [k, Number(mf[k]) * qty]))
        : { calories: a.calories, protein: a.protein_g, carbs: a.carbs_g, fat: a.fat_g, fiber: a.fiber_g, sugar: a.sugar_g };
      const [f] = await sql`INSERT INTO foods (user_id, name, qty, meal, calories, protein, carbs, fat, fiber, sugar, from_my_foods, eaten_on, source)
                            VALUES (${user.id}, ${mf?.name ?? a.food}, ${qty}, ${a.meal ?? 'snack'}, ${r1(v.calories)}, ${r1(v.protein)}, ${r1(v.carbs)},
                                    ${r1(v.fat)}, ${r1(v.fiber)}, ${r1(v.sugar)}, ${!!mf}, ${day}, ${source}) RETURNING id`;
      made.push({ t: 'foods', id: f.id });
      saved++;
      lines.push(`${mf?.name ?? a.food}${qty !== 1 ? ' × ' + qty : ''}: ${r1(v.protein)}g protein, ${Math.round(Number(v.calories ?? 0))} kcal`);

    } else if (a.intent === 'food_repeat') {
      const from = isDay(a.from_date) && a.from_date < day ? a.from_date : addDays(day, -1);
      const rows = a.meal
        ? await sql`SELECT * FROM foods WHERE user_id = ${user.id} AND eaten_on = ${from} AND meal = ${a.meal} ORDER BY id`
        : await sql`SELECT * FROM foods WHERE user_id = ${user.id} AND eaten_on = ${from} ORDER BY id`;
      for (const r of rows) {
        const [f] = await sql`INSERT INTO foods (user_id, name, qty, meal, calories, protein, carbs, fat, fiber, sugar, from_my_foods, eaten_on, source)
                              VALUES (${user.id}, ${r.name}, ${r.qty}, ${r.meal}, ${r.calories}, ${r.protein}, ${r.carbs}, ${r.fat}, ${r.fiber}, ${r.sugar},
                                      ${r.from_my_foods}, ${day}, ${source}) RETURNING id`;
        made.push({ t: 'foods', id: f.id });
      }
      if (rows.length) { saved++; lines.push(`Repeated ${a.meal ?? 'all meals'} from ${from}: ${rows.map((r) => r.name).join(', ')}`); }
      else { review++; lines.push(`No ${a.meal ?? 'food'} found on ${from}`); }

    } else if (a.intent === 'hotwheels_add' && a.car_name) {
      const gotHow = a.got_how ?? 'bought';
      const price = gotHow === 'bought' && a.amount != null && a.amount > 0 ? a.amount : null;
      let expenseId: number | null = null;
      if (price != null) {
        const [e] = await sql`INSERT INTO expenses (user_id, item, amount, category_id, account_id, spent_on, source)
                              VALUES (${user.id}, ${'Hot Wheels ' + a.car_name}, ${price}, ${catId('Hot Wheels')}, ${accId(a.account)}, ${day}, ${source}) RETURNING id`;
        expenseId = e.id;
        made.push({ t: 'expenses', id: e.id });
      }
      const wish = (await findCars(user.id, a.car_name, true)).find((c) => c.score >= 0.75);
      if (wish) {
        await sql`UPDATE cars SET wanted = FALSE, got_how = ${gotHow}, gift_from = ${a.gift_from ?? null}, price = ${price}, expense_id = ${expenseId},
                  color = COALESCE(${a.car_color ?? null}, color), series = COALESCE(${a.car_series ?? null}, series)
                  WHERE id = ${wish.id} AND user_id = ${user.id}`;
        made.push({ t: 'wish', id: wish.id });
        lines.push(`Car added: ${wish.name} (moved from your wishlist)${price != null ? ' · ' + rupee(price) : ''}`);
      } else {
        const dupes = await findCars(user.id, a.car_name);
        const [c] = await sql`INSERT INTO cars (user_id, name, series, color, kind, got_how, gift_from, price, expense_id)
                              VALUES (${user.id}, ${a.car_name}, ${a.car_series ?? null}, ${a.car_color ?? null}, ${a.car_type ?? 'mainline'},
                                      ${gotHow}, ${a.gift_from ?? null}, ${price}, ${expenseId}) RETURNING id`;
        made.push({ t: 'cars', id: c.id });
        lines.push(`Car added: ${a.car_name}${gotHow === 'gift' ? ' (gift)' : ''}${price != null ? ' · ' + rupee(price) : ''}` +
          (dupes.length ? ` — you already had ${dupes.length}: ${dupes.slice(0, 2).map(describeCar).join('; ')}` : ''));
      }
      saved++;

    } else if (a.intent === 'hotwheels_want' && a.car_name) {
      const owned = await findCars(user.id, a.car_name);
      const listed = await findCars(user.id, a.car_name, true);
      if (owned.length) lines.push(`You already have it: ${owned.slice(0, 2).map(describeCar).join('; ')}`);
      else if (listed.length) lines.push(`Already on your wishlist: ${listed[0].name}`);
      else {
        const [c] = await sql`INSERT INTO cars (user_id, name, series, color, kind, wanted)
                              VALUES (${user.id}, ${a.car_name}, ${a.car_series ?? null}, ${a.car_color ?? null}, ${a.car_type ?? 'mainline'}, TRUE) RETURNING id`;
        made.push({ t: 'cars', id: c.id });
        lines.push(`Added to wishlist: ${a.car_name}`);
      }
      saved++;

    } else if (a.intent === 'hotwheels_check' && a.car_name) {
      const found = await findCars(user.id, a.car_name);
      const listed = await findCars(user.id, a.car_name, true);
      lines.push((found.length ? `Yes, you have ${found.length}: ${found.slice(0, 3).map(describeCar).join('; ')}` : `No, you don't have ${a.car_name} yet.`) +
        (listed.length ? ` It's on your wishlist.` : ''));
      saved++;

    } else if (a.intent === 'gym') {
      const went = a.went !== false;
      const [old] = await sql`SELECT went FROM gym_days WHERE user_id = ${user.id} AND day = ${day}`;
      await sql`INSERT INTO gym_days (user_id, day, went) VALUES (${user.id}, ${day}, ${went})
                ON CONFLICT (user_id, day) DO UPDATE SET went = ${went}`;
      made.push({ t: 'gym', day, prev: old ? old.went : null });
      saved++;
      lines.push(went ? 'Gym day marked' : 'Gym skipped');

    } else if (a.intent === 'weight' && a.kg && a.kg >= 20 && a.kg <= 300) {
      const [old] = await sql`SELECT kg FROM weights WHERE user_id = ${user.id} AND day = ${day}`;
      await sql`INSERT INTO weights (user_id, day, kg) VALUES (${user.id}, ${day}, ${r1(a.kg)})
                ON CONFLICT (user_id, day) DO UPDATE SET kg = ${r1(a.kg)}`;
      made.push({ t: 'weight', day, prev: old ? Number(old.kg) : null });
      saved++;
      lines.push(`Weight ${r1(a.kg)} kg saved`);

    } else {
      unsupported++;
      lines.push(`Not supported: "${a.text ?? text}". Please contact the admin.`);
    }
  }

  if (!actions.length) { unsupported++; lines.push('Not supported. Please contact the admin.'); }
  const status = unsupported && !saved && !review ? 'unsupported' : review ? 'needs_review' : unsupported ? 'partly' : 'saved';
  const message = lines.join(' · ');
  const id = await saveHistory(user, text, source, status, message, made, historyId);
  return { status, message, historyId: id, canUndo: made.length > 0, heard: note ? text : undefined };
}

export async function undoHistory(user: User, id: number) {
  const [h] = await sql`SELECT * FROM history WHERE id = ${id} AND user_id = ${user.id}`;
  if (!h) throw new HttpError(404, 'Not found');
  if (h.status === 'undone') throw new HttpError(400, 'Already undone');
  const made = (h.created ?? []) as Made[];
  if (!made.length) throw new HttpError(400, 'Nothing to undo');
  for (const m of [...made].reverse()) {
    if (m.t === 'cars') await sql`DELETE FROM cars WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'expenses') await sql`DELETE FROM expenses WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'foods') await sql`DELETE FROM foods WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'wish') await sql`UPDATE cars SET wanted = TRUE, price = NULL, expense_id = NULL WHERE id = ${m.id} AND user_id = ${user.id}`;
    else if (m.t === 'gym') {
      if (m.prev == null) await sql`DELETE FROM gym_days WHERE user_id = ${user.id} AND day = ${m.day}`;
      else await sql`UPDATE gym_days SET went = ${m.prev as boolean} WHERE user_id = ${user.id} AND day = ${m.day}`;
    } else if (m.t === 'weight') {
      if (m.prev == null) await sql`DELETE FROM weights WHERE user_id = ${user.id} AND day = ${m.day}`;
      else await sql`UPDATE weights SET kg = ${m.prev as number} WHERE user_id = ${user.id} AND day = ${m.day}`;
    }
  }
  await sql`UPDATE history SET status = 'undone', summary = ${'Undone: ' + h.summary} WHERE id = ${id}`;
  return { message: 'Undone' };
}

export async function retryHistory(user: User, id: number, started = Date.now()) {
  const [h] = await sql`SELECT * FROM history WHERE id = ${id} AND user_id = ${user.id}`;
  if (!h) throw new HttpError(404, 'Not found');
  if (h.status !== 'failed' && h.status !== 'waiting') throw new HttpError(400, 'This one is already saved');
  return handleSentence(user, h.text, h.source === 'voice' ? 'voice' : 'typed', id, started);
}

const clock = (d: Date) => d.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const duration = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`);

// Called by the iPhone's Arrive and Leave automations for the user's gym.
export async function gymAuto(user: User, event: 'arrive' | 'leave') {
  if (event === 'arrive') {
    await sql`UPDATE users SET gym_arrived_at = now() WHERE id = ${user.id}`;
    return `At the gym since ${clock(new Date())}. Stay ${GYM_MIN_STAY} min or more and it is marked when you leave.`;
  }
  // The self-join returns the arrival time from before it is cleared, so two leave calls cannot both count.
  const [r] = await sql`UPDATE users u SET gym_arrived_at = NULL FROM users old
                        WHERE u.id = ${user.id} AND old.id = u.id AND u.gym_arrived_at IS NOT NULL
                        RETURNING old.gym_arrived_at AS at`;
  if (!r?.at) return 'Left the gym, but no arrival was recorded, so nothing was marked.';
  const at = new Date(r.at), now = new Date();
  const mins = Math.round((now.getTime() - at.getTime()) / 6e4);
  if (mins < GYM_MIN_STAY) return `Left after ${duration(mins)}. Less than ${GYM_MIN_STAY} min, so it was not counted.`;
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

// Keeps a bought car's price and its expense in step.
export async function syncCarExpense(user: User, carId: number) {
  const [car] = await sql`SELECT * FROM cars WHERE id = ${carId} AND user_id = ${user.id}`;
  if (!car) return;
  const price = car.price == null ? null : Number(car.price);
  const counts = car.got_how === 'bought' && !car.wanted && price != null && price > 0;
  if (counts && car.expense_id) {
    await sql`UPDATE expenses SET amount = ${price} WHERE id = ${car.expense_id} AND user_id = ${user.id}`;
  } else if (counts) {
    const [cat] = await sql`SELECT id FROM categories WHERE user_id = ${user.id} AND name = 'Hot Wheels'`;
    const [e] = await sql`INSERT INTO expenses (user_id, item, amount, category_id, spent_on)
                          VALUES (${user.id}, ${'Hot Wheels ' + car.name}, ${price}, ${cat?.id ?? null}, ${istToday()}) RETURNING id`;
    await sql`UPDATE cars SET expense_id = ${e.id} WHERE id = ${car.id}`;
  } else if (car.expense_id) {
    await sql`DELETE FROM expenses WHERE id = ${car.expense_id} AND user_id = ${user.id}`;
    if (car.got_how !== 'bought' || car.wanted) await sql`UPDATE cars SET price = NULL WHERE id = ${car.id}`;
  }
}

// Adds monthly bills whose day has come. The UPDATE claims the month first so two app opens cannot add it twice.
export async function runBills(user: User) {
  const today = istToday();
  const bills = await sql`SELECT * FROM recurring WHERE user_id = ${user.id} AND active AND (last_month IS NULL OR last_month < ${today.slice(0, 7)})`;
  for (const b of bills) {
    const dates = billDates(Number(b.day), b.last_month, today);
    if (!dates.length) continue;
    const claimed = await sql`UPDATE recurring SET last_month = ${dates[dates.length - 1].slice(0, 7)}
                              WHERE id = ${b.id} AND last_month IS NOT DISTINCT FROM ${b.last_month} RETURNING id`;
    if (!claimed.length) continue;
    for (const d of dates) {
      await sql`INSERT INTO expenses (user_id, item, amount, category_id, account_id, spent_on, source)
                VALUES (${user.id}, ${b.item}, ${b.amount}, ${b.category_id}, ${b.account_id}, ${d}, 'bill')`;
    }
  }
}
