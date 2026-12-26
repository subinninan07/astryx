import { sql, ensureSchema, istToday, istTime } from '../lib/db';
import { pushReady, sendPush } from '../lib/push';
import { runBills } from '../lib/apply';
import { GYM_HOLD } from '../lib/util';
import { addDays, isDue } from '../../src/bills';
import type { User } from '../lib/auth';

// Runs every 15 minutes and sends each reminder at most once a day.
export const config = { schedule: '*/15 * * * *' };

const GYM_AFTER_MIN = 60;
const BILLS_AT = 9 * 60;
// Auto-debit happens early on the due date, so the first reminder comes the day before, and one more that night if it is not marked paid.
const DAY_BEFORE_AT = 11 * 60;
const ON_DAY_AT = 21 * 60;
const MONEY_AT = 21 * 60;
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const rupee = (v: unknown) => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });

async function claim(userId: number, kind: string, day: string) {
  const r = await sql`INSERT INTO reminders_sent (user_id, kind, day) VALUES (${userId}, ${kind}, ${day}) ON CONFLICT DO NOTHING RETURNING 1`;
  return r.length > 0;
}

// Written to the person by name. Tapping it opens the bill, where it can be marked paid.
export function billMessage(username: string, b: any, when: 'tomorrow' | 'today') {
  const name = username ? username[0].toUpperCase() + username.slice(1) : '';
  const hi = name ? `Hi ${name}, ` : '';
  const amount = b.amount != null ? rupee(b.amount) : '';
  const where = b.account ? ` in ${b.account}` : ' in your account';
  if (b.card_id != null) {
    return when === 'tomorrow'
      ? { title: `${hi}your ${b.item} is due tomorrow`, body: `Please pay it by tomorrow${b.auto_pay ? ' (auto-debit is on, so keep the money ready)' : ''}. No spends this month? Tap and choose "No bill this month".` }
      : { title: `${hi}your ${b.item} is due today`, body: 'Paid already? Tap to mark it paid, or choose "No bill this month".' };
  }
  if (when === 'tomorrow') {
    return b.auto_pay
      ? { title: `${hi}${b.item} is auto-debited tomorrow`, body: `${amount || 'The amount'} goes early tomorrow morning. Please keep ${amount ? 'it' : 'enough money'} ready${where}.` }
      : { title: `${hi}${b.item} is due tomorrow`, body: `Please pay${amount ? ' ' + amount : ' it'} by tomorrow. Paid already? Tap to mark it paid, or say "I paid ${b.item}".` };
  }
  return b.auto_pay
    ? { title: `${hi}was ${b.item} debited today?`, body: `${amount ? amount + ' was' : 'It was'} due for auto-debit this morning. Tap to mark it paid, or say "I paid ${b.item}".` }
    : { title: `${hi}${b.item} is due today`, body: `Please pay${amount ? ' ' + amount : ' it'} today. Paid already? Tap to mark it paid, or say "I paid ${b.item}".` };
}

export default async () => {
  if (!pushReady()) return new Response('reminders off');
  await ensureSchema();
  const today = istToday();
  const now = toMin(istTime());
  const dow = new Date(today + 'T12:00:00Z').getUTCDay();
  await sql`DELETE FROM recent_entries WHERE at < now() - interval '1 day'`;
  const users = await sql`SELECT u.id, u.username, u.sections, u.gym_days, u.gym_time,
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
      if (u.sections.includes('bills') && now >= BILLS_AT) await runBills(u as User);
      // Daily ones get no reminder. One marked paid (or a card with no bill this month) gets none for that due date.
      if (u.sections.includes('bills') && now >= DAY_BEFORE_AT) {
        const tomorrow = addDays(today, 1);
        const bills = await sql`SELECT r.*, a.name AS account FROM recurring r LEFT JOIN accounts a ON a.id = r.account_id
                                WHERE r.user_id = ${u.id} AND r.active AND r.remind AND r.every <> 'day'`;
        for (const b of bills) {
          const when = isDue(b, tomorrow) ? 'tomorrow' : now >= ON_DAY_AT && isDue(b, today) ? 'today' : null;
          if (!when) continue;
          const due = when === 'tomorrow' ? tomorrow : today;
          if (b.paid_for === due) continue;
          if (!(await claim(u.id, `bill-${when}:${b.id}`, due))) continue;
          await sendPush(u.id, { ...billMessage(u.username, b, when), url: `/?bill=${b.id}` });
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
