import { addMonths, dayOf, monthName, plural, rupee, todayIST } from '../api';
import { useApp } from '../App';
import { Bar, Icon, Ring } from '../ui';
import Say from './Say';
import { GymAsk } from './Gym';
import { EntryButtons } from './History';

export const sum = (rows: any[], k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);

export default function Home() {
  const { me, data, go } = useApp();
  const u = me.user;
  const has = (s: string) => u.sections.includes(s);
  const spent = sum(data.expenses, 'amount');
  const budget = Number(u.total_budget ?? 0);
  const today = todayIST();
  const todayFood = data.foods.filter((f) => dayOf(f.eaten_on) === today);
  const protein = sum(todayFood, 'protein');
  const calories = sum(todayFood, 'calories');
  const missing = data.expenses.filter((e) => e.amount == null);
  const last = data.history[0];
  const lastIsToday = last && new Date(last.created_at).toDateString() === new Date().toDateString();
  const owned = data.cars.filter((c) => !c.wanted);
  const showSummary = Number(today.slice(8, 10)) <= 7;
  const aiWarn = u.is_admin && me.totalLimit && (me.totalToday ?? 0) >= me.totalLimit * 0.8;

  return (
    <div className="page">
      <div className="between">
        <div>
          <div className="s13 dim">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}</div>
          <h1>Hi {u.username}</h1>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="ghost icon-btn" aria-label="Monthly summary" onClick={() => go('summary')}><Icon name="chart" /></button>
          <button className="ghost icon-btn" aria-label="History" onClick={() => go('history')}><Icon name="clock" /></button>
          <button className="ghost icon-btn" aria-label="Settings" onClick={() => go('settings')}><Icon name="gear" /></button>
        </div>
      </div>

      {aiWarn && (
        <button className="card warn" style={{ textAlign: 'left', fontWeight: 400 }} onClick={() => go('admin')}>
          AI calls today (all users): {me.totalToday} of {me.totalLimit}. Voice stops for everyone at the limit. It resets at {me.resetsAt} IST.
        </button>
      )}

      {!data.history.length && (
        <div className="card s13" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>Try it</b>
          <span className="dim">Tap + and type, or set up the voice Shortcut in Settings. For example:</span>
          <span>"Spent ₹200 on lunch using HDFC"</span>
          <span>"Had 2 eggs and a protein shake"</span>
          <span>"I went to the gym"</span>
        </div>
      )}

      {lastIsToday && (
        <div className="card s13" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <span style={{ color: 'var(--teal)' }}><Icon name="mic" size={18} /></span>
            <div className="grow"><b>Last:</b> {last.summary}</div>
          </div>
          <EntryButtons h={last} />
        </div>
      )}

      {has('gym') && <GymAsk />}

      {showSummary && (
        <button className="card row" style={{ textAlign: 'left', color: 'var(--text)', fontWeight: 400 }} onClick={() => go('summary')}>
          <span style={{ color: 'var(--accent2)' }}><Icon name="chart" /></span>
          <span className="grow">Your {monthName(addMonths(today.slice(0, 7), -1))} summary is ready</span>
          <span className="dim">›</span>
        </button>
      )}

      {has('expenses') && (
        <button className="card" style={{ textAlign: 'left', color: 'var(--text)', fontWeight: 400 }} onClick={() => go('money')}>
          <div className="between s13 dim"><span>Spent in {monthName(data.month)}</span>{budget > 0 && <span>Budget {rupee(budget)}</span>}</div>
          <div className="num big" style={{ margin: '4px 0 10px' }}>{rupee(spent)}</div>
          {budget > 0 && (
            <>
              <Bar pct={(spent / budget) * 100} color={spent > budget ? 'var(--bad)' : spent > budget * 0.8 ? 'var(--orange)' : 'var(--accent)'} />
              <div className="between small" style={{ marginTop: 8 }}>
                <span className="dim">{Math.round((spent / budget) * 100)}% used</span>
                <span style={{ color: spent > budget ? 'var(--bad)' : 'var(--teal)' }}>{spent > budget ? `${rupee(spent - budget)} over` : `${rupee(budget - spent)} left`}</span>
              </div>
            </>
          )}
        </button>
      )}

      {has('food') && (
        <div className="grid2">
          <button className="card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, color: 'var(--text)' }} onClick={() => go('food')}>
            <Ring pct={(protein / (u.goals.protein || 1)) * 100}><div><div className="num" style={{ fontSize: 22 }}>{Math.round(protein)}g</div><div className="small dim">of {u.goals.protein}g</div></div></Ring>
            <span className="s13">Protein today</span>
          </button>
          <button className="card" style={{ textAlign: 'left', color: 'var(--text)', fontWeight: 400, display: 'flex', flexDirection: 'column', gap: 6 }} onClick={() => go('food')}>
            <span className="s13 dim">Calories</span>
            <span className="num" style={{ fontSize: 26 }}>{Math.round(calories).toLocaleString('en-IN')}</span>
            <span className="small dim">of {u.goals.calories?.toLocaleString('en-IN')} kcal</span>
            <span className="small dim" style={{ marginTop: 'auto' }}>Carbs {Math.round(sum(todayFood, 'carbs'))}g · Fat {Math.round(sum(todayFood, 'fat'))}g</span>
          </button>
        </div>
      )}

      {has('hotwheels') && (
        <button className="card row" style={{ color: 'var(--text)', textAlign: 'left', fontWeight: 400 }} onClick={() => go('cars')}>
          <span style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--warnbg)', display: 'grid', placeItems: 'center', color: 'var(--orange)' }}><Icon name="car" size={26} /></span>
          <span className="grow"><span className="num" style={{ fontSize: 22, display: 'block' }}>{plural(owned.length, 'car')}</span>
            <span className="small dim">{owned.filter((c) => c.got_how === 'gift').length} gifts · {data.cars.length - owned.length} on wishlist</span></span>
          <span className="s13" style={{ color: 'var(--accent2)', fontWeight: 600 }}>Check a car</span>
        </button>
      )}

      {has('expenses') && missing.length > 0 && (
        <button className="card warn" style={{ textAlign: 'left', fontWeight: 400 }} onClick={() => go('money')}>
          {missing.length} expense{missing.length > 1 ? 's' : ''} need an amount: {missing.slice(0, 3).map((m) => m.item).join(', ')}
        </button>
      )}
      <Say />
    </div>
  );
}
