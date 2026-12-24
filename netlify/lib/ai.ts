import { GoogleGenAI, Type } from '@google/genai';
import { sql, getLimits, quotaDay } from './db';
import { HttpError, type User } from './auth';
import { resetTimeIST } from './util';

export type Action = {
  intent: 'expense' | 'food' | 'food_repeat' | 'hotwheels_add' | 'hotwheels_want' | 'hotwheels_check' | 'gym' | 'weight' | 'unsupported';
  item?: string | null;
  amount?: number | null;
  category?: string | null;
  account?: string | null;
  food?: string | null;
  qty?: number | null;
  meal?: string | null;
  calories?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  fiber_g?: number | null;
  sugar_g?: number | null;
  car_name?: string | null;
  car_series?: string | null;
  car_color?: string | null;
  car_type?: string | null;
  got_how?: string | null;
  gift_from?: string | null;
  went?: boolean | null;
  kg?: number | null;
  from_date?: string | null;
  date?: string | null;
  text?: string | null;
};

const INTENTS = ['expense', 'food', 'food_repeat', 'hotwheels_add', 'hotwheels_want', 'hotwheels_check', 'gym', 'weight', 'unsupported'];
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
          calories: n, protein_g: n, carbs_g: n, fat_g: n, fiber_g: n, sugar_g: n,
          car_name: s, car_series: s, car_color: s,
          car_type: { type: Type.STRING, nullable: true, enum: ['mainline', 'premium', 'treasure_hunt', 'other'] },
          got_how: { type: Type.STRING, nullable: true, enum: ['bought', 'gift', 'other'] },
          gift_from: s,
          went: { type: Type.BOOLEAN, nullable: true },
          kg: n, from_date: s, date: s, text: s,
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

function prompt(ctx: { today: string; now: string; categories: string[]; accounts: string[]; myFoods: string[] }) {
  return `You turn one spoken sentence into tracker actions for an Indian user. Money is in rupees.
The sentence can be in any language or a mix (e.g. Hindi, Malayalam, Tamil, Hinglish), in any script. Always write item, food, car_name, car_series, car_color and gift_from in English (names in English letters), so they match earlier entries.
Today is ${ctx.today}, time now ${ctx.now} (IST).
Return one action per thing said. Allowed intents:
- expense: money spent. item = what was bought (fix speech-to-text mistakes, e.g. "Yefon" -> "Earphone"). amount only if a number was said, else null. Never guess a price.
  category must be exactly one of: ${ctx.categories.join(', ')}. If none fits, use "Other".
  account = how it was paid, only if the sentence names it, using the closest of: ${ctx.accounts.join(', ') || '(none)'}; else null.
- food: something eaten or drunk. Fill qty, meal (from words or the time of day), and nutrition totals for that qty using standard values incl. Indian foods.
  If the food matches one of the user's saved foods (${ctx.myFoods.join(', ') || 'none'}), set food to that exact name.
  Chicken: if the sentence says it had bone (with bone, bone-in, e.g. curry cut with bone), write food as "<name> (with bone)", e.g. "Chicken (with bone)", and count only the meat:
  the bone is about 30% of the weight, so 100 g with bone is about 70 g of meat. If bone is not said, count it as boneless meat.
  A drink bought for money (e.g. Red Bull) is both an expense and a food.
- food_repeat: the user ate the same as before, e.g. "same breakfast as yesterday". meal = that meal (null = the whole day). from_date = the day to copy (YYYY-MM-DD).
- hotwheels_add: a Hot Wheels / diecast car got. car_name = the car model (e.g. "Hot Wheels Red Bull" means the Red Bull racing car, not the drink).
  got_how = gift if it was a gift (gift_from = who), else bought. If a price was said, put it in amount (and account if named). Do NOT return a separate expense for the car.
- hotwheels_want: the user wants a car or asks to add it to the wishlist. car_name = the model.
- hotwheels_check: the user asks if they already have a car. car_name = the model.
- gym: the user went (went=true) or skipped (went=false) the gym.
- weight: the user's body weight. kg = the weight in kg (convert pounds).
- unsupported: anything else. text = that part of the sentence.
date: YYYY-MM-DD only if a different day was said for when it happened (e.g. yesterday), else null.`;
}

export async function checkLimits(user: User) {
  const limits = await getLimits();
  const day = quotaDay();
  const [mine] = await sql`SELECT calls FROM ai_usage WHERE user_id = ${user.id} AND day = ${day}`;
  const myLimit = user.daily_limit ?? limits.perUserDaily;
  if ((mine?.calls ?? 0) >= myLimit) throw new HttpError(429, `Daily voice limit reached. It resets at ${resetTimeIST()} IST. You can still add entries by hand.`);
  const [all] = await sql`SELECT COALESCE(SUM(calls),0)::int AS total FROM ai_usage WHERE day = ${day}`;
  if (all.total >= limits.totalDaily) throw new HttpError(429, `The app has used all its AI calls for today. It resets at ${resetTimeIST()} IST.`);
  const [minute] = await sql`SELECT COUNT(*)::int AS c FROM ai_calls WHERE at > now() - interval '60 seconds'`;
  return { busy: minute.c >= limits.perMinute };
}

