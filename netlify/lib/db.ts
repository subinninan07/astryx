import { neon } from '@netlify/neon';

// DATE columns come back as local-midnight Dates; UTC keeps them on the right day on any machine.
process.env.TZ = 'UTC';

export const sql = neon();

let ready: Promise<void> | null = null;

// To change a table later, add an ALTER TABLE ... ADD COLUMN IF NOT EXISTS line and raise this number.
const SCHEMA_VERSION = 5;
const SECTIONS_DEFAULT = `ARRAY['expenses','bills','food','gym','diecast']`;
// Statements guarded by this run only once, even when a later version runs the whole list again.
const ONCE_V4 = `NOT EXISTS (SELECT 1 FROM settings WHERE key = 'moved_v4')`;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    pin_hash TEXT NOT NULL,
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    paused BOOLEAN NOT NULL DEFAULT FALSE,
    daily_limit INT,
    voice_key_hash TEXT,
    setup_done BOOLEAN NOT NULL DEFAULT FALSE,
    sections TEXT[] NOT NULL DEFAULT ${SECTIONS_DEFAULT},
    goals JSONB NOT NULL DEFAULT '{"protein":120,"calories":2200,"carbs":250,"fat":70}',
    gym_days INT[] NOT NULL DEFAULT ARRAY[1,2,3,5,6],
    gym_time TEXT NOT NULL DEFAULT '18:30',
    total_budget NUMERIC,
    failed_pins INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    session_v INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS accounts (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('bank','card','cash')),
    name TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#8F7BFF',
    budget NUMERIC,
    is_custom BOOLEAN NOT NULL DEFAULT FALSE
  )`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item TEXT NOT NULL,
    amount NUMERIC,
    category_id INT REFERENCES categories(id) ON DELETE SET NULL,
    account_id INT REFERENCES accounts(id) ON DELETE SET NULL,
    skip_account BOOLEAN NOT NULL DEFAULT FALSE,
    spent_on DATE NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS expenses_user_day ON expenses (user_id, spent_on)`,
  `CREATE TABLE IF NOT EXISTS foods (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    qty NUMERIC NOT NULL DEFAULT 1,
    meal TEXT NOT NULL DEFAULT 'snack',
    calories NUMERIC NOT NULL DEFAULT 0,
    protein NUMERIC NOT NULL DEFAULT 0,
    carbs NUMERIC NOT NULL DEFAULT 0,
    fat NUMERIC NOT NULL DEFAULT 0,
    fiber NUMERIC NOT NULL DEFAULT 0,
    sugar NUMERIC NOT NULL DEFAULT 0,
    from_my_foods BOOLEAN NOT NULL DEFAULT FALSE,
    eaten_on DATE NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS foods_user_day ON foods (user_id, eaten_on)`,
  `CREATE TABLE IF NOT EXISTS my_foods (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    calories NUMERIC NOT NULL DEFAULT 0,
    protein NUMERIC NOT NULL DEFAULT 0,
    carbs NUMERIC NOT NULL DEFAULT 0,
    fat NUMERIC NOT NULL DEFAULT 0,
    fiber NUMERIC NOT NULL DEFAULT 0,
    sugar NUMERIC NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS cars (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    series TEXT,
    year INT,
    color TEXT,
    kind TEXT NOT NULL DEFAULT 'mainline',
    got_how TEXT NOT NULL DEFAULT 'bought',
    gift_from TEXT,
    price NUMERIC,
    wanted BOOLEAN NOT NULL DEFAULT FALSE,
    photo_v INT,
    expense_id INT REFERENCES expenses(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS gym_days (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    went BOOLEAN NOT NULL,
    PRIMARY KEY (user_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS weights (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    kg NUMERIC NOT NULL,
    PRIMARY KEY (user_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS recurring (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item TEXT NOT NULL,
    amount NUMERIC NOT NULL,
    category_id INT REFERENCES categories(id) ON DELETE SET NULL,
    account_id INT REFERENCES accounts(id) ON DELETE SET NULL,
    day INT NOT NULL CHECK (day BETWEEN 1 AND 31),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    last_month TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS history (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    created JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS history_user ON history (user_id, id)`,
  `CREATE TABLE IF NOT EXISTS ai_usage (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    calls INT NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS ai_calls (
    at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key TEXT NOT NULL,
    counter BIGINT NOT NULL DEFAULT 0,
    transports TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS challenges (
    key TEXT PRIMARY KEY,
    challenge TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS push_subs (
    endpoint TEXT PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sub JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS reminders_sent (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    day DATE NOT NULL,
    PRIMARY KEY (user_id, kind, day)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL
  )`,
  // version 3: gym check-in by location, backup AI count
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS gym_arrived_at TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS gym_link_v INT NOT NULL DEFAULT 1`,
  `ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS backup INT NOT NULL DEFAULT 0`,
  // version 4: diecast brands, sections set by the admin, bill reminders
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS brand TEXT`,
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS to_expense BOOLEAN NOT NULL DEFAULT FALSE`,
  `UPDATE cars SET to_expense = TRUE WHERE expense_id IS NOT NULL`,
  `UPDATE cars SET brand = 'Hot Wheels' WHERE brand IS NULL AND ${ONCE_V4}`,
  `UPDATE cars SET series = CASE kind WHEN 'mainline' THEN 'Mainline' WHEN 'premium' THEN 'Premium' ELSE 'Treasure Hunt' END
     WHERE series IS NULL AND kind IN ('mainline', 'premium', 'treasure_hunt') AND ${ONCE_V4}`,
  `ALTER TABLE recurring ADD COLUMN IF NOT EXISTS remind BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE recurring ADD COLUMN IF NOT EXISTS add_expense BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE recurring ALTER COLUMN amount DROP NOT NULL`,
  `ALTER TABLE users ALTER COLUMN sections SET DEFAULT ${SECTIONS_DEFAULT}`,
  `UPDATE users SET sections = array_replace(sections, 'hotwheels', 'diecast')`,
  // Bills used to sit inside Money, so whoever had Money keeps them.
  `UPDATE users SET sections = sections || ARRAY['bills'] WHERE 'expenses' = ANY(sections) AND NOT ('bills' = ANY(sections)) AND ${ONCE_V4}`,
  `UPDATE categories c SET name = 'Diecast' WHERE c.name = 'Hot Wheels' AND NOT c.is_custom AND ${ONCE_V4}
     AND NOT EXISTS (SELECT 1 FROM categories d WHERE d.user_id = c.user_id AND d.name = 'Diecast')`,
  // Two-AI check: questions the AIs could not settle, and what each AI said
  `ALTER TABLE history ADD COLUMN IF NOT EXISTS pending JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE history ADD COLUMN IF NOT EXISTS checks JSONB`,
  // Photos found online: wanted = look one up, auto = picked without the user, source = the page it came from
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS photo_wanted BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS photo_auto BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS photo_source TEXT`,
  // Entries being read right now, so two copies sent at once are not both saved; and when a Retry started
  `CREATE TABLE IF NOT EXISTS recent_entries (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
  )`,
  `ALTER TABLE history ADD COLUMN IF NOT EXISTS tried_at TIMESTAMPTZ`,
  // When each person last opened the app, for the admin's usage view
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ`,
  `INSERT INTO settings (key, value) VALUES ('moved_v4', 'true') ON CONFLICT (key) DO NOTHING`,
  // How much of a food was eaten, in grams (ml for drinks)
  `ALTER TABLE foods ADD COLUMN IF NOT EXISTS grams NUMERIC`,
];

export const SECTIONS = ['expenses', 'bills', 'food', 'gym', 'diecast'];

export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        const [row] = await sql`SELECT value FROM settings WHERE key = 'schema'`;
        if (Number(row?.value) === SCHEMA_VERSION) return;
      } catch { /* first run: tables do not exist yet */ }
      await sql.transaction([
        ...SCHEMA.map((s) => sql.query(s)),
        sql.query(`INSERT INTO settings (key, value) VALUES ('schema', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = $1::jsonb`, [String(SCHEMA_VERSION)]),
      ]);
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

export type Limits = { perUserDaily: number; totalDaily: number; perMinute: number; maxUsers: number; gymMinutes: number };

// gymMinutes: the shortest stay that counts as a gym day.
export const DEFAULT_LIMITS: Limits = { perUserDaily: 50, totalDaily: 450, perMinute: 12, maxUsers: 10, gymMinutes: 20 };

export async function getLimits(): Promise<Limits> {
  const rows = await sql`SELECT value FROM settings WHERE key = 'limits'`;
  return { ...DEFAULT_LIMITS, ...((rows[0]?.value as Partial<Limits>) ?? {}) };
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const rows = await sql`SELECT value FROM settings WHERE key = ${key}`;
  return (rows[0]?.value as T) ?? fallback;
}

export async function setSetting(key: string, value: unknown) {
  await sql`INSERT INTO settings (key, value) VALUES (${key}, ${JSON.stringify(value)})
            ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(value)}`;
}

export const DEFAULT_CATEGORIES: [string, string][] = [
  ['Food', '#8F7BFF'],
  ['Travel', '#5B8CFF'],
  ['Bills', '#E5C850'],
  ['Shopping', '#38D9C0'],
  ['Electronics', '#7FD3FF'],
  ['Health', '#FF7AA8'],
  ['Diecast', '#FF9F5A'],
  ['Other', '#6B7090'],
];

// The Gemini free quota resets at midnight Pacific time, so usage days follow that clock.
export function quotaDay(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d);
}

export function istToday(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

export function istTime(d = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}
