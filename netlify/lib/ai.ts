import { GoogleGenAI, Type } from '@google/genai';
import { sql, getLimits, quotaDay } from './db';
import { HttpError, type User } from './auth';
import { resetTimeIST, likeness } from './util';
import { BRANDS, HW_SERIES, normBrand, normSeries } from '../../src/diecast';
import { verify, foodIssues, boneCheck, numbersIn, saidNumber, type Checked, type Evidence, type Verdict } from './verify';

export type Action = {
  intent: 'expense' | 'food' | 'food_repeat' | 'diecast_add' | 'diecast_want' | 'diecast_check' | 'gym' | 'weight' | 'bill_paid' | 'unsupported';
  item?: string | null;
  amount?: number | null;
  category?: string | null;
  account?: string | null;
  food?: string | null;
  qty?: number | null;
  meal?: string | null;
  grams?: number | null;
  cooked?: string | null;
  method?: string | null;
  calories?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  fiber_g?: number | null;
  sugar_g?: number | null;
  bone_pct?: number | null;
  car_name?: string | null;
  car_series?: string | null;
  car_color?: string | null;
  car_brand?: string | null;
  car_year?: number | null;
  to_expense?: boolean | null;
  got_how?: string | null;
  gift_from?: string | null;
  went?: boolean | null;
  kg?: number | null;
  from_date?: string | null;
  date?: string | null;
  text?: string | null;
  doubt?: string | null;
};

const INTENTS = ['expense', 'food', 'food_repeat', 'diecast_add', 'diecast_want', 'diecast_check', 'gym', 'weight', 'bill_paid', 'unsupported'];
const n = { type: Type.NUMBER, nullable: true };
const s = { type: Type.STRING, nullable: true };

const SCHEMA = {
  type: Type.OBJECT,
  properties: {
    actions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          intent: { type: Type.STRING, enum: INTENTS },
          item: s, amount: n, category: s, account: s,
          food: s, qty: n, meal: { type: Type.STRING, nullable: true, enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
          grams: n, cooked: { type: Type.STRING, nullable: true, enum: ['cooked', 'raw'] }, method: s,
          calories: n, protein_g: n, carbs_g: n, fat_g: n, fiber_g: n, sugar_g: n, bone_pct: n,
          car_name: s, car_series: s, car_color: s,
          car_brand: s, car_year: n,
          to_expense: { type: Type.BOOLEAN, nullable: true },
          got_how: { type: Type.STRING, nullable: true, enum: ['bought', 'gift', 'other'] },
          gift_from: s,
          went: { type: Type.BOOLEAN, nullable: true },
          kg: n, from_date: s, date: s, text: s, doubt: s,
        },
        required: ['intent'],
      },
    },
  },
  required: ['actions'],
};
const VOICE_SCHEMA = { ...SCHEMA, properties: { heard: { type: Type.STRING }, ...SCHEMA.properties }, required: ['heard', 'actions'] };

export type VoiceNote = { data: Uint8Array<ArrayBuffer>; mime: string; ext: string };

