import type { Action } from './ai';
import { normBrand, normSeries, BRANDS } from '../../src/diecast';
import { withBone } from './util';

// Gemini and Groq read the same words on their own; this compares their answers field by field.
// Numbers and names must match what was said; estimates (nutrition) must pass food checks; the rest is asked.

export type Checked = { action: Action; confidence: number; how: string; judge?: [Action, Action] };
export type Ask = { n: number; question: string; why: string; options: { label: string; action: Action }[] };

const DIFFERENT = 'The two AIs heard it differently, so it was not saved yet.';
const UNSAID_MONEY = 'That amount is not a number you said, so it was not saved yet.';
const unsure = (doubt: string) => `Not saved yet. The AI asks: ${doubt}`;
export type Verdict = { save: Checked[]; asks: Ask[]; info: string[] };
export type Evidence = { texts: string[]; pastCategory?: Record<string, string> };

// ---------- what was said ----------

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, k: 1000, lakh: 1e5, lakhs: 1e5, lac: 1e5, crore: 1e7, crores: 1e7, dozen: 12 };

// Every number the words could mean, generously: "two fifty" gives 2, 50, 52 and 250; "2 teas 20 each" also gives 40.
export function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  const t = text.toLowerCase().replace(/(\d),(?=\d)/g, '$1').replace(/₹/g, ' ').replace(/([a-z])\.(?=\d)/g, '$1 ').replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
  const toks = t.split(/[^a-z0-9.]+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  let total = 0, cur = 0, run = false, prevDigit = false, parts: number[] = [];
  const flush = () => {
    if (run) {
      out.add(total + cur);
      for (const p of parts) out.add(p);
      if (parts.length === 2 && parts[0] >= 1 && parts[0] <= 9 && parts[1] >= 10 && parts[1] <= 99) out.add(parts[0] * 100 + parts[1]);
    }
    total = 0; cur = 0; run = false; prevDigit = false; parts = [];
  };
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i], next = toks[i + 1] ?? '';
    const digit = /^\d+(\.\d+)?$/.test(w);
    if (digit || w in ONES || w in TENS) {
      if (run && digit && prevDigit) flush();
      const v = digit ? Number(w) : ONES[w] ?? TENS[w];
      cur += v; run = true; prevDigit = digit; parts.push(v);
    } else if (w in SCALES && (run || w !== 'k')) {
      if (!run) { cur = 1; run = true; }
      if (SCALES[w] === 100 || SCALES[w] === 12) cur = (cur || 1) * SCALES[w];
      else { total += (cur || 1) * SCALES[w]; cur = 0; }
      prevDigit = false;
    } else if (w === 'half') {
      cur += 0.5; run = true; prevDigit = false;
    } else if ((w === 'and' || w === 'a') && run && (next in ONES || next in TENS || next === 'half' || next === 'a' || /^\d/.test(next))) {
      continue;
    } else if (w === 'a' && (next in SCALES || next === 'half')) {
      if (next in SCALES) { cur = 1; run = true; }
    } else flush();
  }
  flush();
  const list = [...out].filter((v) => v > 0 && v < 1e6);
  if (/\b(each|per|into|times|x)\b|×/.test(t)) for (const a of list) for (const b of list) if (a !== b) out.add(Math.round(a * b * 100) / 100);
  if (/\b(total|together|altogether|in all|overall|both)\b/.test(t)) for (const a of list) for (const b of list) if (a !== b) out.add(a + b);
  return out;
}

export const saidNumber = (v: number, nums: Set<number>) => [...nums].some((n) => Math.abs(n - v) < 0.01);

const STOP = new Set(['the', 'an', 'of', 'and', 'with', 'bone', 'bones', 'in', 'my', 'some', 'cooked', 'fresh', 'hot', 'cold', 'small', 'big', 'large',
  'plate', 'cup', 'cups', 'glass', 'piece', 'pieces', 'bowl', 'katori', 'for', 'had', 'ate', 'i', 'a', 'to', 'it', 'is', 'was', 'on', 'at', 'rs', 'rupees']);
export const words = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
const stem = (w: string) => (w.length >= 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w).replace(/(.)\1+/g, '$1');
const same = (a: string, b: string) => {
  const x = stem(a), y = stem(b);
  return x === y || (x.length >= 4 && y.length >= 4 && x.slice(0, 4) === y.slice(0, 4));
};

