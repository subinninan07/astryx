import { useState } from 'react';
import { addDays, addMonths, api, clockIST, dow, monthName, niceDay, nowIST, todayIST } from '../api';
import { useApp } from '../App';
import { Nav, Sheet } from '../ui';
import Say from './Say';

const pad = (n: number) => String(n).padStart(2, '0');

// Shown on Home and Gym while at the gym, or after the gym time on a gym day, until answered.
export function GymAsk() {
  const { me, data, reload } = useApp();
  const today = todayIST();
  const answered = data.gym.some((g) => g.day === today);
  const answer = async (went: boolean) => { await api(`gym/${today}`, 'PUT', { went }); await reload(); };
  if (!answered && me.gymArrivedAt) {
    return (
      <div className="card" style={{ borderColor: 'var(--orange)', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <b style={{ color: 'var(--orange)' }}>At the gym since {clockIST(me.gymArrivedAt)}</b>
        <div className="s13 dim">It is marked by itself when you leave, if you stayed 20 min or more.</div>
        <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => answer(true)}>Mark it now</button>
      </div>
    );
  }
  if (answered || !me.user.gym_days.includes(dow(today)) || nowIST() < me.user.gym_time) return null;
  return (
    <div className="card warn" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <span className="small">Today · gym time was {me.user.gym_time}</span>
      <h2 style={{ color: 'var(--text)' }}>Did you go to the gym today?</h2>
      <div className="row">
        <button className="grow" style={{ background: 'var(--orange)' }} onClick={() => answer(true)}>Yes, I went</button>
        <button className="grow ghost" style={{ color: 'var(--warn)', borderColor: 'var(--warnline)' }} onClick={() => answer(false)}>No, skipped</button>
      </div>
    </div>
  );
}

export default function Gym() {
  const { me, data, reload } = useApp();
  const today = todayIST();
  const cur = today.slice(0, 7);
  const [month, setMonth] = useState(cur);
  const plan = me.user.gym_days;
  const went = new Set(data.gym.filter((g) => g.went).map((g) => g.day));
  const skipped = new Set(data.gym.filter((g) => !g.went).map((g) => g.day));
  const [y, mo] = month.split('-').map(Number);
  const daysIn = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (dow(`${month}-01`) + 6) % 7;
  const key = (d: number) => `${month}-${pad(d)}`;
  // Days before the user joined (or first logged a gym day) are not missed days.
  const joined = todayIST(new Date(me.user.created_at));
  const start = data.gym[0]?.day && data.gym[0].day < joined ? data.gym[0].day : joined;

  // Planned gym days in a row that were not missed; rest days and today (not over yet) don't break it.
  let streak = 0;
  for (let i = 0; i < 400; i++) {
    const d = addDays(today, -i);
    if (d < start) break;
    if (went.has(d)) streak++;
    else if (i === 0 || !plan.includes(dow(d))) continue;
    else break;
  }
  const monthDays = [...went].filter((d) => d.startsWith(month)).length;
  const lastDay = month < cur ? daysIn : month === cur ? Number(today.slice(8)) : 0;
  let planned = 0, kept = 0;
  for (let d = 1; d <= lastDay; d++) {
    const k = key(d);
    if (k < start || !plan.includes(dow(k)) || (k === today && !went.has(k))) continue;
    planned++;
    if (went.has(k)) kept++;
  }

  async function toggle(day: string) {
    if (day > today) return;
    await api(`gym/${day}`, 'PUT', { went: !went.has(day) });
    await reload();
  }

  return (
    <div className="page">
      <h1>Gym</h1>
      <GymAsk />
      <div className="grid4" style={{ gridTemplateColumns: 'repeat(3,minmax(0,1fr))', textAlign: 'center' }}>
        <div className="card"><div className="num" style={{ fontSize: 22, color: 'var(--orange)' }}>{streak}</div><div className="small dim">day streak</div></div>
        <div className="card"><div className="num" style={{ fontSize: 22 }}>{monthDays}</div><div className="small dim">days in {monthName(month, false)}</div></div>
        <div className="card"><div className="num" style={{ fontSize: 22 }}>{planned ? Math.round((kept / planned) * 100) : 0}%</div><div className="small dim">of plan</div></div>
      </div>
      <Nav label={monthName(month)} onPrev={() => setMonth(addMonths(month, -1))} onNext={() => setMonth(addMonths(month, 1))} canNext={month < cur} />
      <div className="card">
        <div className="between" style={{ marginBottom: 10 }}><span className="small dim">Orange = went · grey = skipped</span><span className="small dim">tap a day to change it</span></div>
        <div className="cal">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="dim">{d}</span>)}
          {[...Array(lead)].map((_, i) => <span key={'b' + i} />)}
          {[...Array(daysIn)].map((_, i) => {
            const d = key(i + 1);
            const bg = went.has(d) ? 'var(--orange)' : skipped.has(d) ? '#3A3F5C' : 'none';
            const color = went.has(d) ? '#0A0C18' : d > today ? '#6B7090' : 'var(--text)';
            return <button key={d} disabled={d > today} onClick={() => toggle(d)} style={{ background: bg, color, padding: '7px 0', minHeight: 0, borderRadius: 8, font: '500 12px Inter', border: d === today ? '2px solid var(--orange)' : 0, outline: plan.includes(dow(d)) && !went.has(d) && !skipped.has(d) && d < today && d >= start ? '1px dashed #3A3F5C' : 'none' }}>{i + 1}</button>;
          })}
        </div>
      </div>
      <WeightCard />
      <div className="card s13">Tip: say <i>"I went to the gym"</i> after your workout, or <i>"my weight is 72 kg"</i>.</div>
      <Say />
    </div>
  );
}