// Works out the recording type from its first bytes, since the Shortcut's content-type can't be trusted.
export function voiceNoteType(b: Uint8Array): { mime: string; ext: string } | null {
  const s = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (s(4, 4) === 'ftyp') return { mime: 'audio/mp4', ext: 'm4a' };
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WAVE') return { mime: 'audio/wav', ext: 'wav' };
  if (s(0, 4) === 'FORM' && (s(8, 4) === 'AIFF' || s(8, 4) === 'AIFC')) return { mime: 'audio/aiff', ext: 'aiff' };
  if (s(0, 4) === 'OggS') return { mime: 'audio/ogg', ext: 'ogg' };
  if (s(0, 4) === 'fLaC') return { mime: 'audio/flac', ext: 'flac' };
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { mime: 'audio/aac', ext: 'aac' };
  if (s(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { mime: 'audio/mp3', ext: 'mp3' };
  return null;
}

type Ctx = { today: string; now: string; categories: string[]; accounts: string[]; myFoods: string[]; bills?: string[] };

// The same rule for voice entries and for a spend typed by hand.
const PICK_CATEGORY = `Pick the most specific one that fits, as an accountant would
  (e.g. petrol is Fuel, an auto or cab is Transportation, vegetables or milk bought are Groceries, a meal or snack is Food & Dining,
  Netflix is Subscriptions, a phone recharge is Mobile & Internet, when those are in the list); if none fits, use "Other".`;

function prompt(ctx: Ctx) {
  return `You turn one spoken sentence into tracker actions for an Indian user. Money is in rupees.
The sentence can be in any language or a mix (e.g. Hindi, Malayalam, Tamil, Hinglish), in any script, and may be casual, cut short or have speech-to-text mistakes.
Always write item, food, car_name, car_brand, car_series, car_color and gift_from in English (names in English letters), so they match earlier entries.
Today is ${ctx.today}, time now ${ctx.now} (IST).
First work out what each part of the sentence is about. Then fill it in the way the expert for that part would:
- money: a careful accountant who keeps clean personal books.
- food: a qualified Indian dietitian who knows Kerala and other regional cooking.
- diecast: an expert diecast collector who knows the line-ups of ${BRANDS.join(', ')} and other brands.
Accuracy comes first:
- Copy every number exactly as said, as digits ("two fifty" = 250, "1.5k" = 1500, "one lakh" = 100000). If the user corrects themselves ("20, no 30"), use the correction.
- Never invent a detail that was not said: leave it null. Only nutrition and the usual portion may be estimated.
- doubt = a short note when an important detail was unclear (a number or name you could not make out, or two possible meanings); else null.
Return one action per thing said. Allowed intents:
- expense: money spent. item = a short, clear name for what was bought; fix speech-to-text mistakes (e.g. "Yefon" -> "Earphone"). amount only if a number was said, else null. Never guess a price.
  category must be exactly one of: ${ctx.categories.join(', ')}. ${PICK_CATEGORY}
  account = how it was paid, only if the sentence names it, using the closest of: ${ctx.accounts.join(', ') || '(none)'}; else null.
- food: something eaten or drunk. Fill qty, meal (from words or the time of day), grams, cooked, method and nutrition totals for the whole amount eaten.
  Food is cooked unless the user says raw or uncooked: people say what they ate, not the raw ingredient. "200 g tapioca" is boiled tapioca (kappa),
  "150 g chicken" is cooked chicken, "200 g beef" is cooked beef, "200 g rice" is cooked rice. cooked = "raw" only when raw or uncooked was said (then use raw values), else "cooked".
  method = boiled, steamed, fried, grilled, roasted, baked or curry when said or clear from the dish (e.g. beef fry, fish curry), else null and use a plain home-cooked value.
  grams = the weight or ml eaten as said; with no amount said, the usual Indian portion, e.g. 1 roti about 40 g,
  1 katori dal or curry about 150 g, 1 plate cooked rice about 150 g, 1 egg about 50 g, 1 glass milk about 250 ml.
  Know Kerala dishes (puttu, appam, idiyappam, kappa, parotta, beef fry, meen curry, avial, thoran, kadala curry, payasam) and the usual home recipe of each.
  Nutrition (calories, protein_g, carbs_g, fat_g, fiber_g, sugar_g) comes from standard tables for the cooked food: IFCT 2017 (Indian Food Composition Tables),
  else USDA FoodData Central. Count the gravy, coconut and the oil or ghee the dish is normally cooked with. Calories must fit protein, carbs and fat.
  If the food matches one of the user's saved foods (${ctx.myFoods.join(', ') || 'none'}), set food to that exact name.
  Meat or fish with bone: when the sentence says it had bone (with bone, bone-in) or names a cut that always has bone (ribs, chops, wings, chicken drumstick, leg piece,
  T-bone, shank, curry cut, fish steak with bone), the weight said includes the bone, which is not eaten. grams keeps the weight said; count nutrition only for the edible meat:
  take off the usual bone share for that cut (e.g. ribs about 35%, chicken curry cut about 30%, drumstick about 30%, wings about 45%, chops about 25%), so 200 g beef ribs is about 130 g of meat.
  Then write food as "<name> (with bone)", e.g. "Beef ribs (with bone)", and set bone_pct to the share taken off (e.g. 35).
  Plain meat with no bone said and no bony cut named (e.g. "100 g chicken", "chicken breast", "keema") is boneless: bone_pct = null.
  A drink bought for money (e.g. Red Bull) is both an expense and a food.
- food_repeat: the user ate the same as before, e.g. "same breakfast as yesterday". meal = that meal (null = the whole day). from_date = the day to copy (YYYY-MM-DD).
- diecast_add: a diecast model car the user got, of any brand. As the collector, write car_name as the real casting name that brand sells it under,
  fixing a misheard or wrong name (e.g. "Nissan GTS" when the casting is "Nissan Skyline GT-R"). Fix it only when you are sure; otherwise keep the words said.
  car_brand = one of ${BRANDS.join(', ')}, or the brand said if it is another one. If no brand is said, use Hot Wheels, unless only another brand makes that model.
  car_series: only for Hot Wheels, one of ${HW_SERIES.join(', ')} (TH = Treasure Hunt, STH = Super Treasure Hunt), or the series said; for other brands always null.
  If no series is said for Hot Wheels: the line this casting is sold in, which is Mainline unless the casting is only made in another line (never guess Treasure Hunt or Super Treasure Hunt).
  car_color and car_year (the model's year) only if said. "Hot Wheels Red Bull" means the Red Bull racing car, not the drink.
  got_how = gift if it was a gift (gift_from = who), else bought. If a price was said, put it in amount (and account if named). Do NOT return a separate expense for the car.
  to_expense = true only when the car was just bought (today, or on a day that was said, e.g. "I bought it yesterday for 300").
  false when the user is adding a car they already had to the collection (e.g. "add my old Skyline, it cost 300", "I have the Supra").
- diecast_want: the user wants a model or asks to add it to the wishlist. car_name, car_brand and car_series as above.
- diecast_check: the user asks if they already have a model. car_name and car_brand as above.
- bill_paid: the user says they paid, or it got debited, one of their bills (subscriptions, rent, EMI, SIP, insurance, card bills): ${ctx.bills?.join(', ') || 'none'}.
  item = that bill's exact name from this list. Do NOT also return an expense for it: the bill adds its own expense.
- gym: the user went (went=true) or skipped (went=false) the gym.
- weight: the user's body weight. kg = the weight in kg (convert pounds).
- unsupported: anything else. text = that part of the sentence.
date: YYYY-MM-DD only if a different day was said for when it happened (e.g. yesterday), else null.`;
}

const VOICE_NOTE = '\nThe sentence comes as a voice note. heard = what was said, written in English, with every number exactly as said.';

// A third look, only for foods where the two AIs gave numbers that do not agree or that failed a check.
const JUDGE = `You are a qualified Indian dietitian checking estimates other dietitians made for foods the user ate. The user's own words are in "sentence".
For each food, give the right values for the whole amount eaten, from standard tables (IFCT 2017 for Indian food, USDA FoodData Central for others).
Rules: food is cooked unless the sentence says raw or uncooked. With bone, grams is the weight said (bone included) and nutrition counts only the edible part;
bone_pct = the bone share taken off; plain meat is boneless. Count gravy, coconut and cooking oil. Calories must fit protein, carbs and fat (4, 4 and 9 kcal per gram).
Keep an estimate that is right, or correct it when it is off. Return every id you were given.`;
const JUDGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    foods: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { id: { type: Type.NUMBER }, grams: n, calories: n, protein_g: n, carbs_g: n, fat_g: n, fiber_g: n, sugar_g: n, bone_pct: n },
        required: ['id'],
      },
    },
  },
  required: ['foods'],
};
const JUDGE_SHAPE = `
Reply with JSON only, in this shape: {"foods":[{"id":0,"grams":200,"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"fiber_g":0,"sugar_g":0,"bone_pct":null}]}.`;

