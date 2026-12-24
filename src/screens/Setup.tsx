import { useState } from 'react';
import { api, type Data, type Me } from '../api';

const SECTIONS = [
  { id: 'expenses', name: 'Expenses', desc: 'Spends, budget, accounts' },
  { id: 'food', name: 'Food', desc: 'Protein, calories, nutrients' },
  { id: 'gym', name: 'Gym', desc: 'Gym days, goals, streak' },
  { id: 'hotwheels', name: 'Hot Wheels', desc: 'Collection, duplicates' },
];
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function Setup({ me, data, onDone }: { me: Me; data: Data; onDone: () => Promise<void> }) {
  const [step, setStep] = useState(1);
  const [sections, setSections] = useState<string[]>(me.user.sections);
  const [accounts, setAccounts] = useState<{ kind: 'bank' | 'card'; name: string }[]>(
    data.accounts.filter((a) => a.kind !== 'cash').map((a) => ({ kind: a.kind, name: a.name })),
  );
  const [newBank, setNewBank] = useState('');
  const [newCard, setNewCard] = useState('');
  const [budget, setBudget] = useState(me.user.total_budget ?? '');
  const [goals, setGoals] = useState(me.user.goals);
  const [gymDays, setGymDays] = useState<number[]>(me.user.gym_days);
  const [gymTime, setGymTime] = useState(me.user.gym_time);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const wantsAccounts = sections.includes('expenses');
  const wantsGoals = sections.includes('food') || sections.includes('gym');
  const steps = [1, ...(wantsAccounts ? [2] : []), ...(wantsGoals ? [3] : [])];
  const idx = steps.indexOf(step);
  const next = () => (idx < steps.length - 1 ? setStep(steps[idx + 1]) : finish());

  const toggle = (id: string) => setSections((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const add = (kind: 'bank' | 'card', name: string) => name.trim() && setAccounts((a) => [...a, { kind, name: name.trim() }]);

  async function finish() {
    setBusy(true); setErr('');
    try {
      const existing = data.accounts.filter((a) => a.kind !== 'cash');
      for (const a of existing) if (!accounts.some((x) => x.kind === a.kind && x.name === a.name)) await api(`accounts/${a.id}`, 'DELETE');
      for (const a of accounts) if (!existing.some((x) => x.kind === a.kind && x.name === a.name)) await api('accounts', 'POST', a);
      await api('me', 'PATCH', { sections, goals, gym_days: gymDays, gym_time: gymTime, total_budget: budget === '' ? null : Number(budget), setup_done: true });
      await onDone();
    } catch (e: any) { setErr(e.message); setBusy(false); }
  }

  return (
    <div className="page" style={{ paddingBottom: 40, minHeight: '100dvh' }}>
      <div className="row">{steps.map((s) => <span key={s} className="grow" style={{ height: 4, borderRadius: 2, background: steps.indexOf(s) <= idx ? 'var(--accent)' : 'var(--line)' }} />)}</div>
      <div className="small dim">Step {idx + 1} of {steps.length}</div>

      {step === 1 && (
        <>
          <h1>What do you want to track?</h1>
          <div className="dim s13">Pick one or more. You only see what you pick.</div>
          <div className="grid2">
            {SECTIONS.map((s) => {
              const on = sections.includes(s.id);
              return (
                <button key={s.id} onClick={() => toggle(s.id)} className="card" style={{ textAlign: 'left', color: 'var(--text)', border: on ? '2px solid var(--accent)' : '1px solid var(--line)', background: on ? '#1C1A3A' : 'var(--card)' }}>
                  <div style={{ fontWeight: 700 }}>{on ? '✓ ' : ''}{s.name}</div>
                  <div className="small dim" style={{ fontWeight: 400, marginTop: 4 }}>{s.desc}</div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <h1>Your accounts</h1>
          <div className="dim s13">Just the names. Astryx uses them to know how you paid. No numbers, no bank login.</div>
          {(['bank', 'card'] as const).map((kind) => (
            <div className="card" key={kind} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <b>{kind === 'bank' ? 'Bank accounts' : 'Credit cards'}</b>
              {accounts.filter((a) => a.kind === kind).map((a) => (
                <div key={a.name} className="between" style={{ background: 'var(--card2)', borderRadius: 12, padding: '4px 4px 4px 12px' }}>
                  {a.name}<button className="link" aria-label={`Remove ${a.name}`} onClick={() => setAccounts((x) => x.filter((y) => y !== a))}>✕</button>
                </div>
              ))}
              <form className="row" onSubmit={(e) => { e.preventDefault(); add(kind, kind === 'bank' ? newBank : newCard); kind === 'bank' ? setNewBank('') : setNewCard(''); }}>
                <input placeholder={kind === 'bank' ? 'e.g. HDFC Bank' : 'e.g. Amazon Pay ICICI'} value={kind === 'bank' ? newBank : newCard} onChange={(e) => (kind === 'bank' ? setNewBank : setNewCard)(e.target.value)} />
                <button className="ghost">Add</button>
              </form>
            </div>
          ))}
          <label>Total monthly budget (optional)<input inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 25000" /></label>
          <div className="small dim">Cash is added for you. You can change all this later in Settings.</div>
        </>
      )}

      {step === 3 && (
        <>
          <h1>Daily goals{sections.includes('gym') ? ' & gym' : ''}</h1>
          <div className="grid2">
            {(['protein', 'calories', 'carbs', 'fat'] as const).map((k) => (
              <label key={k}>{k[0].toUpperCase() + k.slice(1)} ({k === 'calories' ? 'kcal' : 'g'})
                <input inputMode="numeric" value={goals[k] ?? ''} onChange={(e) => setGoals({ ...goals, [k]: Number(e.target.value.replace(/\D/g, '')) })} />
              </label>
            ))}
          </div>
          {sections.includes('gym') && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <b>Your gym days</b>
              <div className="grid4" style={{ gridTemplateColumns: 'repeat(7,minmax(0,1fr))' }}>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <button key={d} className={'chip' + (gymDays.includes(d) ? ' on' : '')} style={{ padding: '10px 0' }}
                    onClick={() => setGymDays((g) => (g.includes(d) ? g.filter((x) => x !== d) : [...g, d]))}>{DAYS[d]}</button>
                ))}
              </div>
              <label>Usual gym time<input type="time" value={gymTime} onChange={(e) => setGymTime(e.target.value)} /></label>
              <div className="small dim">After this time on gym days, Astryx asks: "Did you go to the gym today?" With reminders on (Settings), you also get a notification 1 hour later if you haven't answered.</div>
              <label>Goal weight in kg (optional)
                <input inputMode="numeric" value={goals.weight ?? ''} onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 3); const { weight, ...rest } = goals; setGoals(v ? { ...rest, weight: Number(v) } : rest); }} />
              </label>
            </div>
          )}
        </>
      )}

      {err && <div className="err">{err}</div>}
      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <button onClick={next} disabled={busy || !sections.length}>{idx === steps.length - 1 ? 'Finish setup' : 'Continue'}</button>
        {idx > 0 && <button className="link" onClick={() => setStep(steps[idx - 1])}>Back</button>}
      </div>
    </div>
  );
}
