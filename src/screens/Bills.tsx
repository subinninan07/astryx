import { useState } from 'react';
import { addMonths, api, niceDay, plural, rupee, sum, todayIST } from '../api';
import { useApp } from '../App';
import { Fab, Icon, Sheet } from '../ui';
import { AccountSelect, CategorySelect, daysIn, ord } from './Money';

const QUICK = ['Netflix', 'Hotstar', 'Prime Video', 'Spotify', 'YouTube Premium', 'Rent', 'EMI', 'Electricity', 'Mobile recharge', 'Internet'];

// A bill on the 29th to 31st falls on the last day of a shorter month.
export function nextDue(day: number, today = todayIST()) {
  const cur = today.slice(0, 7);
  const here = Math.min(day, daysIn(cur));
  if (Number(today.slice(8)) <= here) return `${cur}-${String(here).padStart(2, '0')}`;
  const next = addMonths(cur, 1);
  return `${next}-${String(Math.min(day, daysIn(next))).padStart(2, '0')}`;
}
export const daysUntil = (day: string, today = todayIST()) => Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
export const dueText = (day: string) => {
  const n = daysUntil(day);
  return n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due in ${n} days · ${niceDay(day)}`;
};

export default function Bills() {
  const { data, me, go } = useApp();
  const [edit, setEdit] = useState<any | null>(null);
  const hasExp = me.user.sections.includes('expenses');
  const rows = data.recurring
    .map((b) => ({ ...b, next: nextDue(Number(b.day)) }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.next.localeCompare(b.next));
  const active = rows.filter((b) => b.active);
  const fresh = { day: Number(todayIST().slice(8)), active: true, remind: true, add_expense: hasExp };
  return (
    <div className="page">
      <div className="between"><h1>Bills</h1><span className="s13 dim">{plural(active.length, 'bill')}</span></div>
      <div className="s13 dim">Subscriptions, rent, EMIs. Pick the day each one is due. That morning, every month, you get a notification.</div>
      {!me.hasPush && active.some((b) => b.remind) && (
        <div className="card warn s13" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          Reminders are off on this phone, so no notification comes yet.
          <button className="ghost" onClick={() => go('settings')}>Turn on reminders in Settings</button>
        </div>
      )}
      {active.length > 0 && <div className="card between"><span className="s13 dim">Every month</span><b className="num" style={{ fontSize: 22 }}>{rupee(sum(active, 'amount'))}</b></div>}
      <div className="card list" style={{ padding: '2px 14px' }}>
        {rows.map((b) => {
          const soon = b.active && daysUntil(b.next) <= 1;
          return (
            <button key={b.id} className="it" style={{ opacity: b.active ? 1 : 0.5 }} onClick={() => setEdit(b)}>
              <span className="billday" style={soon ? { background: 'var(--warnbg)', color: 'var(--orange)' } : undefined}><b>{Number(b.day)}</b><span>{ord(Number(b.day)).slice(-2)}</span></span>
              <div className="grow"><div style={{ fontWeight: 600 }}>{b.item}</div>
                <div className="small dim" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ color: soon ? 'var(--orange)' : undefined }}>{b.active ? dueText(b.next) : 'Paused'}</span>
                  {b.active && b.remind && <Icon name="bell" size={12} />}
                  {b.active && hasExp && b.add_expense && <span>· in expenses</span>}
                </div></div>
              {b.amount != null && <b>{rupee(b.amount)}</b>}
            </button>
          );
        })}
        {!rows.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>No bills yet. Tap + to add Netflix, rent or any monthly payment.</div>}
      </div>
      {edit && <EditBill row={edit} onClose={() => setEdit(null)} />}
      <Fab onClick={() => setEdit(fresh)} />
    </div>
  );
}

export function EditBill({ row, onClose }: { row: any; onClose: () => void }) {
  const { data, me, reload, toast } = useApp();
  const hasExp = me.user.sections.includes('expenses');
  const billsId = data.categories.find((c) => c.name === 'Bills')?.id ?? '';
  const [f, setF] = useState({
    item: row.item ?? '', amount: row.amount ?? '', day: Number(row.day ?? 1), active: row.active !== false, remind: row.remind !== false,
    add_expense: hasExp && row.add_expense !== false, category_id: row.category_id ?? billsId, account_id: row.account_id ?? '',
  });
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  const needsAmount = f.add_expense && !(Number(f.amount) > 0);
  async function save() {
    const body = { ...f, amount: f.amount === '' ? null : Number(f.amount), category_id: f.category_id || null, account_id: f.account_id || null };
    try {
      await api(row.id ? `recurring/${row.id}` : 'recurring', row.id ? 'PATCH' : 'POST', body);
      onClose(); await reload();
    } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`recurring/${row.id}`, 'DELETE'); onClose(); await reload(); }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? 'Edit bill' : 'New bill'}</h2>
      {!row.id && <div className="chips">{QUICK.map((q) => <button key={q} className={'chip' + (f.item === q ? ' on' : '')} onClick={() => set('item', q)}>{q}</button>)}</div>}
      <label>Name<input value={f.item} placeholder="e.g. Netflix" onChange={(e) => set('item', e.target.value)} /></label>
      <div className="grid2">
        <label>Amount (₹){f.add_expense ? '' : ' (optional)'}<input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <label>Due every month on<select value={f.day} onChange={(e) => set('day', Number(e.target.value))}>
          {[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
      </div>
      <label className="check"><input type="checkbox" checked={f.remind} onChange={(e) => set('remind', e.target.checked)} /><span>Remind me that morning</span></label>
      {hasExp && <label className="check"><input type="checkbox" checked={f.add_expense} onChange={(e) => set('add_expense', e.target.checked)} /><span>Add it to my expenses that day</span></label>}
      {f.add_expense && (
        <>
          <CategorySelect value={f.category_id} onChange={(v) => set('category_id', v)} />
          <AccountSelect value={f.account_id} onChange={(v) => set('account_id', v)} />
        </>
      )}
      {row.id && (
        <div className="chips">
          <button className={'chip' + (f.active ? ' on' : '')} onClick={() => set('active', true)}>On</button>
          <button className={'chip' + (!f.active ? ' on' : '')} onClick={() => set('active', false)}>Paused</button>
        </div>
      )}
      <div className="small dim">
        {f.active ? `Next: ${niceDay(nextDue(f.day))}.` : 'Paused: no reminder and nothing added.'}
        {f.day > 28 ? ' In shorter months it is the last day.' : ''}
        {f.add_expense ? ' Added to expenses by itself, so you don\'t need to add it again.' : ''}
      </div>
      <button onClick={save} disabled={!f.item.trim() || needsAmount}>{needsAmount && f.item.trim() ? 'Add the amount to save' : 'Save'}</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete bill (expenses already added stay)</button>}
    </Sheet>
  );
}
