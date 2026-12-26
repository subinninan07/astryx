import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { sql, ensureSchema, getLimits, getSetting, setSetting, DEFAULT_CATEGORIES, SECTIONS, quotaDay, istToday } from '../lib/db';
import {
  HttpError, makeSession, userFromRequest, userFromVoiceKey, requireAdmin,
  hashKey, newVoiceKey, photoSig, checkPhotoSig, gymSig, checkGymSig, signLink, linkSigned, USER_COLS, type User,
} from '../lib/auth';
import { handleSentence, type Later, undoHistory, retryHistory, answerHistory, syncCarExpense, runBills, gymAuto, estimateFood, SECTION_NAMES } from '../lib/apply';
import { normBrand, normSeries } from '../../src/diecast';
import { BILL_KINDS, payingFor } from '../../src/bills';
import { voiceNoteType, testAI, fixCar, pickCategory } from '../lib/ai';
import { findPhotos, fetchPhoto, serpAccount } from '../lib/photos';

// Netlify refuses request bodies over 6 MB; a minute of normal-quality recording is far smaller.
const MAX_VOICE_NOTE = 4 * 1024 * 1024;
import { monthSummary } from '../lib/summary';
import { sendPush, pushReady } from '../lib/push';
import { addMonths, isDay, isMonth, resetTimeIST, GYM_HOLD } from '../lib/util';

export const config = { path: '/api/*' };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const PIN = /^\d{4}$/;
const NAME = /^[a-zA-Z0-9._-]{3,24}$/;
const MAX_TRIES = 5;
const photos = () => getStore('car-photos');

// The admin picks which sections each user sees; at least one.
function readSections(v: unknown) {
  const out = Array.isArray(v) ? SECTIONS.filter((s) => v.includes(s)) : [];
  if (!out.length) throw new HttpError(400, 'Turn on at least one section');
  return out;
}

async function createUser(username: string, pin: string, isAdmin: boolean, sections = SECTIONS) {
  if (!NAME.test(username)) throw new HttpError(400, 'Username: 3–24 letters, numbers, dot, dash or underscore');
  if (!PIN.test(pin)) throw new HttpError(400, 'PIN must be 4 digits');
  const exists = await sql`SELECT 1 FROM users WHERE lower(username) = lower(${username})`;
  if (exists.length) throw new HttpError(409, 'That username is taken');
  const [u] = await sql`INSERT INTO users (username, pin_hash, is_admin, sections)
                        VALUES (${username}, ${await bcrypt.hash(pin, 10)}, ${isAdmin}, ${sections}) RETURNING id`;
  for (const [name, color] of DEFAULT_CATEGORIES) {
    await sql`INSERT INTO categories (user_id, name, color) VALUES (${u.id}, ${name}, ${color})`;
  }
  await sql`INSERT INTO accounts (user_id, kind, name) VALUES (${u.id}, 'cash', 'Cash')`;
  return u.id as number;
}