async function countCall(user: User, backup: boolean) {
  const day = quotaDay();
  const b = backup ? 1 : 0;
  await sql.transaction([
    sql`INSERT INTO ai_usage (user_id, day, calls, backup) VALUES (${user.id}, ${day}, 1, ${b})
        ON CONFLICT (user_id, day) DO UPDATE SET calls = ai_usage.calls + 1, backup = ai_usage.backup + ${b}`,
    sql`INSERT INTO ai_calls DEFAULT VALUES`,
    sql`DELETE FROM ai_calls WHERE at < now() - interval '10 minutes'`,
  ]);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Netlify ends a request at 10 seconds. Counted from the start of the request, this leaves 3 s for saving.
const AI_BUDGET_MS = 7000;
// Time kept back for the backup AI in case Gemini fails. A voice note needs two backup calls: hear, then read.
const BACKUP_MS = 2500;
const VOICE_BACKUP_MS = 3500;

class BadAnswer extends Error {}

const NUM_FIELDS = ['amount', 'qty', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'kg'] as const;
const STR_FIELDS = ['item', 'category', 'account', 'food', 'meal', 'car_name', 'car_series', 'car_color', 'car_type', 'got_how', 'gift_from', 'from_date', 'date', 'text'] as const;
const CHOICES: Record<string, string[]> = {
  meal: ['breakfast', 'lunch', 'dinner', 'snack'],
  car_type: ['mainline', 'premium', 'treasure_hunt', 'other'],
  got_how: ['bought', 'gift', 'other'],
};

// The backup AI has no fixed schema, so every field is checked here.
function clean(a: any): Action | null {
  const intent = typeof a?.intent === 'string' ? a.intent.trim().toLowerCase() : '';
  if (!INTENTS.includes(intent)) return null;
  const out: any = { intent };
  for (const k of NUM_FIELDS) {
    const v = typeof a[k] === 'string' && a[k].trim() ? Number(a[k].replace(/[₹,\s]/g, '')) : a[k];
    out[k] = typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  for (const k of STR_FIELDS) out[k] = typeof a[k] === 'string' && a[k].trim() ? a[k].trim().slice(0, 200) : null;
  for (const [k, list] of Object.entries(CHOICES)) {
    const v = out[k]?.toLowerCase().replace(/ /g, '_');
    out[k] = list.includes(v) ? v : null;
  }
  const went = typeof a.went === 'string' ? a.went.trim().toLowerCase() : a.went;
  out.went = typeof went === 'boolean' ? went : went === 'true' ? true : went === 'false' ? false : null;
  return out;
}

// An empty reply (for example a blocked answer) is a failure, so the backup still gets a turn.
function readAnswer(raw: string | null | undefined): { heard: string; actions: Action[] } {
  if (!raw?.trim()) throw new BadAnswer();
  let out;
  try { out = JSON.parse(raw); } catch { throw new BadAnswer(); }
  if (!out || !Array.isArray(out.actions)) throw new BadAnswer();
  const heard = typeof out.heard === 'string' ? out.heard.trim().slice(0, 500) : '';
  return { heard, actions: out.actions.map(clean).filter(Boolean) as Action[] };
}

async function viaGemini(key: string, input: string | VoiceNote, system: string, until: number, retry: boolean) {
  if (until - Date.now() < 1000) throw new Error('no time left for Gemini');
  const ai = new GoogleGenAI({ apiKey: key });
  const note = typeof input === 'string' ? null : input;
  const call = () =>
    ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
      contents: note
        ? [{ role: 'user', parts: [{ inlineData: { mimeType: note.mime, data: Buffer.from(note.data).toString('base64') } }, { text: 'The sentence is in this voice note.' }] }]
        : (input as string),
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json',
        responseSchema: note ? VOICE_SCHEMA : SCHEMA,
        temperature: 0,
        httpOptions: { timeout: Math.max(1000, until - Date.now()), retryOptions: { attempts: 1 } },
      },
    });
  let res;
  try {
    res = await call();
  } catch (e: any) {
    if (!(retry && e?.status === 429 && until - Date.now() > 4000)) throw e;
    await wait(1500);
    res = await call();
  }
  const out = readAnswer(res.text);
  if (note && !out.heard) throw new BadAnswer();
  return out;
}