export async function checkLimits(user: User) {
  const limits = await getLimits();
  const day = quotaDay();
  const [mine] = await sql`SELECT calls FROM ai_usage WHERE user_id = ${user.id} AND day = ${day}`;
  const myLimit = user.daily_limit ?? limits.perUserDaily;
  if ((mine?.calls ?? 0) >= myLimit) throw new HttpError(429, `Daily voice limit reached. It resets at ${resetTimeIST()} IST. You can still add entries by hand.`);
  const [[all], [minute], [rest]] = await Promise.all([
    sql`SELECT COALESCE(SUM(calls),0)::int AS total FROM ai_usage WHERE day = ${day}`,
    sql`SELECT COUNT(*)::int AS c FROM ai_calls WHERE at > now() - interval '60 seconds'`,
    sql`SELECT value FROM settings WHERE key = 'ai_rest'`,
  ]);
  if (all.total >= limits.totalDaily) throw new HttpError(429, `The app has used all its AI calls for today. It resets at ${resetTimeIST()} IST.`);
  return { busy: minute.c >= limits.perMinute, rest: (rest?.value ?? {}) as Record<string, string> };
}

// Requests sent to each service for one entry, and what the services said about their limits.
type Tally = { gemini: number; groq: number; whisper: number; limits: Record<string, unknown> };
const newTally = (): Tally => ({ gemini: 0, groq: 0, whisper: 0, limits: {} });