// Columns a user may write, per table.
const TABLES: Record<string, string[]> = {
  expenses: ['item', 'amount', 'category_id', 'account_id', 'spent_on', 'skip_account'],
  foods: ['name', 'qty', 'grams', 'meal', 'calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'eaten_on'],
  my_foods: ['name', 'calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'],
  cars: ['name', 'brand', 'series', 'year', 'color', 'got_how', 'gift_from', 'price', 'wanted', 'to_expense', 'photo_wanted'],
  categories: ['name', 'color', 'budget'],
  accounts: ['kind', 'name'],
  recurring: ['item', 'amount', 'category_id', 'account_id', 'day', 'active', 'remind', 'add_expense', 'kind', 'auto_pay', 'every', 'every_n', 'weekday', 'start_month', 'card_id', 'bill_day'],
};
// Rows of these tables belong to one section; a user without it cannot change them.
const TABLE_SECTION: Record<string, string> = { expenses: 'expenses', foods: 'food', my_foods: 'food', cars: 'diecast', recurring: 'bills' };
const REQUIRED: Record<string, string[]> = {
  expenses: ['item', 'spent_on'], foods: ['name', 'eaten_on'], my_foods: ['name'], cars: ['name'],
  categories: ['name'], accounts: ['kind', 'name'], recurring: ['item', 'day'],
};
const NUMS = new Set(['amount', 'qty', 'grams', 'calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'budget', 'price', 'year', 'day', 'category_id', 'account_id',
  'every_n', 'weekday', 'card_id', 'bill_day']);
const BOOLS = new Set(['skip_account', 'wanted', 'active', 'to_expense', 'remind', 'add_expense', 'photo_wanted', 'auto_pay']);
const DATES = new Set(['spent_on', 'eaten_on']);
const CHOICES: Record<string, string[]> = {
  got_how: ['bought', 'gift', 'other'],
  meal: ['breakfast', 'lunch', 'dinner', 'snack'],
};

function pick(table: string, body: any) {
  const cols = TABLES[table].filter((c) => body[c] !== undefined);
  const vals = cols.map((c) => {
    const v = body[c] === '' ? null : body[c];
    if (v == null) return null;
    if (NUMS.has(c)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${c.replace('_', ' ')} must be a number`);
      return n;
    }
    if (BOOLS.has(c)) return !!v;
    if (DATES.has(c) && !isDay(v)) throw new HttpError(400, 'That date is not valid');
    if (CHOICES[c] && !CHOICES[c].includes(String(v))) throw new HttpError(400, `Unknown ${c}`);
    if (table === 'cars' && c === 'brand') return normBrand(String(v));
    if (table === 'cars' && c === 'series') return normSeries(String(v));
    return String(v).trim().slice(0, 200);
  });
  return { cols, vals };
}

async function checkRow(user: User, table: string, cols: string[], vals: any[], creating: boolean) {
  const val = (c: string) => vals[cols.indexOf(c)];
  for (const c of REQUIRED[table]) {
    if ((creating || cols.includes(c)) && val(c) == null && !(creating && DATES.has(c))) throw new HttpError(400, `Please fill in ${c.replace('_', ' ')}`);
  }
  if (table === 'accounts' && cols.includes('kind') && !['bank', 'card', 'cash'].includes(val('kind'))) throw new HttpError(400, 'Unknown account type');
  if (table === 'recurring' && cols.includes('day') && !(Number.isInteger(val('day')) && val('day') >= 1 && val('day') <= 31)) throw new HttpError(400, 'Day must be 1 to 31');
  if (cols.includes('category_id') && val('category_id') != null) {
    const r = await sql`SELECT 1 FROM categories WHERE id = ${val('category_id')} AND user_id = ${user.id}`;
    if (!r.length) throw new HttpError(400, 'Unknown category');
  }
  if (cols.includes('account_id') && val('account_id') != null) {
    const r = await sql`SELECT 1 FROM accounts WHERE id = ${val('account_id')} AND user_id = ${user.id}`;
    if (!r.length) throw new HttpError(400, 'Unknown account');
  }
  // A credit card has one bill of its own.
  if (table === 'recurring' && cols.includes('card_id') && val('card_id') != null) {
    const r = await sql`SELECT 1 FROM accounts WHERE id = ${val('card_id')} AND user_id = ${user.id} AND kind = 'card'`;
    if (!r.length) throw new HttpError(400, 'Unknown credit card');
    if (creating && (await sql`SELECT 1 FROM recurring WHERE card_id = ${val('card_id')}`).length) throw new HttpError(400, 'This card already has its bill in Bills');
  }
}

const whole = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
function checkBill(b: any) {
  const every = b.every ?? 'month';
  if (!['day', 'week', 'month'].includes(every)) throw new HttpError(400, 'Unknown frequency');
  if (!whole(Number(b.every_n ?? 1), 1, 12)) throw new HttpError(400, 'Every 1 to 12 months');
  if (every === 'week' && !whole(b.weekday, 0, 6)) throw new HttpError(400, 'Pick the day of the week');
  if (b.start_month != null && !isMonth(b.start_month)) throw new HttpError(400, 'That month is not valid');
  if (b.kind != null && !BILL_KINDS.includes(b.kind)) throw new HttpError(400, 'Unknown bill type');
  if (b.bill_day != null && !whole(b.bill_day, 1, 31)) throw new HttpError(400, 'Bill day must be 1 to 31');
  // Card spends are already expenses, so paying the card bill is not added again.
  if (b.card_id != null && b.add_expense) throw new HttpError(400, 'A card bill is not added to expenses: its spends already are');
  if (b.add_expense && !(Number(b.amount) > 0)) throw new HttpError(400, 'Add the amount, or turn off "Add to my expenses"');
}

function rp(req: Request) {
  const url = new URL(req.url);
  return { rpID: url.hostname, origin: url.origin };
}

async function saveChallenge(key: string, challenge: string) {
  await sql`DELETE FROM challenges WHERE created_at < now() - interval '10 minutes'`;
  await sql`INSERT INTO challenges (key, challenge) VALUES (${key}, ${challenge})
            ON CONFLICT (key) DO UPDATE SET challenge = ${challenge}, created_at = now()`;
}
async function takeChallenge(key: string) {
  const [c] = await sql`DELETE FROM challenges WHERE key = ${key} RETURNING challenge`;
  if (!c) throw new HttpError(400, 'Face ID timed out. Try again.');
  return c.challenge as string;
}

const photoUrl = (uid: number, c: any) =>
  c.photo_v ? `/api/car-photo/${c.id}?u=${uid}&v=${c.photo_v}&s=${photoSig(uid, c.id, c.photo_v)}` : null;

const monthRange = (month: string) => [`${month}-01`, `${addMonths(month, 1)}-01`];

// Changes when something is saved from outside the app: a voice entry, an answer, a corrected entry, the gym check-in.
async function stampOf(uid: number) {
  const [s] = await sql`SELECT (SELECT COALESCE(MAX(id), 0) FROM history WHERE user_id = ${uid}) AS h,
                               (SELECT COUNT(*) FROM history WHERE user_id = ${uid} AND status = 'ask') AS q,
                               (SELECT COUNT(*) FROM gym_days WHERE user_id = ${uid} AND went) AS g,
                               (SELECT gym_arrived_at FROM users WHERE id = ${uid}) AS a,
                               (SELECT left(md5(COALESCE(string_agg(status || summary, '|' ORDER BY id), '')), 8)
                                  FROM (SELECT id, status, summary FROM history WHERE user_id = ${uid} ORDER BY id DESC LIMIT 20) x) AS c`;
  return `${s.h}.${s.q}.${s.g}.${s.a ? new Date(s.a).getTime() : 0}.${s.c}`;
}

const gymLink = (origin: string, uid: number, v: number, event: 'arrive' | 'leave') =>
  `${origin}/api/gym-auto/${event}?u=${uid}&v=${v}&s=${gymSig(uid, v)}`;

async function deletePhotos(prefix: string) {
  const store = photos();
  const { blobs } = await store.list({ prefix });
  for (const b of blobs) await store.delete(b.key);
}

async function route(req: Request, later?: Later): Promise<Response> {
  const started = Date.now();
  await ensureSchema();
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const [p0, p1, p2] = path;
  const m = req.method;
  const q = (k: string) => url.searchParams.get(k) ?? '';
  const body: any = m === 'GET' || m === 'DELETE' || p0 === 'voice-note' ? {} : await req.json().catch(() => ({}));

  // ---------- public ----------
  if (p0 === 'bootstrap' && m === 'GET') {
    const [c] = await sql`SELECT COUNT(*)::int AS n FROM users`;
    return json({ needsAdmin: c.n === 0 });
  }
  if (p0 === 'register-admin' && m === 'POST') {
    const [c] = await sql`SELECT COUNT(*)::int AS n FROM users`;
    if (c.n > 0) throw new HttpError(403, 'Admin already exists');
    const id = await createUser(String(body.username ?? ''), String(body.pin ?? ''), true);
    return json({ token: makeSession(id, 0) });
  }
  if (p0 === 'login' && m === 'POST') {
    const [u] = await sql`SELECT id, pin_hash, paused, session_v, locked_until FROM users WHERE lower(username) = lower(${String(body.username ?? '')})`;
    if (!u) throw new HttpError(401, 'Wrong username or PIN');
    if (u.locked_until && new Date(u.locked_until) > new Date()) {
      const mins = Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 6e4);
      throw new HttpError(429, `Too many wrong PINs. Try again in ${mins} min, or ask the admin to reset your PIN.`);
    }
    if (!(await bcrypt.compare(String(body.pin ?? ''), u.pin_hash))) {
      const [r] = await sql`UPDATE users SET
          failed_pins = CASE WHEN failed_pins + 1 >= ${MAX_TRIES} THEN 0 ELSE failed_pins + 1 END,
          locked_until = CASE WHEN failed_pins + 1 >= ${MAX_TRIES} THEN now() + interval '15 minutes' ELSE NULL END
        WHERE id = ${u.id} RETURNING failed_pins, locked_until`;
      if (r.locked_until) throw new HttpError(429, 'Too many wrong PINs. Try again in 15 min, or ask the admin to reset your PIN.');
      const left = MAX_TRIES - r.failed_pins;
      throw new HttpError(401, `Wrong username or PIN${left <= 2 ? `. ${left} ${left === 1 ? 'try' : 'tries'} left before a 15 min lock.` : ''}`);
    }
    if (u.paused) throw new HttpError(403, 'Your account is paused. Please contact the admin.');
    await sql`UPDATE users SET failed_pins = 0, locked_until = NULL WHERE id = ${u.id}`;
    return json({ token: makeSession(u.id, u.session_v) });
  }
  if (p0 === 'voice' && m === 'POST') {
    // Called by the iPhone Shortcut. Replies with plain text for the Shortcut to show.
    try {
      const user = await userFromVoiceKey(req);
      const text = String(body.text ?? '').trim();
      if (!text) return new Response('I did not hear anything. Try again.');
      const r = await handleSentence(user, text, 'voice', undefined, started, undefined, later);
      return new Response(r.message);
    } catch (e: any) {
      if (!(e instanceof HttpError)) console.error(e);
      return new Response(e instanceof HttpError ? e.message : 'Something went wrong. Try again.', { status: 200 });
    }
  }
  if (p0 === 'voice-note' && m === 'POST') {
    // Called by the iPhone Shortcut with a recording; the AI works out the language.
    try {
      const user = await userFromVoiceKey(req);
      const data = new Uint8Array(await req.arrayBuffer());
      if (data.length < 1000) return new Response('I did not hear anything. Try again.');
      if (data.length > MAX_VOICE_NOTE) return new Response('The recording is too long. Keep it under a minute.');
      const type = voiceNoteType(data);
      if (!type) return new Response('Astryx cannot play this recording. In the Shortcut, use Record Audio and send it as File.');
      const r = await handleSentence(user, '', 'voice', undefined, started, { data, ...type }, later);
      return new Response(r.heard ? `"${r.heard}"\n${r.message}` : r.message);
    } catch (e: any) {
      if (!(e instanceof HttpError)) console.error(e);
      return new Response(e instanceof HttpError ? e.message : 'Something went wrong. Try again.', { status: 200 });
    }
  }
  if (p0 === 'gym-auto' && (p1 === 'arrive' || p1 === 'leave') && (m === 'GET' || m === 'POST')) {
    // Called by the iPhone's location automations. Replies with plain text.
    // Chat apps fetch a pasted link to draw a preview; that must not count as arriving.
    if (/bot|facebookexternalhit|whatsapp|slack|discord|telegram|skype|preview/i.test(req.headers.get('user-agent') ?? '')) {
      return new Response('Link previews are ignored.');
    }
    try {
      const id = Number(q('u')), v = Number(q('v'));
      const rows = id && v && checkGymSig(id, v, q('s')) ? await sql.query(`SELECT ${USER_COLS}, gym_link_v FROM users WHERE id = $1`, [id]) : [];
      const u = rows[0] as (User & { gym_link_v: number }) | undefined;
      if (!u || u.gym_link_v !== v) return new Response('This gym link is not valid. Copy it again from Astryx Settings.');
      if (u.paused) return new Response('Your account is paused. Please contact the admin.');
      return new Response(await gymAuto(u, p1));
    } catch (e: any) {
      console.error(e);
      return new Response('Something went wrong. Try again.');
    }
  }
  if (p0 === 'passkey' && p1 === 'login-options' && m === 'POST') {
    const cid = randomBytes(16).toString('base64url');
    const options = await generateAuthenticationOptions({ rpID: rp(req).rpID, userVerification: 'required' });
    await saveChallenge(`auth:${cid}`, options.challenge);
    return json({ options, cid });
  }
  if (p0 === 'passkey' && p1 === 'login-verify' && m === 'POST') {
    const [key] = await sql`SELECT * FROM passkeys WHERE id = ${String(body.response?.id ?? '')}`;
    if (!key) throw new HttpError(401, 'This Face ID is not set up here. Log in with your PIN, then turn on Face ID in Settings.');
    const { rpID, origin } = rp(req);
    const v = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge: await takeChallenge(`auth:${String(body.cid ?? '')}`),
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: { id: key.id, publicKey: Buffer.from(key.public_key, 'base64url'), counter: Number(key.counter) },
    });
    if (!v.verified) throw new HttpError(401, 'Face ID failed. Use your PIN.');
    const [u] = await sql`SELECT id, username, paused, session_v FROM users WHERE id = ${key.user_id}`;
    if (u.paused) throw new HttpError(403, 'Your account is paused. Please contact the admin.');
    await sql`UPDATE passkeys SET counter = ${v.authenticationInfo.newCounter} WHERE id = ${key.id}`;
    return json({ token: makeSession(u.id, u.session_v), username: u.username });
  }
  if (p0 === 'car-photo' && p1 && m === 'GET') {
    const uid = Number(q('u')), id = Number(p1), v = Number(q('v'));
    if (!uid || !id || !v || !checkPhotoSig(uid, id, v, q('s'))) throw new HttpError(403, 'Not allowed');
    const data = await photos().get(`${uid}/${id}`, { type: 'arrayBuffer' });
    if (!data) throw new HttpError(404, 'No photo');
    return new Response(data, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
  }

  // ---------- logged in ----------
  const user = await userFromRequest(req);
  const uid = user.id;
  const needs = (section: string) => {
    if (!user.sections.includes(section)) throw new HttpError(403, `${SECTION_NAMES[section]} is not turned on for you. Ask the admin.`);
  };

  if (p0 === 'me' && m === 'GET') {
    const limits = await getLimits();
    await sql`UPDATE users SET last_seen = now() WHERE id = ${uid} AND (last_seen IS NULL OR last_seen < now() - interval '10 minutes')`;
    const [[use], [pk], [push], [all], shortcutLink, [gym]] = await Promise.all([
      sql`SELECT calls FROM ai_usage WHERE user_id = ${uid} AND day = ${quotaDay()}`,
      sql`SELECT COUNT(*)::int AS n FROM passkeys WHERE user_id = ${uid}`,
      sql`SELECT COUNT(*)::int AS n FROM push_subs WHERE user_id = ${uid}`,
      sql`SELECT COALESCE(SUM(calls),0)::int AS n FROM ai_usage WHERE day = ${quotaDay()}`,
      getSetting<string>('shortcut_link', ''),
      sql`SELECT gym_link_v, CASE WHEN gym_arrived_at > now() - ${GYM_HOLD} * interval '1 minute' THEN gym_arrived_at END AS arrived
          FROM users WHERE id = ${uid}`,
    ]);
    return json({
      user, callsToday: use?.calls ?? 0, callLimit: user.daily_limit ?? limits.perUserDaily,
      hasFaceId: pk.n > 0, hasPush: push.n > 0, pushKey: pushReady() ? process.env.VAPID_PUBLIC_KEY : null,
      resetsAt: resetTimeIST(), shortcutLink,
      gymLinks: { arrive: gymLink(url.origin, uid, gym.gym_link_v, 'arrive'), leave: gymLink(url.origin, uid, gym.gym_link_v, 'leave') },
      gymArrivedAt: gym.arrived ?? null, gymMinutes: limits.gymMinutes,
      ...(user.is_admin ? { totalToday: all.n, totalLimit: limits.totalDaily } : {}),
    });
  }
  if (p0 === 'gym-links' && m === 'POST') {
    await sql`UPDATE users SET gym_link_v = gym_link_v + 1, gym_arrived_at = NULL WHERE id = ${uid}`;
    return json({ ok: true });
  }
  // An open app asks this every few seconds; when it changes, something was saved from outside the app (a voice entry, the gym check-in).
  if (p0 === 'stamp' && m === 'GET') return json({ stamp: await stampOf(uid) });
  if (p0 === 'me' && m === 'PATCH') {
    const allowed = ['goals', 'gym_days', 'gym_time', 'total_budget', 'setup_done'];
    const cols = allowed.filter((c) => body[c] !== undefined);
    if (body.gym_time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.gym_time))) throw new HttpError(400, 'Gym time is not valid');
    if (body.total_budget != null && body.total_budget !== '' && !Number.isFinite(Number(body.total_budget))) throw new HttpError(400, 'Budget must be a number');
    if (cols.length) {
      const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
      const vals = cols.map((c) => (c === 'goals' ? JSON.stringify(body[c]) : body[c] === '' ? null : body[c]));
      await sql.query(`UPDATE users SET ${sets} WHERE id = $1`, [uid, ...vals]);
    }
    return json({ ok: true });
  }
  if (p0 === 'pin' && m === 'POST') {
    const [u] = await sql`SELECT pin_hash FROM users WHERE id = ${uid}`;
    if (!(await bcrypt.compare(String(body.old ?? ''), u.pin_hash))) throw new HttpError(400, 'Your current PIN is wrong');
    if (!PIN.test(String(body.pin ?? ''))) throw new HttpError(400, 'New PIN must be 4 digits');
    const [r] = await sql`UPDATE users SET pin_hash = ${await bcrypt.hash(String(body.pin), 10)}, session_v = session_v + 1, failed_pins = 0, locked_until = NULL
                          WHERE id = ${uid} RETURNING session_v`;
    return json({ token: makeSession(uid, r.session_v) });
  }
  if (p0 === 'data' && m === 'GET') {
    await runBills(user);
    const today = istToday();
    const month = isMonth(q('month')) ? q('month') : today.slice(0, 7);
    const [from, to] = monthRange(month);
    // Taken before the data is read: a change saved meanwhile then causes one more reload, never a missed one.
    const stamp = await stampOf(uid);
    const [expenses, categories, accounts, foods, myFoods, cars, gym, history, unassigned, recurring, weights] = await Promise.all([
      sql`SELECT * FROM expenses WHERE user_id = ${uid} AND spent_on >= ${from}::date AND spent_on < ${to}::date ORDER BY spent_on DESC, id DESC`,
      sql`SELECT * FROM categories WHERE user_id = ${uid} ORDER BY (name = 'Other'), id`,
      sql`SELECT * FROM accounts WHERE user_id = ${uid} ORDER BY kind, id`,
      sql`SELECT * FROM foods WHERE user_id = ${uid} AND eaten_on > ${today}::date - 8 ORDER BY eaten_on DESC, id DESC`,
      sql`SELECT * FROM my_foods WHERE user_id = ${uid} ORDER BY name`,
      sql`SELECT * FROM cars WHERE user_id = ${uid} ORDER BY id DESC`,
      sql`SELECT to_char(day, 'YYYY-MM-DD') AS day, went FROM gym_days WHERE user_id = ${uid} ORDER BY day`,
      sql`SELECT * FROM history WHERE user_id = ${uid} ORDER BY id DESC LIMIT 60`,
      sql`SELECT * FROM expenses WHERE user_id = ${uid} AND account_id IS NULL AND amount IS NOT NULL AND NOT skip_account ORDER BY id DESC LIMIT 20`,
      sql`SELECT * FROM recurring WHERE user_id = ${uid} ORDER BY day, id`,
      sql`SELECT to_char(day, 'YYYY-MM-DD') AS day, kg::float AS kg FROM weights WHERE user_id = ${uid} AND day > ${today}::date - 400 ORDER BY day`,
    ]);
    return json({
      stamp, month, expenses, categories, accounts, foods, myFoods, gym, history, unassigned, recurring, weights,
      cars: cars.map((c) => ({ ...c, photo_url: photoUrl(uid, c) })),
    });
  }
  // Each day's protein and calories in a month, for the Food calendar.
  // Paid (or, for a card, no bill this month): no more reminders for that due date. paid = false takes it back.
  if (p0 === 'bill-paid' && m === 'POST') {
    needs('bills');
    const [b] = await sql`SELECT * FROM recurring WHERE id = ${Number(body.id) || 0} AND user_id = ${uid}`;
    if (!b) throw new HttpError(404, 'That bill is not there any more');
    const due = body.paid === false ? null : payingFor(b, istToday());
    const none = due != null && body.none === true && b.card_id != null;
    await sql`UPDATE recurring SET paid_for = ${due}, paid_none = ${none} WHERE id = ${b.id}`;
    return json({ paid_for: due, paid_none: none });
  }
  if (p0 === 'food-days' && m === 'GET') {
    needs('food');
    const month = isMonth(q('month')) ? q('month') : istToday().slice(0, 7);
    const [from, to] = monthRange(month);
    return json(await sql`SELECT to_char(eaten_on, 'YYYY-MM-DD') AS day, SUM(protein)::float AS protein, SUM(calories)::float AS calories
                         FROM foods WHERE user_id = ${uid} AND eaten_on >= ${from}::date AND eaten_on < ${to}::date GROUP BY 1 ORDER BY 1`);
  }
  // A spend typed by hand with "AI picks": the category this item went into last time (not Other), else the AI's pick, else Other.
  if (p0 === 'expense-category' && m === 'POST') {
    needs('expenses');
    const item = String(body.item ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!item) throw new HttpError(400, 'Type the item first');
    const [past] = await sql`SELECT c.id, c.name FROM expenses e JOIN categories c ON c.id = e.category_id
                            WHERE e.user_id = ${uid} AND lower(e.item) = lower(${item}) AND c.name <> 'Other' ORDER BY e.id DESC LIMIT 1`;
    if (past) return json({ category_id: past.id, name: past.name, from: 'past' });
    const cats = await sql`SELECT id, name FROM categories WHERE user_id = ${uid} ORDER BY (name = 'Other'), id`;
    const name = await pickCategory(user, item, cats.map((c) => c.name));
    const hit = cats.find((c) => c.name === name) ?? cats.find((c) => c.name === 'Other');
    return json({ category_id: hit?.id ?? null, name: hit?.name ?? null, from: name ? 'ai' : 'none' });
  }
  if (p0 === 'foods-on' && m === 'GET') {
    if (!isDay(q('day'))) throw new HttpError(400, 'That date is not valid');
    return json(await sql`SELECT * FROM foods WHERE user_id = ${uid} AND eaten_on = ${q('day')}::date ORDER BY id DESC`);
  }
  if (p0 === 'search' && m === 'GET') {
    const term = q('q').trim().slice(0, 60);
    if (term.length < 2) return json([]);
    const like = `%${term.replace(/[%_\\]/g, '\\$&')}%`;
    const amount = /^\d+(\.\d+)?$/.test(term) ? Number(term) : -1;
    return json(await sql`SELECT * FROM expenses WHERE user_id = ${uid} AND (item ILIKE ${like} OR amount = ${amount})
                          ORDER BY spent_on DESC, id DESC LIMIT 100`);
  }
  if (p0 === 'backup' && m === 'GET') {
    const [profile] = await sql.query(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [uid]);
    const tables = ['accounts', 'categories', 'expenses', 'recurring', 'foods', 'my_foods', 'cars', 'gym_days', 'weights', 'history'];
    const out: Record<string, unknown> = { app: 'Astryx', exported_at: new Date().toISOString(), profile };
    for (const t of tables) out[t] = await sql.query(`SELECT * FROM ${t} WHERE user_id = $1`, [uid]);
    return new Response(JSON.stringify(out, null, 1), {
      headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="astryx-backup-${istToday()}.json"` },
    });
  }
  if (p0 === 'summary' && m === 'GET') {
    return json(await monthSummary(user, isMonth(q('month')) ? q('month') : istToday().slice(0, 7)));
  }
  if (p0 === 'say' && m === 'POST') {
    const text = String(body.text ?? '').trim().slice(0, 500);
    if (!text) throw new HttpError(400, 'Type something first');
    return json(await handleSentence(user, text, 'typed', undefined, started, undefined, later));
  }
  if (p0 === 'food-estimate' && m === 'POST') {
    needs('food');
    const name = String(body.name ?? '').trim().slice(0, 120);
    if (!name) throw new HttpError(400, 'Type the food first');
    const qty = Number(body.qty) > 0 ? Number(body.qty) : 1;
    const grams = Number(body.grams) > 0 && Number(body.grams) < 100000 ? Number(body.grams) : null;
    return json(await estimateFood(user, name, qty, started, grams));
  }
  if (p0 === 'history' && p1 && p2 === 'undo' && m === 'POST') return json(await undoHistory(user, Number(p1)));
  if (p0 === 'history' && p1 && p2 === 'retry' && m === 'POST') return json(await retryHistory(user, Number(p1), started, later));
  if (p0 === 'history' && p1 && p2 === 'answer' && m === 'POST') {
    const pick = body.pick == null ? null : Number(body.pick);
    if (pick != null && !Number.isInteger(pick)) throw new HttpError(400, 'Pick one of the choices');
    return json(await answerHistory(user, Number(p1), Number(body.n), pick));
  }
  if (p0 === 'gym' && p1 && m === 'PUT') {
    needs('gym');
    if (!isDay(p1) || p1 > istToday()) throw new HttpError(400, 'That date is not valid');
    await sql`INSERT INTO gym_days (user_id, day, went) VALUES (${uid}, ${p1}, ${!!body.went})
              ON CONFLICT (user_id, day) DO UPDATE SET went = ${!!body.went}`;
    return json({ ok: true });
  }
  if (p0 === 'weight' && p1) {
    needs('gym');
    if (!isDay(p1) || p1 > istToday()) throw new HttpError(400, 'That date is not valid');
    if (m === 'PUT') {
      const kg = Number(body.kg);
      if (!(kg >= 20 && kg <= 300)) throw new HttpError(400, 'Weight must be 20 to 300 kg');
      await sql`INSERT INTO weights (user_id, day, kg) VALUES (${uid}, ${p1}, ${kg}) ON CONFLICT (user_id, day) DO UPDATE SET kg = ${kg}`;
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      await sql`DELETE FROM weights WHERE user_id = ${uid} AND day = ${p1}`;
      return json({ ok: true });
    }
  }
  if (p0 === 'voice-key' && m === 'POST') {
    const key = newVoiceKey();
    await sql`UPDATE users SET voice_key_hash = ${hashKey(key)} WHERE id = ${uid}`;
    return json({ key });
  }
  if (p0 === 'passkey' && p1 === 'register-options' && m === 'POST') {
    const keys = await sql`SELECT id FROM passkeys WHERE user_id = ${uid}`;
    const opts = await generateRegistrationOptions({
      rpName: 'Astryx',
      rpID: rp(req).rpID,
      userName: user.username,
      userID: new TextEncoder().encode(String(uid)),
      excludeCredentials: keys.map((k) => ({ id: k.id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' },
    });
    await saveChallenge(`reg:${uid}`, opts.challenge);
    return json(opts);
  }
  if (p0 === 'passkey' && p1 === 'register-verify' && m === 'POST') {
    const { rpID, origin } = rp(req);
    const v = await verifyRegistrationResponse({
      response: body,
      expectedChallenge: await takeChallenge(`reg:${uid}`),
      expectedOrigin: origin,
      expectedRPID: rpID,
    });
    if (!v.verified || !v.registrationInfo) throw new HttpError(400, 'Face ID setup failed');
    const c = v.registrationInfo.credential;
    await sql`INSERT INTO passkeys (id, user_id, public_key, counter, transports)
              VALUES (${c.id}, ${uid}, ${Buffer.from(c.publicKey).toString('base64url')}, ${c.counter}, ${JSON.stringify(c.transports ?? [])})`;
    return json({ ok: true });
  }
  if (p0 === 'passkeys' && m === 'DELETE') {
    await sql`DELETE FROM passkeys WHERE user_id = ${uid}`;
    return json({ ok: true });
  }
  if (p0 === 'push') {
    if (p1 === 'subscribe' && m === 'POST') {
      const sub = body.sub;
      if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new HttpError(400, 'Bad subscription');
      await sql`INSERT INTO push_subs (endpoint, user_id, sub) VALUES (${sub.endpoint}, ${uid}, ${JSON.stringify(sub)})
                ON CONFLICT (endpoint) DO UPDATE SET user_id = ${uid}, sub = ${JSON.stringify(sub)}`;
      return json({ ok: true });
    }
    if (p1 === 'unsubscribe' && m === 'POST') {
      await sql`DELETE FROM push_subs WHERE user_id = ${uid} AND (endpoint = ${String(body.endpoint ?? '')} OR ${!body.endpoint})`;
      return json({ ok: true });
    }
    if (p1 === 'test' && m === 'POST') {
      const n = await sendPush(uid, { title: 'Astryx', body: 'Reminders are working.' });
      if (!n) throw new HttpError(400, 'No phone is set up for reminders yet');
      return json({ ok: true });
    }
  }
  if (p0 === 'diecast-fix' && m === 'POST') {
    needs('diecast');
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) throw new HttpError(400, 'Type the model name first');
    return json(await fixCar(user, { name, brand: normBrand(body.brand), series: normSeries(body.series) }));
  }
  // The "Which account paid?" sheet asks about each expense once; closing it counts as asked. They can still be set in Money.
  if (p0 === 'accounts-asked' && m === 'POST') {
    needs('expenses');
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 50);
    if (ids.length) await sql`UPDATE expenses SET skip_account = TRUE WHERE user_id = ${uid} AND account_id IS NULL AND id = ANY(${ids}::int[])`;
    return json({ ok: true });
  }
  if (p0 === 'photo-search' && m === 'GET') {
    needs('diecast');
    const name = q('name').trim().slice(0, 120);
    if (!name) throw new HttpError(400, 'Type the model name first');
    const year = Number(q('year'));
    const r = await findPhotos({ name, brand: normBrand(q('brand')), series: q('series').slice(0, 60) || null, year: year >= 1950 && year <= 2100 ? year : null, color: q('color').slice(0, 40) || null })
      .catch((e) => { console.error('photo search', e?.message ?? e); throw new HttpError(502, 'Could not search for photos right now. Try again, or upload your own photo.'); });
    const g = r.amazon ? 1 : 0;
    await sql.transaction([
      sql`INSERT INTO ai_usage (user_id, day, photos, amazon) VALUES (${uid}, ${quotaDay()}, 1, ${g})
          ON CONFLICT (user_id, day) DO UPDATE SET photos = ai_usage.photos + 1, amazon = ai_usage.amazon + ${g}`,
      ...(process.env.SERPAPI_KEY
        ? [sql`INSERT INTO settings (key, value) VALUES ('photo_amazon', ${JSON.stringify({ ok: r.amazon, error: r.amazonError ?? null, at: new Date().toISOString() })}::jsonb)
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`]
        : []),
    ]).catch((e) => console.error('photo count', e?.message ?? e));
    // Links are signed, so the photo fetcher opens only what this search found.
    return json({ site: r.site, ...(r.retry ? { retry: true } : {}), photos: r.photos.map((p) => ({ ...p, sig: signLink(p.url), ...(p.thumb ? { tsig: signLink(p.thumb) } : {}) })) });
  }
  if (p0 === 'photo-fetch' && m === 'GET') {
    needs('diecast');
    const { data, type } = await fetchPhoto(q('u'), linkSigned(q('u'), q('s')));
    return new Response(data, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=600' } });
  }
  if (p0 === 'cars' && p1 && p2 === 'photo') {
    needs('diecast');
    const [car] = await sql`SELECT id, photo_v FROM cars WHERE id = ${Number(p1)} AND user_id = ${uid}`;
    if (!car) throw new HttpError(404, 'Not found');
    if (m === 'PUT') {
      const buf = Buffer.from(String(body.data ?? ''), 'base64');
      if (buf.length < 100 || buf.length > 1_500_000 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, 'Photo must be a JPEG under 1.5 MB');
      if (body.auto === true) {
        const free = await sql`UPDATE cars SET photo_wanted = FALSE WHERE id = ${car.id} AND photo_wanted AND photo_v IS NULL RETURNING id`;
        if (!free.length) throw new HttpError(409, 'This car already has a photo');
      }
      await photos().set(`${uid}/${car.id}`, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
      // auto = picked online without the user looking, so the app asks them to check it.
      const source = typeof body.source === 'string' && /^https:\/\/([a-z0-9-]+\.fandom\.com|www\.amazon\.in)\/\S*$/.test(body.source) ? body.source.slice(0, 300) : null;
      const [r] = await sql`UPDATE cars SET photo_v = COALESCE(photo_v, 0) + 1, photo_wanted = FALSE, photo_auto = ${body.auto === true}, photo_source = ${source}
                            WHERE id = ${car.id} RETURNING id, photo_v`;
      return json({ photo_url: photoUrl(uid, r) });
    }
    if (m === 'DELETE') {
      await photos().delete(`${uid}/${car.id}`);
      await sql`UPDATE cars SET photo_v = NULL, photo_wanted = FALSE, photo_auto = FALSE, photo_source = NULL WHERE id = ${car.id}`;
      return json({ ok: true });
    }
  }

  // generic rows: /api/<table> and /api/<table>/<id>
  if (Object.hasOwn(TABLES, p0) && !p2) {
    const table = p0;
    const id = Number(p1);
    if (TABLE_SECTION[table]) needs(TABLE_SECTION[table]);
    if (m === 'POST' && !p1) {
      // Weekly and daily bills have no day of the month.
      if (table === 'recurring' && body.day == null && (body.every === 'day' || body.every === 'week')) body.day = 1;
      const { cols, vals } = pick(table, body);
      await checkRow(user, table, cols, vals, true);
      if (table === 'recurring') checkBill({ add_expense: !cols.includes('card_id') || vals[cols.indexOf('card_id')] == null, ...Object.fromEntries(cols.map((c, i) => [c, vals[i]])) });
      const extra: [string, unknown][] = [];
      if (table === 'categories') extra.push(['is_custom', true]);
      if (table === 'expenses' && vals[cols.indexOf('spent_on')] == null) extra.push(['spent_on', istToday()]);
      if (table === 'foods' && vals[cols.indexOf('eaten_on')] == null) extra.push(['eaten_on', istToday()]);
      // A new bill is added to expenses from its next due date, so one already paid is not added twice.
      if (table === 'recurring') extra.push(['last_on', istToday()], ...(cols.includes('start_month') ? [] : [['start_month', istToday().slice(0, 7)] as [string, unknown]]));
      if (table === 'recurring' && !cols.includes('add_expense') && vals[cols.indexOf('card_id')] != null) extra.push(['add_expense', false]);
      const keep = cols.map((c, i) => [c, vals[i]] as [string, unknown]).filter(([c, v]) => !(DATES.has(c) && v == null));
      const all = [...keep, ...extra];
      const [row] = await sql.query(
        `INSERT INTO ${table} (user_id, ${all.map(([c]) => c).join(', ')}) VALUES ($1, ${all.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
        [uid, ...all.map(([, v]) => v)],
      );
      if (table === 'cars') await syncCarExpense(user, row.id);
      if (table === 'recurring') await runBills(user);
      return json(row);
    }
    if (m === 'PATCH' && id) {
      const { cols, vals } = pick(table, body);
      await checkRow(user, table, cols, vals, false);
      const [old] = table === 'recurring' ? await sql`SELECT * FROM recurring WHERE id = ${id} AND user_id = ${uid}` : [];
      const next = old && { ...old, ...Object.fromEntries(cols.map((c, i) => [c, vals[i]])) };
      if (next) checkBill(next);
      if (cols.length) {
        const sets = cols.map((c, i) => `${c} = $${i + 3}`).join(', ');
        const done = await sql.query(`UPDATE ${table} SET ${sets} WHERE id = $1 AND user_id = $2 RETURNING id`, [id, uid, ...vals]);
        // A row replaced by the second AI's check is gone: the edit is refused, not lost.
        if (!done.length) throw new HttpError(404, 'This was changed or removed. Try again after the app refreshes.');
      }
      if (table === 'cars') await syncCarExpense(user, id);
      // A bill switched back on, or given new dates, starts from its next due date, so missed ones are not added all at once.
      const moved = next && ['every', 'every_n', 'day', 'weekday', 'start_month'].some((k) => String(next[k]) !== String(old[k]));
      if (next && next.active && next.add_expense && (!(old.active && old.add_expense) || moved)) {
        await sql`UPDATE recurring SET last_on = ${istToday()} WHERE id = ${id}`;
      }
      return json({ ok: true });
    }
    if (m === 'DELETE' && id) {
      if (table === 'categories') {
        const [c] = await sql`SELECT name FROM categories WHERE id = ${id} AND user_id = ${uid}`;
        if (c?.name === 'Other') throw new HttpError(400, '"Other" cannot be deleted');
      }
      if (table === 'cars') {
        const [car] = await sql`SELECT expense_id, photo_v FROM cars WHERE id = ${id} AND user_id = ${uid}`;
        if (!car) return json({ ok: true });
        await sql`DELETE FROM cars WHERE id = ${id} AND user_id = ${uid}`;
        if (q('expense') === '1' && car.expense_id) await sql`DELETE FROM expenses WHERE id = ${car.expense_id} AND user_id = ${uid}`;
        if (car.photo_v) await photos().delete(`${uid}/${id}`);
        return json({ ok: true });
      }
      await sql.query(`DELETE FROM ${table} WHERE id = $1 AND user_id = $2`, [id, uid]);
      return json({ ok: true });
    }
  }

  // ---------- admin ----------
  if (p0 === 'admin') {
    requireAdmin(user);
    const limits = await getLimits();
    if (m === 'GET' && !p1) {
      const day = quotaDay(), from = istToday().slice(0, 7) + '-01';
      // Usage per person: AI calls, entries, what they added this month, and when they last used the app.
      const users = await sql`SELECT u.id, u.username, u.is_admin, u.paused, u.daily_limit, u.sections, u.last_seen,
                                     COALESCE(a.calls, 0)::int AS calls, COALESCE(a.backup, 0)::int AS one_ai,
                                     (u.locked_until IS NOT NULL AND u.locked_until > now()) AS locked,
                                     (SELECT COALESCE(SUM(x.calls), 0)::int FROM ai_usage x WHERE x.user_id = u.id AND x.day > ${day}::date - 7) AS calls7,
                                     (SELECT COALESCE(SUM(x.calls), 0)::int FROM ai_usage x WHERE x.user_id = u.id AND x.day > ${day}::date - 30) AS calls30,
                                     (SELECT COUNT(*)::int FROM history h WHERE h.user_id = u.id AND h.created_at > now() - interval '7 days') AS entries7,
                                     (SELECT MAX(h.created_at) FROM history h WHERE h.user_id = u.id) AS last_entry,
                                     (SELECT COUNT(*)::int FROM expenses e WHERE e.user_id = u.id AND e.spent_on >= ${from}::date) AS m_expenses,
                                     (SELECT COUNT(*)::int FROM foods f WHERE f.user_id = u.id AND f.eaten_on >= ${from}::date) AS m_foods,
                                     (SELECT COUNT(*)::int FROM cars c WHERE c.user_id = u.id AND NOT c.wanted
                                        AND (c.created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${from}::date) AS m_cars,
                                     (SELECT COUNT(*)::int FROM gym_days g WHERE g.user_id = u.id AND g.went AND g.day >= ${from}::date) AS m_gym
                              FROM users u LEFT JOIN ai_usage a ON a.user_id = u.id AND a.day = ${day} ORDER BY u.id`;
      const total = users.reduce((s, u) => s + Number(u.calls), 0);
      const [b] = await sql`SELECT COALESCE(SUM(backup),0)::int AS n FROM ai_usage WHERE day = ${quotaDay()}`;
      // Each service: requests today and this month, and the limits the service itself gave.
      const [s] = await sql`SELECT
          COALESCE(SUM(gemini) FILTER (WHERE day = ${day}), 0)::int AS gemini_d, COALESCE(SUM(gemini), 0)::int AS gemini_m,
          COALESCE(SUM(groq) FILTER (WHERE day = ${day}), 0)::int AS groq_d, COALESCE(SUM(groq), 0)::int AS groq_m,
          COALESCE(SUM(whisper) FILTER (WHERE day = ${day}), 0)::int AS whisper_d, COALESCE(SUM(whisper), 0)::int AS whisper_m,
          COALESCE(SUM(photos) FILTER (WHERE day = ${day}), 0)::int AS photos_d, COALESCE(SUM(photos), 0)::int AS photos_m,
          COALESCE(SUM(amazon) FILTER (WHERE day = ${day}), 0)::int AS amazon_d, COALESCE(SUM(amazon), 0)::int AS amazon_m
        FROM ai_usage WHERE day >= date_trunc('month', ${day}::date)`;
      const [said, photoAmazon, account] = await Promise.all([
        getSetting<Record<string, any>>('service_limits', {}),
        getSetting<any>('photo_amazon', null),
        serpAccount().catch((e) => ({ error: String(e?.message ?? e).slice(0, 200) })),
      ]);
      const days = await sql`SELECT user_id, to_char(day, 'YYYY-MM-DD') AS day, calls, photos FROM ai_usage
                             WHERE day > ${day}::date - 30 AND (calls > 0 OR photos > 0 OR gemini > 0 OR groq > 0) ORDER BY day DESC`;
      return json({
        limits, users, total, days, shortcutLink: await getSetting<string>('shortcut_link', ''),
        backup: { on: !!process.env.GROQ_API_KEY, today: b.n },
        services: {
          gemini: { on: !!process.env.GEMINI_API_KEY, today: s.gemini_d, month: s.gemini_m, said: said.gemini ?? null },
          groq: { on: !!process.env.GROQ_API_KEY, today: s.groq_d, month: s.groq_m, said: said.groq ?? null },
          whisper: { on: !!process.env.GROQ_API_KEY, today: s.whisper_d, month: s.whisper_m, said: said.whisper ?? null },
          amazon: { on: !!process.env.SERPAPI_KEY, today: s.amazon_d, month: s.amazon_m, account, last: photoAmazon },
          photos: { today: s.photos_d, month: s.photos_m },
        },
      });
    }
    if (p1 === 'test' && (p2 === 'gemini' || p2 === 'groq') && m === 'POST') return json(await testAI(uid, p2));
    if (p1 === 'test' && p2 === 'amazon' && m === 'POST') {
      if (!process.env.SERPAPI_KEY) return json({ ok: false, error: 'SERPAPI_KEY is not set in Netlify' });
      const start = Date.now();
      try { const account = await serpAccount(); return json({ ok: true, ms: Date.now() - start, account }); }
      catch (e: any) { return json({ ok: false, ms: Date.now() - start, error: String(e?.message ?? e).slice(0, 200) }); }
    }
    if (p1 === 'limits' && m === 'PATCH') {
      const next = { ...limits };
      for (const k of ['perUserDaily', 'totalDaily', 'perMinute', 'maxUsers', 'gymMinutes'] as const) {
        if (body[k] != null && body[k] !== '') {
          const v = Math.floor(Number(body[k]));
          if (!(v >= 1)) throw new HttpError(400, 'Each limit must be 1 or more');
          if (k === 'gymMinutes' && !(v >= 5 && v <= 240)) throw new HttpError(400, 'Gym minimum stay must be 5 to 240 minutes');
          next[k] = v;
        }
      }
      await setSetting('limits', next);
      return json(next);
    }
    if (p1 === 'shortcut' && m === 'PATCH') {
      const link = String(body.link ?? '').trim();
      if (link && !/^https:\/\/(www\.)?icloud\.com\/shortcuts\/[A-Za-z0-9]+/.test(link)) throw new HttpError(400, 'Paste the iCloud link from Share → Copy iCloud Link');
      await setSetting('shortcut_link', link);
      return json({ ok: true });
    }
    if (p1 === 'users' && !p2 && m === 'POST') {
      const [c] = await sql`SELECT COUNT(*)::int AS n FROM users`;
      if (c.n >= limits.maxUsers) throw new HttpError(400, `Max users (${limits.maxUsers}) reached`);
      await createUser(String(body.username ?? ''), String(body.pin ?? ''), false, body.sections === undefined ? SECTIONS : readSections(body.sections));
      return json({ ok: true });
    }
    if (p1 === 'users' && p2) {
      const target = Number(p2);
      const [t] = await sql`SELECT id FROM users WHERE id = ${target}`;
      if (!t) throw new HttpError(404, 'User not found');
      if (m === 'PATCH') {
        if (body.daily_limit !== undefined) {
          const dl = body.daily_limit === null ? null : Math.floor(Number(body.daily_limit));
          if (dl !== null && !(dl >= 0)) throw new HttpError(400, 'Limit must be 0 or more');
          await sql`UPDATE users SET daily_limit = ${dl} WHERE id = ${target}`;
        }
        if (body.paused !== undefined && target !== uid) await sql`UPDATE users SET paused = ${!!body.paused} WHERE id = ${target}`;
        if (body.is_admin !== undefined && target !== uid) await sql`UPDATE users SET is_admin = ${!!body.is_admin} WHERE id = ${target}`;
        if (body.unlock) await sql`UPDATE users SET failed_pins = 0, locked_until = NULL WHERE id = ${target}`;
        if (body.sections !== undefined) await sql`UPDATE users SET sections = ${readSections(body.sections)} WHERE id = ${target}`;
        if (body.pin !== undefined) {
          if (!PIN.test(String(body.pin))) throw new HttpError(400, 'PIN must be 4 digits');
          await sql`UPDATE users SET pin_hash = ${await bcrypt.hash(String(body.pin), 10)}, session_v = session_v + 1,
                    failed_pins = 0, locked_until = NULL WHERE id = ${target}`;
        }
        return json({ ok: true });
      }
      if (m === 'DELETE') {
        if (target === uid) throw new HttpError(400, 'You cannot delete yourself');
        await deletePhotos(`${target}/`).catch((e) => console.error('photo cleanup', e));
        await sql`DELETE FROM users WHERE id = ${target}`;
        return json({ ok: true });
      }
    }
  }

  throw new HttpError(404, 'Not found');
}

// waitUntil lets the second AI's check finish after the reply has gone. Without it, the reply waits for the check.
// Work after the reply needs waitUntil; without it, the reply waits for both AIs.
export default async (req: Request, context?: { waitUntil?: (p: Promise<unknown>) => void }) => {
  const wait = context?.waitUntil?.bind(context);
  const later: Later | undefined = wait && ((job) => wait(job.catch((e) => console.error('second check failed', e))));
  try {
    return await route(req, later);
  } catch (e: any) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong. Try again.' }, 500);
  }
};
