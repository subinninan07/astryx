import { sql, ensureSchema, istToday, istTime } from '../lib/db';
import { pushReady, sendPush } from '../lib/push';
import { runBills } from '../lib/apply';
import { GYM_HOLD } from '../lib/util';
import type { User } from '../lib/auth';

// Runs every 15 minutes and sends each reminder at most once a day.
export const config = { schedule: '*/15 * * * *' };

const GYM_AFTER_MIN = 60;
const BILLS_AT = 9 * 60;
const MONEY_AT = 21 * 60;
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const rupee = (v: unknown) => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });

async function claim(userId: number, kind: string, day: string) {
  const r = await sql`INSERT INTO reminders_sent (user_id, kind, day) VALUES (${userId}, ${kind}, ${day}) ON CONFLICT DO NOTHING RETURNING 1`;
  return r.length > 0;
}

export default async () => {
  if (!pushReady()) return new Response('reminders off');
  await ensureSchema();
  const today = istToday();
  const now = toMin(istTime());
  const dow = new Date(today + 'T12:00:00Z').getUTCDay();
  await sql`DELETE FROM recent_entries WHERE at < now() - interval '1 day'`;
  const dayNum = Number(today.slice(8));
  const [y, mo] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const users = await sql`SELECT u.id, u.sections, u.gym_days, u.gym_time,
                                 COALESCE(u.gym_arrived_at > now() - ${GYM_HOLD} * interval '1 minute', FALSE) AS at_gym,
                                 (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id)::int AS accounts
                          FROM users u WHERE NOT u.paused AND EXISTS (SELECT 1 FROM push_subs p WHERE p.user_id = u.id)`;
  for (const u of users) {
    try {
      // Someone still at the gym gets marked on leaving, so they are not asked yet.
      if (u.sections.includes('gym') && u.gym_days.includes(dow) && !u.at_gym && now >= toMin(u.gym_time) + GYM_AFTER_MIN) {
        const [done] = await sql`SELECT 1 FROM gym_days WHERE user_id = ${u.id} AND day = ${today}`;
        if (!done && (await claim(u.id, 'gym', today))) {
          await sendPush(u.id, { title: 'Did you go to the gym today?', body: 'Open Astryx to answer, or say "I went to the gym".' });
        }
      }
      // A bill on the 29th to 31st is due on the last day of a shorter month.
      if (u.sections.includes('bills') && now >= BILLS_AT) {
        await runBills(u as User);
        const bills = await sql`SELECT r.id, r.item, r.amount, EXISTS (SELECT 1 FROM expenses e WHERE e.user_id = r.user_id AND e.source = 'bill'
                                  AND e.item = r.item AND e.spent_on = ${today}::date) AS added
                                FROM recurring r
                                WHERE r.user_id = ${u.id} AND r.active AND r.remind AND (r.day = ${dayNum} OR (r.day > ${dayNum} AND ${dayNum} = ${lastDay}))`;
        for (const b of bills) {
          if (!(await claim(u.id, `bill:${b.id}`, today))) continue;
          await sendPush(u.id, {
            title: `${b.item} is due today${b.amount != null ? ' · ' + rupee(b.amount) : ''}`,
            body: b.added ? 'Added to your expenses. Open Astryx to see your bills.' : 'Time to pay it. Open Astryx to see your bills.',
          });
        }
      }
      if (u.sections.includes('expenses') && now >= MONEY_AT) {
        const [c] = await sql`SELECT COUNT(*) FILTER (WHERE account_id IS NULL AND amount IS NOT NULL AND NOT skip_account)::int AS acc,
                                     COUNT(*) FILTER (WHERE amount IS NULL)::int AS amt
                              FROM expenses WHERE user_id = ${u.id} AND spent_on > ${today}::date - 31`;
        const acc = u.accounts > 1 ? c.acc : 0;
        if ((acc || c.amt) && (await claim(u.id, 'money', today))) {
          const parts = [acc ? `${acc} need an account` : '', c.amt ? `${c.amt} need an amount` : ''].filter(Boolean);
          await sendPush(u.id, { title: 'Expenses to check', body: parts.join(', ') + '. Open Astryx to fix them.' });
        }
      }
    } catch (e) {
      console.error('reminder failed for user', u.id, e);
    }
  }
  await sql`DELETE FROM reminders_sent WHERE day < ${today}::date - 7`;
  return new Response('ok');
};
