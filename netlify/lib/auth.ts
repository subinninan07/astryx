import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from './db';

const SESSION_DAYS = 30;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new HttpError(500, 'SESSION_SECRET is not set');
  return s;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url');

function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// A photo link the server found itself, so the photo fetcher may open it.
export const signLink = (url: string) => sign(`photo:${url}`).slice(0, 22);
export const linkSigned = (url: string, sig: string) => !!sig && same(signLink(url), sig);

// session_v goes up when a PIN changes, which ends every older login.
export function makeSession(userId: number, version: number): string {
  const body = `${userId}.${version}.${Date.now() + SESSION_DAYS * 864e5}`;
  return `${body}.${sign(body)}`;
}

function readSession(token: string): { uid: number; v: number } | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [uid, v, exp, sig] = parts;
  if (!same(sig, sign(`${uid}.${v}.${exp}`)) || Number(exp) < Date.now()) return null;
  return { uid: Number(uid), v: Number(v) };
}

export const photoSig = (uid: number, carId: number, v: number) => sign(`photo.${uid}.${carId}.${v}`).slice(0, 22);
export const checkPhotoSig = (uid: number, carId: number, v: number, sig: string) => same(sig, photoSig(uid, carId, v));

export const gymSig = (uid: number, v: number) => sign(`gym.${uid}.${v}`).slice(0, 22);
export const checkGymSig = (uid: number, v: number, sig: string) => same(sig, gymSig(uid, v));

export const hashKey =(k: string) => createHash('sha256').update(k).digest('hex');

export function newVoiceKey(): string {
  return randomBytes(24).toString('base64url');
}

export type User = {
  id: number;
  username: string;
  is_admin: boolean;
  paused: boolean;
  daily_limit: number | null;
  setup_done: boolean;
  sections: string[];
  goals: Record<string, number>;
  gym_days: number[];
  gym_time: string;
  total_budget: string | null;
  created_at: string;
};

export const USER_COLS = 'id, username, is_admin, paused, daily_limit, setup_done, sections, goals, gym_days, gym_time, total_budget, created_at';

export async function userFromRequest(req: Request): Promise<User> {
  const auth = req.headers.get('authorization') ?? '';
  const s = auth.startsWith('Bearer ') ? readSession(auth.slice(7)) : null;
  if (!s) throw new HttpError(401, 'Please log in again');
  const rows = await sql.query(`SELECT ${USER_COLS}, session_v FROM users WHERE id = $1`, [s.uid]);
  const u = rows[0] as (User & { session_v: number }) | undefined;
  if (!u || u.session_v !== s.v) throw new HttpError(401, 'Please log in again');
  if (u.paused) throw new HttpError(403, 'Your account is paused. Please contact the admin.');
  return u;
}

export async function userFromVoiceKey(req: Request): Promise<User> {
  const key = req.headers.get('x-voice-key') ?? '';
  if (!key) throw new HttpError(401, 'Missing voice key');
  const rows = await sql.query(`SELECT ${USER_COLS} FROM users WHERE voice_key_hash = $1`, [hashKey(key)]);
  const u = rows[0] as User | undefined;
  if (!u) throw new HttpError(401, 'This Shortcut key is not valid. Set it up again from Settings.');
  if (u.paused) throw new HttpError(403, 'Your account is paused. Please contact the admin.');
  return u;
}

export function requireAdmin(u: User) {
  if (!u.is_admin) throw new HttpError(403, 'Admin only');
}