// Groq tells its limits in every answer: requests per day (and left today), tokens per minute.
function groqLimits(h: Headers) {
  const n = (k: string) => { const v = h.get(k); return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
  const perDay = n('x-ratelimit-limit-requests');
  return perDay == null ? null : { perDay, leftToday: n('x-ratelimit-remaining-requests'), tokensPerMinute: n('x-ratelimit-limit-tokens'), at: new Date().toISOString() };
}
// Gemini tells its daily limit only when it is reached.
function geminiDayLimit(e: any) {
  for (const m of String(e?.message ?? '').matchAll(/"quotaId":\s*"([^"]*)"((?:(?!"quotaId")[\s\S])*?)"quotaValue":\s*"(\d+)"/g))
    if (/PerDay/i.test(m[1])) return { perDay: Number(m[3]), at: new Date().toISOString() };
  return null;
}

// entry = a voice or typed entry was read (counted against the daily limits); single = only one of the two AIs answered.
async function countUse(userId: number, t: Tally, entry?: { single: boolean }) {
  const day = quotaDay();
  const c = entry ? 1 : 0, b = entry?.single ? 1 : 0;
  await sql.transaction([
    sql`INSERT INTO ai_usage (user_id, day, calls, backup, gemini, groq, whisper) VALUES (${userId}, ${day}, ${c}, ${b}, ${t.gemini}, ${t.groq}, ${t.whisper})
        ON CONFLICT (user_id, day) DO UPDATE SET calls = ai_usage.calls + ${c}, backup = ai_usage.backup + ${b},
          gemini = ai_usage.gemini + ${t.gemini}, groq = ai_usage.groq + ${t.groq}, whisper = ai_usage.whisper + ${t.whisper}`,
    ...(entry ? [sql`INSERT INTO ai_calls DEFAULT VALUES`, sql`DELETE FROM ai_calls WHERE at < now() - interval '10 minutes'`] : []),
    ...(Object.keys(t.limits).length
      ? [sql`INSERT INTO settings (key, value) VALUES ('service_limits', ${JSON.stringify(t.limits)}::jsonb)
             ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value`]
      : []),
  ]);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Netlify ends a request at 10 seconds. Counted from the start of the request: both AIs get 7 s,
// the food check may start until 5.5 s and must end by 7.5 s, which leaves time for saving.
const AI_BUDGET_MS = 7000;
const JUDGE_START_MS = 5500;
const JUDGE_END_MS = 7500;

// When an AI says it is out of its daily quota, it is not asked again until the time it gave.
function retryAfter(e: any) {
  const m = String(e?.message ?? '');
  const g = m.match(/try again in ((?:[\d.]+(?:ms|h|m|s))+)/i);
  if (g) {
    const unit: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
    return [...g[1].matchAll(/([\d.]+)(ms|h|m|s)/gi)].reduce((t, [, v, u]) => t + Number(v) * unit[u.toLowerCase()], 0);
  }
  const d = m.match(/retryDelay\W+(\d+)s/);
  return d ? Number(d[1]) * 1000 : 0;
}
async function restModel(model: 'gemini' | 'groq', e: any) {
  if (e?.status !== 429) return;
  const ms = retryAfter(e);
  if (ms < 60_000) return;
  const until = new Date(Date.now() + Math.min(ms, 86_400_000)).toISOString();
  await sql`INSERT INTO settings (key, value) VALUES ('ai_rest', ${JSON.stringify({ [model]: until })}::jsonb)
            ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value`;
}
const resting = (until?: string) => !!until && new Date(until).getTime() > Date.now();

class BadAnswer extends Error {}

const NUM_FIELDS = ['amount', 'qty', 'grams', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'bone_pct', 'kg', 'car_year'] as const;
const STR_FIELDS = ['item', 'category', 'account', 'food', 'meal', 'cooked', 'method', 'car_name', 'car_series', 'car_color', 'car_brand', 'got_how', 'gift_from',
  'from_date', 'date', 'text', 'doubt'] as const;
const CHOICES: Record<string, string[]> = {
  meal: ['breakfast', 'lunch', 'dinner', 'snack'],
  got_how: ['bought', 'gift', 'other'],
  cooked: ['cooked', 'raw'],
};

const toNum = (v: unknown) => {
  const x = typeof v === 'string' && v.trim() ? Number(v.replace(/[₹,\s]/g, '')) : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
};

// Groq has no fixed schema, so every field is checked here.
function clean(a: any): Action | null {
  const intent = typeof a?.intent === 'string' ? a.intent.trim().toLowerCase() : '';
  if (!INTENTS.includes(intent)) return null;
  const out: any = { intent };
  for (const k of NUM_FIELDS) out[k] = toNum(a[k]);
  for (const k of STR_FIELDS) out[k] = typeof a[k] === 'string' && a[k].trim() ? a[k].trim().slice(0, 200) : null;
  for (const [k, list] of Object.entries(CHOICES)) {
    const v = out[k]?.toLowerCase().replace(/ /g, '_');
    out[k] = list.includes(v) ? v : null;
  }
  for (const k of ['went', 'to_expense']) {
    const v = typeof a[k] === 'string' ? a[k].trim().toLowerCase() : a[k];
    out[k] = typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : null;
  }
  return out;
}

// An empty reply (for example a blocked answer) is a failure, not "nothing said".
function readJSON(raw: string | null | undefined): any {
  if (!raw?.trim()) throw new BadAnswer();
  let out;
  try { out = JSON.parse(raw); } catch { throw new BadAnswer(); }
  if (!out || typeof out !== 'object') throw new BadAnswer();
  return out;
}
function readAnswer(out: any): { heard: string; actions: Action[] } {
  if (!Array.isArray(out?.actions)) throw new BadAnswer();
  const heard = typeof out.heard === 'string' ? out.heard.trim().slice(0, 500) : '';
  return { heard, actions: out.actions.map(clean).filter(Boolean) as Action[] };
}

async function geminiJSON(key: string, contents: any, system: string, schema: any, until: number, retry: boolean, t: Tally) {
  if (until - Date.now() < 1000) throw new Error('no time left for Gemini');
  const ai = new GoogleGenAI({ apiKey: key });
  const call = () =>
    (t.gemini++, ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
      contents,
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0,
        // We stop waiting on our side: a time limit sent to Google is refused when under 10 s.
        abortSignal: AbortSignal.timeout(Math.max(1000, until - Date.now())),
        httpOptions: { retryOptions: { attempts: 1 } },
      },
    }));
  let res;
  try {
    res = await call();
  } catch (e: any) {
    if (!(retry && e?.status === 429 && until - Date.now() > 4000)) throw e;
    await wait(1500);
    res = await call();
  }
  return readJSON(res.text);
}

