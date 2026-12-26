const TOKEN = 'astryx_token';
const CACHE = 'astryx_cache';

export const session = {
  get: () => localStorage.getItem(TOKEN),
  set: (t: string) => localStorage.setItem(TOKEN, t),
  clear: () => { localStorage.removeItem(TOKEN); localStorage.removeItem(CACHE); },
};

// The last data seen, so the app opens at once and still shows something without internet.
export const cache = {
  get: (): { me: Me; data: Data } | null => {
    try { return JSON.parse(localStorage.getItem(CACHE) ?? 'null'); } catch { return null; }
  },
  set: (v: { me: Me; data: Data }) => {
    try { localStorage.setItem(CACHE, JSON.stringify(v)); } catch { /* storage full: skip */ }
  },
};

async function send(path: string, method: string, body?: unknown) {
  const t = session.get();
  try {
    return await fetch(`/api/${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('No internet. Try again.');
  }
}

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await send(path, method, body);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && session.get()) {
    session.clear();
    location.reload();
  }
  if (!res.ok) throw new Error(data.error ?? (res.status >= 500 ? 'The server had a problem. Try again.' : 'Something went wrong'));
  return data as T;
}

// A file from the server (e.g. a photo), as a Blob.
export async function apiBlob(path: string): Promise<Blob> {
  const res = await send(path, 'GET');
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not get that photo');
  return res.blob();
}

// Opens the iPhone share sheet so the file can be saved to Files; plain download elsewhere.
export async function download(path: string, filename: string) {
  const res = await send(path, 'GET');
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Download failed');
  const blob = await res.blob();
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); } catch (e: any) { if (e?.name !== 'AbortError') throw e; }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export const rupee = (v: unknown) =>
  '₹' + Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

// Short enough to sit under a date: ₹250, ₹1.2k, ₹1.5L.
export const shortRupee = (v: number) => {
  const one = (x: number) => String(Math.round(x * 10) / 10);
  return v >= 1e5 ? `₹${one(v / 1e5)}L` : v >= 1e3 ? `₹${one(v / 1e3)}k` : `₹${Math.round(v)}`;
};

export const todayIST = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const clockIST = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
export const sum = (rows: any[], k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
export const nowIST = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());

export function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export const dayOf = (v: unknown) => String(v ?? '').slice(0, 10);
export const dow = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay();
export const monthName = (month: string, long = true) =>
  new Date(month + '-15T00:00:00Z').toLocaleString('en-IN', { month: long ? 'long' : 'short', year: month.slice(0, 4) === todayIST().slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' });
export const niceDay = (day: string) =>
  day === todayIST() ? 'Today' : day === addDays(todayIST(), -1) ? 'Yesterday'
    : new Date(day + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export type User = {
  id: number; username: string; is_admin: boolean; setup_done: boolean;
  sections: string[]; goals: Record<string, number>; gym_days: number[]; gym_time: string; total_budget: string | null;
  created_at: string;
};
export type Me = {
  user: User; callsToday: number; callLimit: number; hasFaceId: boolean; hasPush: boolean;
  pushKey: string | null; resetsAt: string; shortcutLink: string; totalToday?: number; totalLimit?: number;
  gymLinks: { arrive: string; leave: string }; gymArrivedAt: string | null; gymMinutes: number;
};
export type Data = {
  stamp?: string; month: string; expenses: any[]; categories: any[]; accounts: any[]; foods: any[]; myFoods: any[];
  cars: any[]; gym: { day: string; went: boolean }[]; history: any[]; unassigned: any[];
  recurring: any[]; weights: { day: string; kg: number }[];
};
export const guessMeal = () => {
  const t = nowIST();
  return t < '11:00' ? 'breakfast' : t < '16:00' ? 'lunch' : t < '19:00' ? 'snack' : 'dinner';
};
