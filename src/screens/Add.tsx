import { useState } from 'react';
import { api, guessMeal, niceDay, todayIST } from '../api';
import { useApp } from '../App';
import { Fab, Icon, Sheet } from '../ui';
import { EditExpense } from './Money';
import { EditFood } from './Food';
import { EditCar } from './Cars';
import { EditBill } from './Bills';

type Kind = 'expense' | 'bill' | 'food' | 'car' | 'wish' | 'gym' | 'weight';
const KINDS: { id: Kind; label: string; section: string; icon: string }[] = [
  { id: 'expense', label: 'Expense', section: 'expenses', icon: 'money' },
  { id: 'bill', label: 'Bill', section: 'bills', icon: 'bell' },
  { id: 'food', label: 'Food', section: 'food', icon: 'food' },
  { id: 'car', label: 'Diecast', section: 'diecast', icon: 'car' },
  { id: 'wish', label: 'Diecast wishlist', section: 'diecast', icon: 'star' },
  { id: 'gym', label: 'Gym day', section: 'gym', icon: 'gym' },
  { id: 'weight', label: 'Weight', section: 'gym', icon: 'chart' },
];

// The + button on Home and Gym. Everything in the app is entered by hand; voice goes through the iPhone Shortcut.
export default function AddButton({ only }: { only?: Kind[] }) {
  const { me, reload } = useApp();
  const hasExp = me.user.sections.includes('expenses');
  const [kind, setKind] = useState<Kind | 'pick' | null>(null);
  const kinds = KINDS.filter((k) => me.user.sections.includes(k.section) && (!only || only.includes(k.id)));
  const close = () => setKind(null);
  if (!kinds.length) return null;
  return (
    <>
      <Fab onClick={() => setKind(kinds.length === 1 ? kinds[0].id : 'pick')} />
      {kind === 'pick' && (
        <Sheet onClose={close}>
          <h2>Add</h2>
          <div className="grid2">
            {kinds.map((k) => <button key={k.id} className="ghost pick" onClick={() => setKind(k.id)}><Icon name={k.icon} />{k.label}</button>)}
          </div>
        </Sheet>
      )}
      {kind === 'expense' && <EditExpense row={{ spent_on: todayIST() }} onClose={close} />}
      {kind === 'food' && <EditFood row={{ meal: guessMeal(), qty: 1 }} day={todayIST()} onClose={close} onSaved={reload} />}
      {kind === 'bill' && <EditBill row={{ day: Number(todayIST().slice(8)), active: true, remind: true, add_expense: hasExp }} onClose={close} />}
      {kind === 'car' && <EditCar row={{ brand: 'Hot Wheels', got_how: 'bought' }} onClose={close} />}
      {kind === 'wish' && <EditCar row={{ brand: 'Hot Wheels', got_how: 'bought', wanted: true }} onClose={close} />}
      {kind === 'gym' && <GymDay onClose={close} />}
      {kind === 'weight' && <WeightSheet onClose={close} />}
    </>
  );
}

function GymDay({ onClose }: { onClose: () => void }) {
  const { data, reload, toast } = useApp();
  const today = todayIST();
  const [day, setDay] = useState(today);
  const now = data.gym.find((g) => g.day === day);
  async function save(went: boolean) {
    try {
      await api(`gym/${day}`, 'PUT', { went });
      onClose(); await reload();
      toast(`${niceDay(day)}: ${went ? 'went to the gym' : 'skipped'}`);
    } catch (e: any) { toast(e.message); }
  }
  return (
    <Sheet onClose={onClose}>
      <h2>Gym day</h2>
      <label>Date<input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
      {now && <div className="s13 dim">Marked as {now.went ? 'went' : 'skipped'}. Saving changes it.</div>}
      <div className="row">
        <button className="grow" style={{ background: 'var(--orange)' }} onClick={() => save(true)}>Went</button>
        <button className="grow ghost" onClick={() => save(false)}>Skipped</button>
      </div>
    </Sheet>
  );
}

export function WeightSheet({ onClose }: { onClose: () => void }) {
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