async function viaGemini(key: string, input: string | VoiceNote, system: string, until: number, retry: boolean, t: Tally) {
  const note = typeof input === 'string' ? null : input;
  const contents = note
    ? [{ role: 'user', parts: [{ inlineData: { mimeType: note.mime, data: Buffer.from(note.data).toString('base64') } }, { text: 'The sentence is in this voice note.' }] }]
    : input;
  const out = readAnswer(await geminiJSON(key, contents, note ? system + VOICE_NOTE : system, note ? VOICE_SCHEMA : SCHEMA, until, retry, t));
  if (note && !out.heard) throw new BadAnswer();
  return out;
}

const SHAPE = `
Reply with JSON only, in this shape: {"actions":[{"intent":"expense","item":"Tea","amount":20,...}]}.
Fields (null when not known): item, amount, category, account, food, qty, meal (breakfast|lunch|dinner|snack), grams, cooked (cooked|raw), method,
calories, protein_g, carbs_g, fat_g, fiber_g, sugar_g, bone_pct, car_name, car_brand, car_series, car_color, car_year, to_expense (true|false),
got_how (bought|gift|other), gift_from, went (true|false), kg, from_date, date, text, doubt.
Numbers are plain numbers, not text.`;

async function groqJSON(key: string, system: string, text: string, until: number, t: Tally) {
  const ms = until - Date.now();
  if (ms < 1000) throw new Error('no time left for Groq');
  const model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
  // Groq advises 0.5–0.7 for reasoning models; 0 can make them repeat themselves.
  const reasoning = model.startsWith('openai/gpt-oss');
  t.groq++;
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: text }],
      response_format: { type: 'json_object' },
      ...(reasoning ? { reasoning_effort: 'low', temperature: 0.5 } : { temperature: 0 }),
    }),
    signal: AbortSignal.timeout(ms),
  });
  const lim = groqLimits(res.headers);
  if (lim) t.limits.groq = lim;
  if (!res.ok) throw Object.assign(new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 300)}`), { status: res.status });
  const data: any = await res.json();
  return readJSON(data?.choices?.[0]?.message?.content);
}

const viaGroq = async (key: string, text: string, system: string, until: number, t: Tally) => readAnswer(await groqJSON(key, system + SHAPE, text, until, t)).actions;

const WHISPER_TYPES = ['m4a', 'mp3', 'wav', 'ogg', 'flac', 'webm', 'mp4'];

// Groq's Whisper hears the recording on its own and writes it in English.
async function hearViaGroq(key: string, note: VoiceNote, until: number, t: Tally) {
  const ms = until - Date.now();
  if (ms < 1000) throw new Error('no time left for Groq');
  if (!WHISPER_TYPES.includes(note.ext)) throw Object.assign(new Error(`Whisper cannot hear .${note.ext} audio`), { status: 400 });
  const form = new FormData();
  form.append('file', new Blob([note.data], { type: note.mime }), `note.${note.ext}`);
  form.append('model', 'whisper-large-v3');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  t.whisper++;
  const res = await fetch('https://api.groq.com/openai/v1/audio/translations', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(ms),
  });
  const lim = groqLimits(res.headers);
  if (lim) t.limits.whisper = lim;
  if (!res.ok) throw Object.assign(new Error(`Groq audio ${res.status}: ${(await res.text()).slice(0, 300)}`), { status: res.status });
  const data: any = await res.json();
  const heard = typeof data?.text === 'string' ? data.text.trim().slice(0, 500) : '';
  if (!heard) throw new BadAnswer();
  return heard;
}

const failText = (e: any) =>
  e instanceof BadAnswer ? 'The AI gave an answer Astryx could not read.'
  : e?.status === 429 ? 'The AI is busy right now.'
  : e?.status === 400 ? 'The AI could not use this request.'
  : 'The AI did not answer in time.';

async function judgeFoods(cases: Checked[], sentence: string, ev: Evidence, gemini: string | null, groq: string | null, until: number, t: Tally) {
  const pick = (a: any) => Object.fromEntries(['food', 'grams', 'cooked', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'bone_pct'].map((k) => [k, a[k] ?? null]));
  const input = JSON.stringify({
    sentence,
    foods: cases.map((c, id) => ({ id, food: c.action.food, qty: c.action.qty ?? 1, first: pick(c.judge![0]), ...(c.judge![0] === c.judge![1] ? {} : { second: pick(c.judge![1]) }) })),
  });
  const out = gemini ? await geminiJSON(gemini, input, JUDGE, JUDGE_SCHEMA, until, false, t) : await groqJSON(groq!, JUDGE + JUDGE_SHAPE, input, until, t);
  const nums = new Set(ev.texts.flatMap((t) => [...numbersIn(t)]));
  const raw = ev.texts.some((t) => /\b(raw|uncooked|kacha|kachha|kaccha|pacha)\b/i.test(t));
  let settled = 0;
  for (const f of Array.isArray(out?.foods) ? out.foods : []) {
    const c = cases[Number(f?.id)];
    if (!c?.judge) continue;
    const saidG = [c.action.grams, ...c.judge.map((x) => x.grams)].find((g): g is number => !!g && g > 0 && saidNumber(g, nums)) ?? null;
    const next: Action = { ...c.action, cooked: raw ? 'raw' : 'cooked' };
    for (const k of ['grams', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'bone_pct'] as const) next[k] = toNum(f[k]) ?? next[k];
    if (boneCheck(next, ev) === 'bone taken off, but no bone was said') next.bone_pct = null;
    if (next.calories == null || foodIssues(next, ev, saidG).length > foodIssues(c.action, ev, saidG).length) continue;
    if (saidG && next.grams && Math.abs(next.grams - saidG) > Math.max(2, saidG * 0.1)) continue;
    if (boneCheck(next, ev) && !boneCheck(c.action, ev)) continue;
    c.action = next;
    c.confidence = Math.max(c.confidence, 0.85);
    c.how = 'a third check settled the numbers';
    settled++;
  }
  return settled;
}

// later: when the reply went out after the first AI alone, the full reading with both AIs, for the check in the background.
export type Reading = { heard: string; verdict: Verdict; models: { gemini: string; groq: string }; judged: number; later?: Promise<Reading> };

// Once one AI has answered, the other gets this long before the first answer is used on its own.
const SECOND_WAIT_MS = 500;

type Got<T> = { ok: true; value: T } | { ok: false; reason: any };
const settle = <T,>(p: Promise<T>): Promise<Got<T>> => p.then((value) => ({ ok: true as const, value }), (reason) => ({ ok: false as const, reason }));
type Answer = { heard: string; actions: Action[] };

// Gemini and Groq read the entry at the same time and on their own; verify() compares them.
// With a voice note, Gemini hears the recording itself and Groq hears it with Whisper, so a mishearing shows up as a disagreement.
// When one is slow, the first answer is saved and replied with, and the slow one checks it in the background (Reading.later).
// started = when the request began, so database work before this call also counts against the time limit.
// quick: the caller can finish the check after replying, so the first answer may be used alone (Reading.later).
export async function readEntry(user: User, input: string | VoiceNote, ctx: Ctx, started = Date.now(), pastCategory?: Record<string, string>, quick = false): Promise<Reading> {
  const gemini = process.env.GEMINI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  if (!gemini && !groq) throw new HttpError(500, 'GEMINI_API_KEY is not set');
  const deadline = started + AI_BUDGET_MS;
  const { busy, rest } = await checkLimits(user);
  if (busy) await wait(1500);
  const note = typeof input === 'string' ? null : input;
  const system = prompt(ctx);
  const useGem = !!gemini && !resting(rest.gemini);
  const useGroq = !!groq && !resting(rest.groq);
  const models = {
    gemini: !gemini ? 'not set up' : useGem ? 'ok' : 'resting after its daily limit',
    groq: !groq ? 'not set up' : useGroq ? 'ok' : 'resting after its daily limit',
  };
  if (!useGem && !useGroq) throw new HttpError(503, 'The AI is busy right now.');

  let groqHeard = '';
  const t = newTally();
  const off: Promise<Got<Answer>> = Promise.resolve({ ok: false, reason: new Error('off') });
  const g = useGem ? settle(viaGemini(gemini!, input, system, deadline, !useGroq, t)) : off;
  const q = useGroq
    ? settle((async () => {
        const text = note ? (groqHeard = await hearViaGroq(groq!, note, deadline - 1500, t)) : (input as string);
        return { heard: groqHeard, actions: await viaGroq(groq!, text, system, deadline, t) };
      })())
    : off;

  // Everything after both have answered (or failed): the comparison, the food check, the usage count.
  const finish = async (g: Got<Answer>, q: Got<Answer>): Promise<Reading> => {
    const m = { ...models };
    const gem = g.ok ? g.value : null;
    const grq = q.ok ? q.value : null;
    for (const [name, used, r] of [['gemini', useGem, g], ['groq', useGroq, q]] as const) {
      if (!used || r.ok) continue;
      const e = r.reason;
      m[name] = failText(e);
      console.error(`${name} failed:`, e?.status ?? '', e?.message ?? e);
      const day = name === 'gemini' ? geminiDayLimit(e) : null;
      if (day) t.limits.gemini = day;
      await restModel(name, e).catch(() => {});
    }
    if (!gem && !grq) {
      await countUse(user.id, t).catch(() => {});
      const e = useGem ? (g as { reason: any }).reason : (q as { reason: any }).reason;
      // What Groq heard is kept, so the entry can be retried from History.
      throw Object.assign(new HttpError(503, failText(e)), { heard: groqHeard });
    }
    const texts = note ? [gem?.heard, groqHeard].filter((x): x is string => !!x) : [input as string];
    const ev: Evidence = { texts, pastCategory };
    const verdict = verify(gem?.actions ?? null, grq?.actions ?? null, ev);
    let judged = 0;
    const cases = verdict.save.filter((c) => c.judge);
    if (cases.length && Date.now() < started + JUDGE_START_MS) {
      try {
        judged = await judgeFoods(cases, texts.join(' / '), ev, gem ? gemini! : null, gem ? null : groq!, started + JUDGE_END_MS, t);
      } catch (e: any) {
        console.error('Food check failed:', e?.status ?? '', e?.message ?? e);
      }
    }
    for (const c of verdict.save) delete c.judge;
    await countUse(user.id, t, { single: !!gemini && !!groq && !(gem && grq) });
    return { heard: note ? gem?.heard || groqHeard : '', verdict, models: m, judged };
  };

  if (quick && useGem && useGroq) {
    const first = await Promise.race([g.then((r) => ({ who: 'gemini' as const, r })), q.then((r) => ({ who: 'groq' as const, r }))]);
    const other = first.who === 'gemini' ? q : g;
    // An answer with nothing usable in it waits for the other AI.
    const usable = first.r.ok && first.r.value.actions.some((x) => x.intent !== 'unsupported');
    if (usable && first.r.ok && !(await Promise.race([other.then(() => true), wait(SECOND_WAIT_MS).then(() => false)]))) {
      const a = first.r.value;
      const texts = note ? [a.heard].filter(Boolean) : [input as string];
      const verdict = verify(first.who === 'gemini' ? a.actions : null, first.who === 'groq' ? a.actions : null, { texts, pastCategory });
      for (const c of verdict.save) delete c.judge;
      const later = Promise.all([g, q]).then(([x, y]) => finish(x, y));
      later.catch(() => {});
      return { heard: note ? a.heard : '', verdict, models: { ...models, [first.who === 'gemini' ? 'groq' : 'gemini']: 'checking' }, judged: 0, later };
    }
  }
  const [x, y] = await Promise.all([g, q]);
  return finish(x, y);
}

// Admin's test buttons: one tiny request, to see whether the key works. It counts like any other request.
export async function testAI(userId: number, which: 'gemini' | 'groq') {
  const key = which === 'gemini' ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY;
  if (!key) return { ok: false, ms: 0, error: `${which === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY'} is not set in Netlify` };
  const t = newTally();
  const start = Date.now();
  try {
    if (which === 'gemini') await geminiJSON(key, 'Say OK', 'Reply with JSON: {"ok": true}', { type: Type.OBJECT, properties: { ok: { type: Type.BOOLEAN } } }, start + 8000, false, t);
    else await groqJSON(key, 'Reply with JSON: {"ok": true}', 'Say OK', start + 8000, t);
    return { ok: true, ms: Date.now() - start };
  } catch (e: any) {
    const day = which === 'gemini' ? geminiDayLimit(e) : null;
    if (day) t.limits.gemini = day;
    return { ok: false, ms: Date.now() - start, error: `${e?.status ? e.status + ': ' : ''}${String(e?.message ?? e).slice(0, 200)}` };
  } finally {
    await countUse(userId, t).catch(() => {});
  }
}

