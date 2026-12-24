export const pad = (n: number) => String(n).padStart(2, '0');

export const isDay = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};

export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function daysIn(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// Dates a monthly bill is due after the last month it was added, up to today (at most 12).
export function billDates(day: number, lastMonth: string | null, today: string): string[] {
  const cur = today.slice(0, 7);
  const dom = Number(today.slice(8, 10));
  let m = lastMonth ? addMonths(lastMonth, 1) : cur;
  if (m < addMonths(cur, -11)) m = addMonths(cur, -11);
  const out: string[] = [];
  while (m <= cur) {
    const d = Math.min(day, daysIn(m));
    if (m < cur || dom >= d) out.push(`${m}-${pad(d)}`);
    m = addMonths(m, 1);
  }
  return out;
}

// A new bill starts from its next due day, so one already paid this month is not added twice.
export function billStartMonth(day: number, today: string) {
  const cur = today.slice(0, 7);
  return Number(today.slice(8, 10)) >= Math.min(day, daysIn(cur)) ? cur : addMonths(cur, -1);
}

function laOffsetMinutes(d: Date) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'longOffset' })
    .formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const m = name.match(/GMT([+-])(\d{2}):(\d{2})/);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -480;
}

// Gemini's daily quota resets at midnight Pacific time: 1:30 PM IST in winter, 12:30 PM in US summer.
export function resetTimeIST(d = new Date()) {
  const mins = (((-laOffsetMinutes(d) + 330) % 1440) + 1440) % 1440;
  const h = Math.floor(mins / 60);
  return `${h % 12 || 12}:${pad(mins % 60)} ${h < 12 ? 'AM' : 'PM'}`;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Exact name first; else the one name that contains, or is contained in, what was said.
export function matchName<T extends { name: string }>(list: T[], said?: string | null): T | undefined {
  const k = key(said ?? '');
  if (!k) return undefined;
  const exact = list.find((x) => key(x.name) === k);
  if (exact || k.length < 3) return exact;
  const near = list.filter((x) => { const n = key(x.name); return n.length >= 3 && (n.includes(k) || k.includes(n)); });
  return near.length === 1 ? near[0] : undefined;
}

export const withBone = (s: string) => /\bwith\s*(the\s*)?bones?\b|\bbone[\s-]*in\b/i.test(s);

export const carWords = (s: string) =>
  s.toLowerCase().replace(/hot ?wheels?/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter((w) => w.length > 1);

export function carScore(query: string, name: string) {
  const words = carWords(query);
  if (!words.length) return 0;
  const n = carWords(name).join(' ');
  return words.filter((w) => n.includes(w)).length / words.length;
}

export const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const GYM_MIN_STAY = 20;
// A longer gap means an arrive or leave was missed, so it is not counted.
export const GYM_MAX_STAY = 300;
// How long the app waits for Leave before it asks "Did you go?" anyway (a Leave can be missed).
export const GYM_HOLD = 180;