function WeightCard() {
  const { me, data } = useApp();
  const [open, setOpen] = useState(false);
  const today = todayIST();
  const w = data.weights;
  const last = w[w.length - 1];
  const base = w.find((x) => x.day >= addDays(today, -30));
  const change = last && base && base !== last ? Math.round((last.kg - base.kg) * 10) / 10 : null;
  const goal = Number(me.user.goals.weight) || null;
  const pts = w.filter((x) => x.day >= addDays(today, -90));
  const W = 300, H = 60;
  let line = '';
  if (pts.length > 1) {
    const t0 = Date.parse(pts[0].day), span = Date.parse(pts[pts.length - 1].day) - t0 || 1;
    const vals = pts.map((p) => p.kg).concat(goal ? [goal] : []);
    const lo = Math.min(...vals) - 0.5, hi = Math.max(...vals) + 0.5;
    line = pts.map((p) => `${((Date.parse(p.day) - t0) / span) * W},${H - ((p.kg - lo) / (hi - lo)) * H}`).join(' ');
  }
  return (
    <>
      <button className="card" style={{ textAlign: 'left', color: 'var(--text)', fontWeight: 400, display: 'flex', flexDirection: 'column', gap: 8 }} onClick={() => setOpen(true)}>
        <div className="between"><b>Weight</b><span className="s13" style={{ color: 'var(--accent2)', fontWeight: 600 }}>{last ? 'Update' : '+ Add'}</span></div>
        {last ? (
          <>
            <div className="row" style={{ alignItems: 'baseline' }}>
              <span className="num" style={{ fontSize: 26 }}>{last.kg} kg</span>
              {change != null && <span className="s13" style={{ color: change <= 0 ? 'var(--teal)' : 'var(--orange)' }}>{change > 0 ? '+' : ''}{change} kg in 30 days</span>}
            </div>
            <span className="small dim">{niceDay(last.day)}{goal ? ` · goal ${goal} kg (${Math.abs(Math.round((last.kg - goal) * 10) / 10)} kg to go)` : ''}</span>
            {line && <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-hidden="true"><polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>}
          </>
        ) : <span className="s13 dim">Track your body weight. Last 90 days show as a line.</span>}
      </button>
      {open && <WeightSheet onClose={() => setOpen(false)} />}
    </>
  );
}

function WeightSheet({ onClose }: { onClose: () => void }) {
  const { data, reload, toast } = useApp();
  const today = todayIST();
  const [day, setDay] = useState(today);
  const [kg, setKg] = useState(String(data.weights[data.weights.length - 1]?.kg ?? ''));
  async function save() {
    try { await api(`weight/${day}`, 'PUT', { kg: Number(kg) }); await reload(); onClose(); } catch (e: any) { toast(e.message); }
  }
  async function del(d: string) { await api(`weight/${d}`, 'DELETE'); await reload(); }
  return (
    <Sheet onClose={onClose}>
      <h2>Weight</h2>
      <div className="grid2">
        <label>Weight (kg)<input inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <label>Date<input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
      </div>
      <button onClick={save} disabled={!(Number(kg) >= 20 && Number(kg) <= 300)}>Save</button>
      {data.weights.length > 0 && (
        <div className="card list" style={{ padding: '2px 14px', background: 'var(--card2)' }}>
          {[...data.weights].reverse().slice(0, 8).map((w) => (
            <div key={w.day} className="it"><span className="grow s13">{niceDay(w.day)}</span><b className="s13">{w.kg} kg</b>
              <button className="link" aria-label={`Delete ${w.day}`} style={{ color: 'var(--bad)' }} onClick={() => del(w.day)}>✕</button></div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
