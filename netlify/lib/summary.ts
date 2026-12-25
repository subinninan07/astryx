import { sql, istToday } from './db';
import type { User } from './auth';
import { addMonths, daysIn } from './util';

export async function monthSummary(user: User, month: string) {
  const from = `${month}-01`;
  const to = `${addMonths(month, 1)}-01`;
  const prevFrom = `${addMonths(month, -1)}-01`;
  const uid = user.id;
  const [[money], [prev], top, food, [gym], weights, [cars], [firstGym]] = await Promise.all([
    sql`SELECT COALESCE(SUM(amount),0)::float AS spent, COALESCE(SUM(amount) FILTER (WHERE source = 'bill'),0)::float AS bills, COUNT(*)::int AS n
        FROM expenses WHERE user_id = ${uid} AND spent_on >= ${from}::date AND spent_on < ${to}::date`,
    sql`SELECT COALESCE(SUM(amount),0)::float AS spent FROM expenses WHERE user_id = ${uid} AND spent_on >= ${prevFrom}::date AND spent_on < ${from}::date`,
    sql`SELECT COALESCE(c.name, 'Other') AS name, COALESCE(c.color, '#6B7090') AS color, SUM(e.amount)::float AS spent
        FROM expenses e LEFT JOIN categories c ON c.id = e.category_id
        WHERE e.user_id = ${uid} AND e.spent_on >= ${from}::date AND e.spent_on < ${to}::date AND e.amount IS NOT NULL
        GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 3`,
    sql`SELECT eaten_on, SUM(protein)::float AS protein, SUM(calories)::float AS calories
        FROM foods WHERE user_id = ${uid} AND eaten_on >= ${from}::date AND eaten_on < ${to}::date GROUP BY eaten_on`,
    sql`SELECT COUNT(*) FILTER (WHERE went)::int AS went, COUNT(*) FILTER (WHERE went AND day = ${istToday()}::date)::int AS today
        FROM gym_days WHERE user_id = ${uid} AND day >= ${from}::date AND day < ${to}::date`,
    sql`SELECT kg::float AS kg FROM weights WHERE user_id = ${uid} AND day >= ${from}::date AND day < ${to}::date ORDER BY day`,
    sql`SELECT COUNT(*)::int AS added, COALESCE(SUM(price) FILTER (WHERE to_expense),0)::float AS spent FROM cars
        WHERE user_id = ${uid} AND NOT wanted AND (created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${from}::date
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date < ${to}::date`,
    sql`SELECT to_char(MIN(day), 'YYYY-MM-DD') AS day FROM gym_days WHERE user_id = ${uid}`,
  ]);

  const today = istToday();
  const cur = today.slice(0, 7);
  const lastDay = month < cur ? daysIn(month) : month === cur ? Number(today.slice(8, 10)) : 0;
  const [y, mo] = month.split('-').map(Number);
  // Days before the user joined (or first logged a gym day) are not counted as missed.
  const joined = istToday(new Date(user.created_at));
  const start = firstGym?.day && firstGym.day < joined ? firstGym.day : joined;
  let planned = 0;
  for (let d = 1; d <= lastDay; d++) {
    const day = `${month}-${String(d).padStart(2, '0')}`;
    if (day >= start && (day !== today || gym.today > 0) && user.gym_days.includes(new Date(Date.UTC(y, mo - 1, d)).getUTCDay())) planned++;
  }

  const goal = Number(user.goals.protein) || 0;
  return {
    month,
    money: { spent: money.spent, prevSpent: prev.spent, bills: money.bills, entries: money.n, top },
    food: {
      daysLogged: food.length,
      proteinDays: goal ? food.filter((f) => f.protein >= goal).length : 0,
      avgCalories: food.length ? Math.round(food.reduce((s, f) => s + f.calories, 0) / food.length) : 0,
      avgProtein: food.length ? Math.round(food.reduce((s, f) => s + f.protein, 0) / food.length) : 0,
    },
    gym: { went: gym.went, planned },
    weight: weights.length ? { start: weights[0].kg, end: weights[weights.length - 1].kg } : null,
    cars: { added: cars.added, spent: cars.spent },
  };
}