// The spelling fix and "AI picks" are small helps, not entries. They are skipped (the form still works) when the person or the app
// has used up the day's AI calls, many entries are being read this minute, or a service is resting after its limit.
// Gemini is asked first and Groq only if Gemini fails, so they use one request each and leave Groq for voice entries.
async function askHelper<T>(user: User, system: string, text: string, schema: any, good: (out: any) => T): Promise<T | null> {
  const lim = await checkLimits(user).catch(() => null);
  if (!lim || lim.busy) return null;
  const gemini = !resting(lim.rest.gemini) ? process.env.GEMINI_API_KEY : undefined;
  const groq = !resting(lim.rest.groq) ? process.env.GROQ_API_KEY : undefined;
  const t = newTally();
  const start = Date.now();
  try {
    if (gemini) {
      try { return good(await geminiJSON(gemini, text, system, schema, start + (groq ? 3500 : 6000), false, t)); }
      catch (e) { if (!(e instanceof BadAnswer)) await restModel('gemini', e).catch(() => {}); }
    }
    if (groq) {
      try { return good(await groqJSON(groq, system, text, start + 6500, t)); }
      catch (e) { if (!(e instanceof BadAnswer)) await restModel('groq', e).catch(() => {}); }
    }
    return null;
  } finally {
    await countUse(user.id, t).catch(() => {});
  }
}

