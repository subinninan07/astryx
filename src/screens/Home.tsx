import { useEffect, useState } from 'react';
import { addMonths, dayOf, monthName, nowIST, rupee, sum, todayIST } from '../api';
import { useApp } from '../App';
import { Bar, Icon, Ring } from '../ui';
import AddButton from './Add';
import { GymAsk } from './Gym';
import { AskCard, EntryButtons } from './History';
import { daysUntil, dueText, nextOf, paidNow } from './Bills';
import { everyOf } from '../bills';

// The last voice entry closed on Home; a newer entry shows again.
const CLOSED_LAST = 'astryx_closed_last';

// The last entry's card shows on the first two opens of the app after it was made; after that, Undo is in History.
// An open is a launch or a return after a minute or more away, so the reload after an app update is not one.
const OPENS = 'astryx_opens', LAST_SEEN = 'astryx_last_seen', ACTIVE_AT = 'astryx_active_at', SHOW_OPENS = 2;
const openNow = () => Number(localStorage.getItem(OPENS) ?? 0);
const markActive = () => localStorage.setItem(ACTIVE_AT, String(Date.now()));
const maybeOpen = () => {
  if (Date.now() - Number(localStorage.getItem(ACTIVE_AT) ?? 0) >= 60_000) {
    localStorage.setItem(OPENS, String(openNow() + 1));
    window.dispatchEvent(new Event('astryx-open'));
  }
  markActive();
};
maybeOpen();
document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? markActive() : maybeOpen()));
window.addEventListener('pagehide', markActive);
window.addEventListener('pointerdown', markActive);
function firstOpen(id: number, open: number) {
  try { const s = JSON.parse(localStorage.getItem(LAST_SEEN) ?? 'null'); if (s?.id === id) return Number(s.first); } catch { /* written again below */ }
  localStorage.setItem(LAST_SEEN, JSON.stringify({ id, first: open }));
  return open;
}

// India time: morning until noon, afternoon until 5 PM, then evening.
function greeting() {
  const h = Number(nowIST().slice(0, 2));
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
}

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
  const [open, setOpen] = useState(openNow);
  useEffect(() => { const f = () => setOpen(openNow()); window.addEventListener('astryx-open', f); return () => window.removeEventListener('astryx-open', f); }, []);
  const lastRecent = last && open - firstOpen(last.id, open) < SHOW_OPENS;
  const [closedLast, setClosedLast] = useState(() => localStorage.getItem(CLOSED_LAST));
  const closeLast = () => { localStorage.setItem(CLOSED_LAST, String(last.id)); setClosedLast(String(last.id)); };
  const owned = data.cars.filter((c) => !c.wanted);
  const dueSoon = data.recurring.filter((b) => b.active && everyOf(b) !== 'day' && !paidNow(b, today)).map((b) => ({ ...b, next: nextOf(b, today) }))
    .filter((b) => daysUntil(b.next, today) <= 2).sort((a, b) => a.next.localeCompare(b.next));
  const showSummary = Number(today.slice(8, 10)) <= 7;
  const asking = data.history.filter((h) => h.status !== 'undone' && (h.pending ?? []).length);
  const aiWarn = u.is_admin && me.totalLimit && (me.totalToday ?? 0) >= me.totalLimit * 0.8;

  return (
    <div className="page">
      <div className="between">
        <div>
          <div className="s13 dim">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}</div>
          <h1>{greeting()}, {u.username.charAt(0).toUpperCase() + u.username.slice(1)}</h1>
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

      {asking.slice(0, 2).map((h) => (
        <div key={h.id} className="card s13" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="between"><b>Needs your answer</b><span className="small dim">"{h.text}"</span></div>
          {h.pending.map((q: any) => <AskCard key={q.n} h={h} q={q} />)}
        </div>
      ))}
      {asking.length > 2 && <button className="link" onClick={() => go('history')}>{asking.length - 2} more to answer in History</button>}

      {!data.history.length && (
        <div className="card s13" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>Try it</b>
          <span className="dim">Tap + to add by hand. To add by voice, set up the Shortcut in Settings, double tap the back of your phone and say, for example:</span>
          <span>"Spent ₹200 on lunch using HDFC"</span>
          <span>"Had 2 eggs and a protein shake"</span>
          <span>"I went to the gym"</span>
        </div>
      )}

      {lastRecent && closedLast !== String(last.id) && (
        <div className="card s13" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <span style={{ color: 'var(--teal)' }}><Icon name="mic" size={18} /></span>
            <div className="grow"><b>Last:</b> {last.summary}</div>
            <button className="close-x" aria-label="Close" onClick={closeLast}><Icon name="x" size={16} /></button>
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

      {has('bills') && dueSoon.length > 0 && (
        <button className="card" style={{ textAlign: 'left', color: 'var(--text)', fontWeight: 400, display: 'flex', flexDirection: 'column', gap: 6 }} onClick={() => go('bills')}>
          <span className="s13 dim" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="bell" size={14} />Bills due soon</span>
          {dueSoon.slice(0, 3).map((b) => (
            <span key={b.id} className="between s13"><span><b>{b.item}</b> <span style={{ color: daysUntil(b.next, today) === 0 ? 'var(--orange)' : 'var(--dim)' }}>{dueText(b.next)}</span></span>{b.amount != null && <b>{rupee(b.amount)}</b>}</span>
          ))}
        </button>
      )}

      {has('diecast') && (
        <button className="card row" style={{ color: 'var(--text)', textAlign: 'left', fontWeight: 400 }} onClick={() => go('cars')}>
          <span style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--warnbg)', display: 'grid', placeItems: 'center', color: 'var(--orange)' }}><Icon name="car" size={26} /></span>
          <span className="grow"><span className="num" style={{ fontSize: 22, display: 'block' }}>{owned.length} diecast</span>
            <span className="small dim">{owned.filter((c) => c.got_how === 'gift').length} gifts · {data.cars.length - owned.length} on wishlist</span></span>
          <span className="s13" style={{ color: 'var(--accent2)', fontWeight: 600 }}>Check a model</span>
        </button>
      )}

      {has('expenses') && missing.length > 0 && (
        <button className="card warn" style={{ textAlign: 'left', fontWeight: 400 }} onClick={() => go('money')}>
          {missing.length} expense{missing.length > 1 ? 's' : ''} need an amount: {missing.slice(0, 3).map((m) => m.item).join(', ')}
        </button>
      )}
      <AddButton />
    </div>
  );
}