const SHAPE = `
Reply with JSON only, in this shape: {"actions":[{"intent":"expense","item":"Tea","amount":20,...}]}.
Fields (null when not known): item, amount, category, account, food, qty, meal (breakfast|lunch|dinner|snack), calories, protein_g, carbs_g, fat_g, fiber_g, sugar_g,
car_name, car_series, car_color, car_type (mainline|premium|treasure_hunt|other), got_how (bought|gift|other), gift_from, went (true|false), kg, from_date, date, text.
Numbers are plain numbers, not text.`;

async function viaGroq(key: string, text: string, system: string, until: number) {
  const ms = until - Date.now();
  if (ms < 1000) throw new Error('no time left for the backup AI');
  const model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
  // Groq advises 0.5–0.7 for reasoning models; 0 can make them repeat themselves.
  const reasoning = model.startsWith('openai/gpt-oss');
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system + SHAPE }, { role: 'user', content: text }],
      response_format: { type: 'json_object' },
      ...(reasoning ? { reasoning_effort: 'low', temperature: 0.5 } : { temperature: 0 }),
    }),
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw Object.assign(new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 300)}`), { status: res.status });
  const data: any = await res.json();
  return readAnswer(data?.choices?.[0]?.message?.content).actions;
}

// Backup for voice notes: Groq's Whisper turns the recording into English text.
async function hearViaGroq(key: string, note: VoiceNote, until: number) {
  const ms = until - Date.now();
  if (ms < 1000) throw new Error('no time left for the backup AI');
  const form = new FormData();
  form.append('file', new Blob([note.data], { type: note.mime }), `note.${note.ext}`);
  form.append('model', 'whisper-large-v3');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const res = await fetch('https://api.groq.com/openai/v1/audio/translations', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(ms),
  });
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

// started = when the request began, so database work before this call also counts against the time limit.
export async function parseSentence(user: User, text: string, ctx: Parameters<typeof prompt>[0], started = Date.now()): Promise<Action[]> {
  const gemini = process.env.GEMINI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  if (!gemini && !groq) throw new HttpError(500, 'GEMINI_API_KEY is not set');
  const deadline = started + AI_BUDGET_MS;
  const { busy } = await checkLimits(user);
  if (busy) await wait(1500);
  const system = prompt(ctx);
  let first: any = null;
  if (gemini) {
    let actions: Action[] | null = null;
    try {
      actions = (await viaGemini(gemini, text, system, groq ? deadline - BACKUP_MS : deadline, !groq)).actions;
    } catch (e) {
      first = e;
      if (!groq) throw new HttpError(503, failText(e));
      console.error('Gemini failed, trying Groq:', (e as any)?.status ?? '', (e as any)?.message ?? e);
    }
    if (actions) {
      await countCall(user, false);
      return actions;
    }
  }
  let actions: Action[];
  try {
    actions = await viaGroq(groq!, text, system, deadline);
  } catch (e) {
    console.error('Groq failed:', (e as any)?.message ?? e);
    throw new HttpError(503, failText(first ?? e));
  }
  await countCall(user, true);
  return actions;
}

// Same as parseSentence, for a recording. The AI works out the language and also returns what it heard, in English.
export async function parseVoiceNote(user: User, note: VoiceNote, ctx: Parameters<typeof prompt>[0], started = Date.now()): Promise<{ heard: string; actions: Action[] }> {
  const gemini = process.env.GEMINI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  if (!gemini && !groq) throw new HttpError(500, 'GEMINI_API_KEY is not set');
  const deadline = started + AI_BUDGET_MS;
  const { busy } = await checkLimits(user);
  if (busy) await wait(1500);
  const system = prompt(ctx);
  let first: any = null;
  if (gemini) {
    let out: { heard: string; actions: Action[] } | null = null;
    try {
      out = await viaGemini(gemini, note, system + '\nThe sentence comes as a voice note. heard = what was said, written in English.',
        groq ? deadline - VOICE_BACKUP_MS : deadline, !groq);
    } catch (e) {
      first = e;
      if (!groq) throw new HttpError(503, failText(e));
      console.error('Gemini failed on a voice note, trying Groq:', (e as any)?.status ?? '', (e as any)?.message ?? e);
    }
    if (out) {
      await countCall(user, false);
      return out;
    }
  }
  let heard: string;
  try {
    heard = await hearViaGroq(groq!, note, deadline - 1500);
  } catch (e) {
    console.error('Groq could not hear the voice note:', (e as any)?.message ?? e);
    throw new HttpError(503, failText(first ?? e));
  }
  let actions: Action[];
  try {
    actions = await viaGroq(groq!, heard, system, deadline);
  } catch (e) {
    console.error('Groq failed:', (e as any)?.message ?? e);
    // What was heard is kept, so the entry can be retried from History.
    throw Object.assign(new HttpError(503, failText(first ?? e)), { heard });
  }
  await countCall(user, true);
  return { heard, actions };
}
