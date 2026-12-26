// Shared by the app and the server, so both work out due dates the same way.
export const BILL_KINDS = ['Subscription', 'Rent', 'EMI', 'Bill', 'SIP / Investment', 'Insurance', 'Credit card', 'Other'];
// The Money categories that fit bills, shown in the Bills form.
export const BILL_CATEGORIES = ['Subscriptions', 'Rent', 'Loan & EMI', 'Bills', 'Electricity', 'Water Bill', 'Mobile & Internet', 'Investments',
  'Car & Bike Insurance', 'Home Maintenance', 'Education', 'Gym & Fitness', 'Other'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export type Every = 'day' | 'week' | 'month';
// every_n counts months: 1 monthly, 3 quarterly, 6 half-yearly, 12 yearly, or any 2 to 11.
export const OFTEN: { key: string; label: string; every: Every; n: number }[] = [
  { key: 'daily', label: 'Daily', every: 'day', n: 1 },
  { key: 'weekly', label: 'Weekly', every: 'week', n: 1 },
  { key: 'monthly', label: 'Monthly', every: 'month', n: 1 },
  { key: 'quarterly', label: 'Quarterly', every: 'month', n: 3 },
  { key: 'half', label: 'Half-yearly', every: 'month', n: 6 },
  { key: 'yearly', label: 'Yearly', every: 'month', n: 12 },
  { key: 'custom', label: 'Every few months…', every: 'month', n: 2 },
];

type Bill = { every?: string | null; every_n?: number | string | null; day?: number | string | null; weekday?: number | string | null; start_month?: string | null };

export function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysIn = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const monthsFrom = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export const everyOf = (b: Bill): Every => (b.every === 'day' || b.every === 'week' ? b.every : 'month');
export const monthsOf = (b: Bill) => Math.min(12, Math.max(1, Number(b.every_n) || 1));
export const oftenKey = (b: Bill) => {
  const e = everyOf(b);
  if (e !== 'month') return e === 'day' ? 'daily' : 'weekly';
  return ({ 1: 'monthly', 3: 'quarterly', 6: 'half', 12: 'yearly' } as Record<number, string>)[monthsOf(b)] ?? 'custom';
};

// A day of the month past a short month's end falls on its last day. Before its first month, a bill of every few months is not due.
export function isDue(b: Bill, date: string) {
  const e = everyOf(b);
  if (e === 'day') return true;
  if (e === 'week') return new Date(date + 'T12:00:00Z').getUTCDay() === Number(b.weekday ?? 0);
  const month = date.slice(0, 7);
  const n = monthsOf(b);
  if (n > 1) {
    const gap = monthsFrom(b.start_month ?? month, month);
    if (gap < 0 || gap % n) return false;
  }
  return Number(date.slice(8, 10)) === Math.min(Number(b.day) || 1, daysIn(month));
}

// The first due date on or after the day given (a year ahead at most).
export function nextDue(b: Bill, from: string) {
  for (let i = 0; i <= 400; i++) { const d = addDays(from, i); if (isDue(b, d)) return d; }
  return null;
}
// The last due date on or before the day given.
export function lastDue(b: Bill, upto: string) {
  for (let i = 0; i <= 400; i++) { const d = addDays(upto, -i); if (isDue(b, d)) return d; }
  return null;
}
// Due dates after one day, up to another (both as YYYY-MM-DD), for adding a bill to expenses.
export function dueBetween(b: Bill, after: string, upto: string) {
  const out: string[] = [];
  let d = addDays(after, 1);
  if (daysBetween(d, upto) > 400) d = addDays(upto, -400);
  for (; d <= upto; d = addDays(d, 1)) if (isDue(b, d)) out.push(d);
  return out;
}
// The due date a payment made today is for: the nearer of the last one and the next one.
export function payingFor(b: Bill, today: string) {
  const next = nextDue(b, today);
  const last = lastDue(b, addDays(today, -1));
  if (!last || !next) return next ?? last;
  return daysBetween(last, today) < daysBetween(today, next) ? last : next;
}

const ord = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
export function oftenText(b: Bill) {
  const e = everyOf(b), n = monthsOf(b), day = Number(b.day) || 1;
  if (e === 'day') return 'Every day';
  if (e === 'week') return `Every ${WEEKDAYS[Number(b.weekday ?? 0)]}`;
  if (n === 1) return `Every month on the ${ord(day)}`;
  if (n === 12) {
    const m = new Date(`${b.start_month ?? '2000-01'}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
    return `Every year on ${day} ${m}`;
  }
  return `Every ${n} months on the ${ord(day)}`;
}
// What it comes to in a month, for the total.
export function perMonth(b: Bill & { amount?: unknown }) {
  const a = Number(b.amount ?? 0);
  const e = everyOf(b);
  return e === 'day' ? (a * 365) / 12 : e === 'week' ? (a * 52) / 12 : a / monthsOf(b);
}
export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

// A card's bill is due about 20 days after its bill date, the usual gap. Both can be changed.
export const dueAfterBill = (billDay: number) => ((billDay - 1 + 20) % 30) + 1;
export function cardBill(card: any, billDay: number | null = null) {
  return { card_id: card.id, kind: 'Credit card', item: `${card.name} bill`, every: 'month', every_n: 1, bill_day: billDay, day: billDay ? dueAfterBill(billDay) : 1,
    auto_pay: false, remind: true, add_expense: false, active: true };
}