// 1 when one name holds all the words of the other ("Tea" and "Masala tea"), 0 when they share none.
export function nameScore(a?: string | null, b?: string | null) {
  const wa = words(a ?? ''), wb = words(b ?? '');
  if (!wa.length || !wb.length) return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase() ? 1 : 0;
  const hits = wa.filter((x) => wb.some((y) => same(x, y))).length;
  return hits / Math.min(wa.length, wb.length);
}

// Whether a name's words were really said, so it is not something an AI made up.
export function nameSaid(name: string | null | undefined, texts: string[]) {
  const said = texts.flatMap(words);
  const ws = words(name ?? '').filter((w) => w.length >= 3 && !/^\d+$/.test(w));
  if (!ws.length) return false;
  const hits = ws.filter((w) => said.some((s) => same(w, s))).length;
  return hits >= Math.ceil(ws.length / 2);
}

const RAW = /\b(raw|uncooked|kacha|kachha|kaccha|pacha)\b/i;
const PAST_DAY = /\b(yesterday|day before|last night|ago|on (mon|tues|wednes|thurs|fri|satur|sun)day|last (mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(st|nd|rd|th)? (of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2})\b/i;
const GIFT = /\b(gift|gifted|gave me|given by|got it from|present)\b/i;
const OLD_CAR = /\b(old|already (had|have|got)|i (have|had) (the|a|an|this|that|my|one)|had it|from before|years? ago|last year|childhood|in my collection)\b/i;
const NEW_BUY = /\b(bought|buy|purchased|paid|picked up|got (it|one|a|the)?\s*(today|now|just)|just got)\b/i;
const SKIP_GYM = /\b(skip|skipped|skipping|didn'?t go|did not go|missed|no gym|not going|rest day)\b/i;
const WENT_GYM = /\b(went|been|gym done|worked out|work out|workout|trained|training done|did gym)\b/i;
const WANT = /\b(want|wish|wishlist|looking for|need|hunting)\b/i;
const GOT_CAR = /\b(got|bought|buy|added?|picked|found|gift|gifted|have)\b/i;
const CHECK = /\b(do i have|have i got|did i get|check if|is it in|already have\?)\b|\?\s*$/i;
const MEALS: [RegExp, string][] = [[/\bbreakfast\b/i, 'breakfast'], [/\blunch\b/i, 'lunch'], [/\b(dinner|supper)\b/i, 'dinner'], [/\bsnacks?\b/i, 'snack']];
// Cuts that always carry bone. A drumstick counts only as meat: drumstick sambar is a vegetable.
const BONY = /\b(ribs?|chops?|wings?|(chicken|mutton|meat|turkey|duck) drumsticks?|leg pieces?|t-?bone|shanks?|curry cut|fish steaks?|osso buco)\b/i;
const ALCOHOL = /\b(beer|wine|whisk(e)?y|rum|vodka|gin|brandy|toddy|kallu|feni|alcohol|cocktail)\b/i;

const anyText = (ev: Evidence, re: RegExp) => ev.texts.some((t) => re.test(t));
const bonyName = (s?: string | null) => !!s && (BONY.test(s) || withBone(s));

// ---------- one food's numbers ----------

const near = (x: number, y: number, rel: number, abs: number) => Math.abs(x - y) <= Math.max(abs, rel * Math.max(Math.abs(x), Math.abs(y)));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// How far the calories are from what the protein, carbs and fat give (4, 4 and 9 kcal per gram, fibre 2).
export function energyGap(a: Action) {
  const kcal = num(a.calories);
  const base = 4 * num(a.protein_g) + 4 * num(a.carbs_g) + 9 * num(a.fat_g);
  const gap = Math.min(Math.abs(kcal - base), Math.abs(kcal - base - 2 * num(a.fiber_g)));
  return kcal > 0 ? gap / kcal : base > 0 ? 1 : 0;
}

export function foodIssues(a: Action, ev: Evidence, saidGrams?: number | null): string[] {
  const out: string[] = [];
  const vals = [a.calories, a.protein_g, a.carbs_g, a.fat_g, a.fiber_g, a.sugar_g];
  if (a.calories == null) out.push('no calories');
  if (vals.some((v) => v != null && v < 0)) out.push('a value below zero');
  if (num(a.calories) >= 40 && !ALCOHOL.test(a.food ?? '') && energyGap(a) > 0.3) out.push('calories do not match protein, carbs and fat');
  if (num(a.sugar_g) > num(a.carbs_g) + 0.5) out.push('more sugar than carbs');
  const grams = num(a.grams);
  if (grams > 0) {
    const edible = grams * (1 - Math.min(Math.max(num(a.bone_pct), 0), 90) / 100);
    if (num(a.protein_g) + num(a.carbs_g) + num(a.fat_g) + num(a.fiber_g) > edible * 1.02) out.push('more nutrients than the food weighs');
    if (num(a.calories) > edible * 9.1) out.push('more calories than the food can have');
  }
  if (saidGrams && grams > 0 && !near(grams, saidGrams, 0.1, 2)) out.push('a different amount from what was said');
  if (a.cooked === 'raw' && !anyText(ev, RAW)) out.push('raw values, but raw was not said');
  return out;
}

const pickBetter = (x: Action, y: Action, ev: Evidence, g?: number | null) => {
  const ix = foodIssues(x, ev, g).length, iy = foodIssues(y, ev, g).length;
  return ix !== iy ? (ix < iy ? x : y) : energyGap(x) <= energyGap(y) ? x : y;
};

const NUTRITION = ['calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'grams', 'bone_pct', 'method'] as const;

// ---------- comparing one pair ----------

const family = (i: string) => (i.startsWith('diecast') ? 'diecast' : i);
const nameOf = (a: Action) => a.item ?? a.food ?? a.car_name ?? a.text ?? '';
const rupee = (v: number) => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export function describe(a: Action): string {
  const day = a.date ? ` · ${a.date}` : '';
  switch (family(a.intent)) {
    case 'expense': return `${a.amount != null ? rupee(a.amount) + ' ' : ''}${a.item ?? 'Expense'}${a.account ? ' · ' + a.account : ''}${day}`;
    case 'food': return `${a.food}${a.qty && a.qty !== 1 ? ' × ' + a.qty : ''}${a.grams ? ` · ${Math.round(a.grams)} g` : ''}${a.cooked === 'raw' ? ' · raw' : ''}${day}`;
    case 'food_repeat': return `Repeat ${a.meal ?? 'all meals'} from ${a.from_date ?? 'yesterday'}`;
    case 'diecast': {
      const what = a.intent === 'diecast_want' ? 'Wishlist: ' : a.intent === 'diecast_check' ? 'Do I have: ' : '';
      const price = a.amount != null ? ` · ${rupee(a.amount)}${a.to_expense === true ? ', in expenses' : a.to_expense === false ? ', not in expenses' : ''}` : '';
      return `${what}${normBrand(a.car_brand) ?? 'Hot Wheels'} ${a.car_name}${a.car_series ? ' · ' + a.car_series : ''}${a.got_how === 'gift' ? ' · gift' : ''}${price}${day}`;
    }
    case 'gym': return `${a.went === false ? 'Skipped the gym' : 'Went to the gym'}${day}`;
    case 'weight': return `${a.kg} kg${day}`;
    case 'bill_paid': return `Paid: ${a.item}`;
    default: return a.text ?? 'Something else';
  }
}

type Pick = 'a' | 'b' | 'ask' | { value: unknown };
type Rule = (va: any, vb: any, a: Action, b: Action, ev: Evidence, nums: Set<number>) => Pick;

const saidNum: Rule = (va, vb, _a, _b, _ev, nums) => {
  if (va == null) return vb != null && saidNumber(vb, nums) ? 'b' : 'a';
  if (vb == null) return saidNumber(va, nums) ? 'a' : 'b';
  const sa = saidNumber(va, nums), sb = saidNumber(vb, nums);
  return sa && !sb ? 'a' : sb && !sa ? 'b' : sa ? 'ask' : { value: null };
};
const qtyRule: Rule = (va, vb, a, b, ev, nums) => saidNum(va ?? 1, vb ?? 1, a, b, ev, nums);
const dateRule: Rule = (va, vb, _a, _b, ev) => {
  if (va && vb) return 'ask';
  const past = anyText(ev, PAST_DAY);
  return (va ? past : !past) ? 'a' : 'b';
};
const saidWord: Rule = (va, vb, _a, _b, ev) => {
  const sa = va != null && nameSaid(String(va), ev.texts), sb = vb != null && nameSaid(String(vb), ev.texts);
  return sa && !sb ? 'a' : sb && !sa ? 'b' : sa && sb ? 'a' : { value: null };
};
// The first cue that matches the words decides; with none, the user is asked.
const cues = (list: [RegExp, unknown][], none?: unknown): Rule => (va, vb, _a, _b, ev) => {
  const hit = list.find(([re]) => anyText(ev, re));
  const want = hit ? hit[1] : none;
  if (want === undefined) return 'ask';
  return va === want ? 'a' : vb === want ? 'b' : 'ask';
};
const brandRule: Rule = (va, vb, _a, _b, ev) => {
  const said = BRANDS.filter((x) => ev.texts.some((t) => t.toLowerCase().replace(/[^a-z0-9]/g, '').includes(x.toLowerCase().replace(/[^a-z0-9]/g, ''))));
  const na = normBrand(va) ?? 'Hot Wheels', nb = normBrand(vb) ?? 'Hot Wheels';
  return said.includes(na) && !said.includes(nb) ? 'a' : said.includes(nb) && !said.includes(na) ? 'b' : 'ask';
};
const seriesRule: Rule = (va, vb, _a, _b, ev) => {
  const sa = normSeries(va), sb = normSeries(vb);
  const heard = (s: string | null) => !!s && ev.texts.some((t) => normSeries(t) === s || nameSaid(s, [t]) ||
    (s === 'Treasure Hunt' && /\bth\b/i.test(t)) || (s === 'Super Treasure Hunt' && /\bsth\b|super/i.test(t)));
  const ha = heard(sa), hb = heard(sb);
  return ha && !hb ? 'a' : hb && !ha ? 'b' : ha && hb ? 'ask' : { value: null };
};
const diecastIntent = cues([[CHECK, 'diecast_check'], [WANT, 'diecast_want'], [GOT_CAR, 'diecast_add']]);
const weightRule: Rule = (va, vb, _a, _b, ev, nums) => {
  const pounds = anyText(ev, /\b(pounds?|lbs?)\b/i);
  const said = (kg: number) => (pounds ? [...nums].some((n) => Math.abs(n / 2.20462 - kg) < 0.3) : saidNumber(kg, nums));
  const sa = va != null && said(va), sb = vb != null && said(vb);
  return sa && !sb ? 'a' : sb && !sa ? 'b' : 'ask';
};
const mealRule: Rule = (va, vb, _a, _b, ev) => {
  const said = MEALS.find(([re]) => anyText(ev, re))?.[1];
  return said === vb && said !== va ? 'b' : 'a';
};
const categoryRule: Rule = (va, vb, a, _b, ev) => {
  const past = ev.pastCategory?.[(a.item ?? '').trim().toLowerCase()];
  return past && past === vb && past !== va ? 'b' : 'a';
};
const PLAIN_ACCOUNT = new Set(['bank', 'card', 'credit', 'debit', 'account', 'savings', 'saving', 'salary', 'current', 'wallet']);
function accountScore(name: string | null, texts: string[]) {
  if (name == null) return 0;
  const said = texts.flatMap(words);
  const ws = words(name).filter((w) => w.length >= 3 || /^\d+$/.test(w));
  const hit = ws.filter((w) => said.some((s) => same(w, s)));
  return hit.some((w) => !PLAIN_ACCOUNT.has(w)) ? hit.length : 0;
}
const accountRule: Rule = (va, vb, _a, _b, ev) => {
  const sa = accountScore(va, ev.texts), sb = accountScore(vb, ev.texts);
  return sa > sb ? 'a' : sb > sa ? 'b' : sa ? 'ask' : { value: null };
};
const nameRule: Rule = (va, vb) => (nameScore(va, vb) >= 0.6 ? 'a' : 'ask');

const eqNum = (x: any, y: any, tol = 0.01) => (x == null && y == null) || (x != null && y != null && Math.abs(x - y) <= tol);
const eqStr = (x: any, y: any) => (x ?? '').toString().trim().toLowerCase() === (y ?? '').toString().trim().toLowerCase();

type Field = { k: keyof Action; eq: (x: any, y: any) => boolean; rule: Rule };
const F = (k: keyof Action, eq: Field['eq'], rule: Rule): Field => ({ k, eq, rule });
const FIELDS: Record<string, Field[]> = {
  expense: [F('item', (x, y) => nameScore(x, y) >= 0.6, nameRule), F('amount', eqNum, saidNum), F('account', eqStr, accountRule),
    F('category', eqStr, categoryRule), F('date', eqStr, dateRule)],
  food: [F('food', (x, y) => nameScore(x, y) >= 0.6, nameRule), F('qty', (x, y) => eqNum(x ?? 1, y ?? 1), qtyRule), F('meal', eqStr, mealRule),
    F('date', eqStr, dateRule)],
  food_repeat: [F('meal', eqStr, saidWord), F('from_date', eqStr, dateRule)],
  diecast: [F('intent', eqStr, diecastIntent), F('car_name', (x, y) => nameScore(x, y) >= 0.6, nameRule),
    F('car_brand', (x, y) => (normBrand(x) ?? 'Hot Wheels') === (normBrand(y) ?? 'Hot Wheels'), brandRule),
    F('car_series', (x, y) => normSeries(x) === normSeries(y), seriesRule), F('car_color', eqStr, saidWord), F('car_year', eqNum, saidNum),
    F('amount', eqNum, saidNum), F('account', eqStr, accountRule), F('got_how', (x, y) => (x ?? 'bought') === (y ?? 'bought'), (va, vb, a, b, ev, n) => cues([[GIFT, 'gift']], 'bought')(va ?? 'bought', vb ?? 'bought', a, b, ev, n)),
    F('gift_from', eqStr, saidWord), F('to_expense', (x, y) => x === y, cues([[OLD_CAR, false], [NEW_BUY, true]])),
    F('date', eqStr, dateRule)],
  gym: [F('went', (x, y) => (x !== false) === (y !== false), (va, vb, a, b, ev, n) => cues([[SKIP_GYM, false], [WENT_GYM, true]])(va !== false, vb !== false, a, b, ev, n)),
    F('date', eqStr, dateRule)],
  weight: [F('kg', (x, y) => eqNum(x, y, 0.2), weightRule), F('date', eqStr, dateRule)],
  bill_paid: [F('item', (x, y) => nameScore(x, y) >= 0.6, nameRule)],
};

// A price no one said is dropped: an AI must never guess money.
function noMadeUpMoney(a: Action, nums: Set<number>) {
  if (a.amount != null && nums.size === 0) a.amount = null;
}

// The bone share is kept only for a cut that has bone; plain meat is boneless.
export function boneCheck(a: Action, ev: Evidence) {
  const said = anyText(ev, BONY) || ev.texts.some(withBone);
  if (a.bone_pct != null && a.bone_pct > 0 && !(said && bonyName(a.food))) return 'bone taken off, but no bone was said';
  if (said && bonyName(a.food) && !(a.bone_pct && a.bone_pct > 0)) return 'bone was said, but not taken off';
  return null;
}

function tidyFood(a: Action, ev: Evidence) {
  if (a.intent !== 'food') return a;
  if (!anyText(ev, RAW)) a.cooked = a.cooked === 'raw' ? a.cooked : 'cooked';
  else a.cooked = a.cooked ?? 'raw';
  return a;
}

function comparePair(a: Action, b: Action, ev: Evidence, nums: Set<number>): Checked | Omit<Ask, 'n'> {
  const fields = FIELDS[family(a.intent)] ?? [];
  const merged: any = { ...a };
  const askA: any = {}, askB: any = {};
  let fromEvidence = false;
  for (const f of fields) {
    const va = (a as any)[f.k], vb = (b as any)[f.k];
    if (f.eq(va, vb)) continue;
    // Without a price there is nothing to add to expenses, so that answer does not matter.
    if (f.k === 'to_expense' && merged.amount == null) continue;
    const p = f.rule(va, vb, a, b, ev, nums);
    if (p === 'ask') { askA[f.k] = va; askB[f.k] = vb; continue; }
    fromEvidence = true;
    merged[f.k] = p === 'a' ? va : p === 'b' ? vb : p.value;
  }
  const doubt = a.doubt || b.doubt;
  const askKeys = Object.keys(askA);

  if (family(a.intent) === 'food') {
    // The amount said beats any guess, so a misread weight cannot carry its numbers in.
    const ga = num(a.grams), gb = num(b.grams);
    const saidG = [ga, gb].find((g) => g > 0 && saidNumber(g, nums)) ?? null;
    if (askKeys.length) {
      return question(a, b, merged, askA, askB, NUTRITION, DIFFERENT);
    }
    // Without a weight said, both answers are brought to the settled quantity before their numbers are compared.
    if (!saidG) { a = forQty(a, merged.qty); b = forQty(b, merged.qty); }
    const ia = foodIssues(a, ev, saidG), ib = foodIssues(b, ev, saidG);
    const boneA = boneCheck(a, ev), boneB = boneCheck(b, ev);
    if (boneA) ia.push(boneA);
    if (boneB) ib.push(boneB);
    const agree = near(num(a.calories), num(b.calories), 0.2, 30) && near(num(a.protein_g), num(b.protein_g), 0.25, 3) &&
      near(num(a.carbs_g), num(b.carbs_g), 0.3, 5) && near(num(a.fat_g), num(b.fat_g), 0.35, 3);
    let best: Action, confidence: number, how: string, judge: [Action, Action] | undefined;
    if (!ia.length && !ib.length && agree) {
      best = energyGap(a) <= energyGap(b) ? a : b; confidence = 0.95; how = 'both AIs agree';
    } else if (!ia.length !== !ib.length) {
      best = ia.length ? b : a; confidence = 0.8; how = `one AI's numbers failed a check (${(ia.length ? ia : ib).join(', ')})`;
    } else {
      best = pickBetter(a, b, ev, saidG); confidence = 0.6; how = 'the two AIs gave different numbers'; judge = [a, b];
    }
    for (const k of NUTRITION) merged[k] = (best as any)[k];
    if (boneCheck(merged, ev) === 'bone taken off, but no bone was said') merged.bone_pct = null;
    merged.cooked = anyText(ev, RAW) ? 'raw' : 'cooked';
    if (doubt && confidence < 0.9) return question(a, b, merged, { ...a }, { ...b }, NUTRITION, unsure(doubt), true);
    return { action: merged, confidence: fromEvidence ? Math.min(confidence, 0.85) : confidence, how, judge };
  }

  if (askKeys.length) return question(a, b, merged, askA, askB, [], DIFFERENT);
  noMadeUpMoney(merged, nums);
  if (doubt && fromEvidence) return question(a, b, merged, { ...a }, { ...b }, [], unsure(doubt), true);
  // Both AIs can agree and still be wrong: money that is not a number the user said is asked.
  if (merged.amount != null && !saidNumber(merged.amount, nums)) return { question: 'Did you mean this?', why: UNSAID_MONEY, options: [{ label: describe(merged), action: merged }] };
  return { action: merged, confidence: fromEvidence ? 0.85 : 0.95, how: fromEvidence ? 'the two AIs differed; kept what matches your words' : 'both AIs agree' };
}

const PER_AMOUNT = ['calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'grams'] as const;
function forQty(x: Action, qty: unknown): Action {
  const from = num(x.qty) || 1, to = num(qty) || 1;
  if (Math.abs(from - to) < 0.001) return x;
  const out: any = { ...x, qty: to };
  for (const k of PER_AMOUNT) if (typeof out[k] === 'number') out[k] = Math.round(out[k] * (to / from) * 10) / 10;
  return out;
}

function question(a: Action, b: Action, merged: any, va: any, vb: any, carry: readonly string[], why: string, all = false): Omit<Ask, 'n'> {
  const optA: any = all ? { ...a } : { ...merged, ...va }, optB: any = all ? { ...b } : { ...merged, ...vb };
  for (const k of carry) { optA[k] = (a as any)[k]; optB[k] = (b as any)[k]; }
  const la = describe(optA), lb = describe(optB);
  if (la === lb) return { question: 'Did you mean this?', why, options: [{ label: la, action: optA }] };
  return { question: 'Which one did you mean?', why, options: [{ label: la, action: optA }, { label: lb, action: optB }] };
}

// ---------- pairing the two lists ----------

function pairUp(A: Action[], B: Action[]) {
  const scores: [number, number, number][] = [];
  A.forEach((a, i) => B.forEach((b, j) => {
    if (family(a.intent) !== family(b.intent)) return;
    const fixed = ['gym', 'weight', 'food_repeat', 'unsupported'].includes(family(a.intent));
    const s = fixed ? 1 : nameScore(nameOf(a), nameOf(b)) + (a.amount != null && a.amount === b.amount ? 0.3 : 0);
    // Two names that share no word are still one thing when each side has only one of that kind.
    const alone = A.filter((x) => family(x.intent) === family(a.intent)).length === 1 && B.filter((x) => family(x.intent) === family(a.intent)).length === 1;
    if (s >= 0.34 || alone) scores.push([s + (alone ? 0.01 : 0), i, j]);
  }));
  scores.sort((x, y) => y[0] - x[0]);
  const ua = new Set<number>(), ub = new Set<number>(), pairs: [Action, Action][] = [];
  for (const [, i, j] of scores) {
    if (ua.has(i) || ub.has(j)) continue;
    ua.add(i); ub.add(j); pairs.push([A[i], B[j]]);
  }
  return { pairs, onlyA: A.filter((_, i) => !ua.has(i)), onlyB: B.filter((_, j) => !ub.has(j)) };
}

// One AI's own slip: a car bought for a price must not also come back as a separate expense.
function dropCarExpenses(list: Action[], all: Action[]) {
  const cars = all.filter((a) => a.intent === 'diecast_add' && a.amount != null);
  return list.filter((a) => !(a.intent === 'expense' && cars.some((c) => c.amount === a.amount &&
    (nameScore(a.item, c.car_name) >= 0.5 || /diecast|hot ?wheels|matchbox|model car|toy car/i.test(a.item ?? '')))));
}

// A bill paid is not also a new expense: the bill adds its own on its due date.
function dropBillExpenses(list: Action[], all: Action[]) {
  const paid = all.filter((a) => a.intent === 'bill_paid');
  return list.filter((a) => !(a.intent === 'expense' && paid.some((p) => nameScore(a.item, p.item) >= 0.5)));
}

// ---------- the whole answer ----------

// a = the main AI's actions (Gemini), b = the checker's (Groq); null when that AI did not answer.
export function verify(a: Action[] | null, b: Action[] | null, ev: Evidence): Verdict {
  const nums = new Set(ev.texts.flatMap((t) => [...numbersIn(t)]));
  const all = [...(a ?? []), ...(b ?? [])];
  const A = dropBillExpenses(dropCarExpenses((a ?? []).map((x) => tidyFood({ ...x }, ev)), all), all);
  const B = dropBillExpenses(dropCarExpenses((b ?? []).map((x) => tidyFood({ ...x }, ev)), all), all);
  const out: Verdict = { save: [], asks: [], info: [] };
  const ask = (q: Omit<Ask, 'n'>) => out.asks.push({ n: out.asks.length, ...q });
  const both = a != null && b != null;

  const { pairs, onlyA, onlyB } = both ? pairUp(A, B) : { pairs: [], onlyA: A, onlyB: B };
  for (const [x, y] of pairs) {
    if (x.intent === 'unsupported') { out.info.push(x.text ?? y.text ?? ''); continue; }
    const r = comparePair(x, y, ev, nums);
    if ('options' in r) ask(r); else out.save.push(r);
  }
  const found = [...pairs.map(([x]) => x), ...onlyA, ...onlyB].filter((x) => x.intent !== 'unsupported');
  for (const x of [...onlyA, ...onlyB]) {
    if (x.intent === 'unsupported') {
      // Shown only when the other AI did not turn the same words into an entry.
      if (!found.some((f) => nameScore(nameOf(f), x.text) >= 0.5)) out.info.push(x.text ?? '');
      continue;
    }
    noMadeUpMoney(x, nums);
    if (x.intent === 'food') {
      const bone = boneCheck(x, ev);
      if (bone === 'bone taken off, but no bone was said') x.bone_pct = null;
    }
    const issues = x.intent === 'food' ? foodIssues(x, ev) : [];
    if (both && (x.doubt || (!nameSaid(nameOf(x), ev.texts) && !['gym', 'weight', 'food_repeat'].includes(x.intent)))) {
      ask({ question: 'Did you mean this?', why: x.doubt ? unsure(x.doubt) : 'Only one AI found this, and its name is not in your words, so it was not saved yet.', options: [{ label: describe(x), action: x }] });
      continue;
    }
    if (x.doubt || (x.amount != null && !saidNumber(x.amount, nums))) {
      ask({ question: 'Did you mean this?', why: x.doubt ? unsure(x.doubt) : UNSAID_MONEY, options: [{ label: describe(x), action: x }] });
      continue;
    }
    out.save.push({
      action: x,
      confidence: (both ? 0.75 : 0.7) - (issues.length ? 0.15 : 0),
      how: (both ? 'only one AI found it; it matches your words' : 'checked by one AI only') + (issues.length ? ` (${issues.join(', ')})` : ''),
      // Numbers that fail a food check get a second, focused look.
      ...(issues.length ? { judge: [x, x] as [Action, Action] } : {}),
    });
  }
  return out;
}