// The car form: the typed model name with its spelling fixed, and for Hot Wheels with no series, the line it is most likely sold in.
// When no AI answers, the name stays as typed and the series is Mainline.
export async function fixCar(user: User, car: { name: string; brand: string | null; series: string | null }) {
  const brand = normBrand(car.brand) ?? 'Hot Wheels';
  const askSeries = brand === 'Hot Wheels' && !car.series;
  const lines = HW_SERIES.filter((s) => !/treasure hunt/i.test(s));
  const system = `You are an expert diecast collector who knows the line-ups of ${BRANDS.join(', ')} and other brands.
The user typed the name of a ${brand} model. Fix its spelling and capitals the way the car's name is written (e.g. "Porshe 911 gt3 rs" is "Porsche 911 GT3 RS",
"nissan skyline gtr r34" is "Nissan Skyline GT-R R34"), in plain English letters. Keep the same car and the same words: do not add a maker, brand, series, year or colour.
If it is already right, or you are not sure, give it back as typed.` + (askSeries
    ? `\nAlso give series: the Hot Wheels line this casting is sold in, one of ${lines.join(', ')}. It is Mainline unless this casting is only made in another line.`
    : '') + `\nReply with JSON only: {"name": "...", "series": ${askSeries ? '"..."' : 'null'}}`;
  const good = (out: any) => {
    const name = typeof out?.name === 'string' ? out.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (!name || likeness(name, car.name) < 0.7) throw new BadAnswer();
    const series = normSeries(out?.series);
    return { name, series: askSeries && series && lines.includes(series) ? series : null };
  };
  const schema = { type: Type.OBJECT, properties: { name: { type: Type.STRING }, series: { type: Type.STRING, nullable: true } }, required: ['name'] };
  const r = await askHelper(user, system, car.name, schema, good);
  return { name: r?.name ?? car.name, series: askSeries ? (r?.series ?? 'Mainline') : null };
}

// A spend typed by hand with "AI picks": the category for its item, from the person's own list.
export async function pickCategory(user: User, item: string, categories: string[]) {
  const system = `You file personal expenses in India. The user typed the item of one spend. Give its category, which must be exactly one of:
${categories.join(', ')}. ${PICK_CATEGORY}
Reply with JSON only: {"category": "..."}`;
  const good = (out: any) => {
    const said = typeof out?.category === 'string' ? out.category.trim().toLowerCase() : '';
    const name = categories.find((c) => c.toLowerCase() === said);
    if (!name) throw new BadAnswer();
    return name;
  };
  const schema = { type: Type.OBJECT, properties: { category: { type: Type.STRING } }, required: ['category'] };
  return askHelper(user, system, item, schema, good);
}
