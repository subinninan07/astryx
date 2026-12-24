import { useEffect, useState } from 'react';
import { addMonths, api, monthName, plural, rupee, todayIST } from '../api';
import { useApp } from '../App';
import { Bar, Icon, Nav } from '../ui';

type S = {
  month: string;
  money: { spent: number; prevSpent: number; bills: number; entries: number; top: { name: string; color: string; spent: number }[] };
  food: { daysLogged: number; proteinDays: number; avgCalories: number; avgProtein: number };
  gym: { went: number; planned: number };
  weight: { start: number; end: number } | null;
  cars: { added: number; spent: number };
};

export default function Summary() {
  const { me, go, toast } = useApp();
  const cur = todayIST().slice(0, 7);
  const [month, setMonth] = useState(Number(todayIST().slice(8)) <= 7 ? addMonths(cur, -1) : cur);
  const [s, setS] = useState<S | null>(null);
  useEffect(() => {
    setS(null);
    api<S>(`summary?month=${month}`).then(setS).catch((e) => toast(e.message));
  }, [month, toast]);
  const has = (x: string) => me.user.sections.includes(x);
  const g = me.user.goals;

  return (
    <div className="page">
      <div className="row"><button className="link" aria-label="Back" onClick={() => go('home')}><Icon name="back" /></button><h1>Summary</h1></div>
      <Nav label={monthName(month) + (month === cur ? ' (so far)' : '')} onPrev={() => setMonth(addMonths(month, -1))} onNext={() => setMonth(addMonths(month, 1))} canNext={month < cur} />
      {!s ? <div className="dim">Loading…</div> : (
        <>
          {has('expenses') && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="s13 dim">Money</span>
              <div className="row" style={{ alignItems: 'baseline' }}>
                <span className="num big">{rupee(s.money.spent)}</span>
                {s.money.prevSpent > 0 && (() => {
                  const ch = Math.round(((s.money.spent - s.money.prevSpent) / s.money.prevSpent) * 100);
                  return <span className="s13" style={{ color: ch <= 0 ? 'var(--teal)' : 'var(--orange)' }}>{Math.abs(ch)}% {ch <= 0 ? 'less' : 'more'} than {monthName(addMonths(month, -1), false)}</span>;
                })()}
              </div>
              {s.money.top.map((c) => (
                <div key={c.name} className="row small"><span style={{ width: 10, height: 10, borderRadius: 3, background: c.color }} /><span className="grow">{c.name}</span><b>{rupee(c.spent)}</b></div>
              ))}
              <span className="small dim">{s.money.entries} entries{s.money.bills ? ` · ${rupee(s.money.bills)} of monthly bills` : ''}{Number(me.user.total_budget) > 0 ? ` · budget ${rupee(me.user.total_budget)}` : ''}</span>
            </div>
          )}
          {has('food') && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="s13 dim">Food</span>
              {s.food.daysLogged ? (
                <>
                  <div className="between"><span>Protein goal hit</span><b>{s.food.proteinDays} of {plural(s.food.daysLogged, 'day')}</b></div>
                  <Bar pct={(s.food.proteinDays / s.food.daysLogged) * 100} color="var(--teal)" />
                  <span className="small dim">Average {s.food.avgProtein}g protein (goal {g.protein}g) · {s.food.avgCalories.toLocaleString('en-IN')} kcal (goal {g.calories?.toLocaleString('en-IN')}) on days you logged</span>
                </>
              ) : <span className="s13 dim">No food logged this month.</span>}
            </div>
          )}
          {has('gym') && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="s13 dim">Gym</span>
              <div className="between"><span>Days at the gym</span><b>{s.gym.went}{s.gym.planned ? ` of ${s.gym.planned} planned` : ''}</b></div>
              {s.gym.planned > 0 && <Bar pct={(s.gym.went / s.gym.planned) * 100} color="var(--orange)" />}
              {s.weight && (
                <span className="small dim">{s.weight.start === s.weight.end ? `Weight ${s.weight.end} kg`
                  : `Weight ${s.weight.start} → ${s.weight.end} kg (${s.weight.end > s.weight.start ? '+' : ''}${Math.round((s.weight.end - s.weight.start) * 10) / 10} kg)`}</span>
              )}
            </div>
          )}
          {has('hotwheels') && (
            <div className="card between">
              <span><span className="s13 dim" style={{ display: 'block' }}>Hot Wheels</span>{s.cars.added} car{s.cars.added === 1 ? '' : 's'} added</span>
              <b>{rupee(s.cars.spent)}</b>
            </div>
          )}
        </>
      )}
    </div>
  );
}
