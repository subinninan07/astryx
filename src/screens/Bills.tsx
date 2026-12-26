import { useEffect, useState } from 'react';
import { api, niceDay, plural, rupee, todayIST } from '../api';
import { useApp } from '../App';
import { Fab, Icon, Sheet } from '../ui';
import { AccountSelect, CategorySelect, ord } from './Money';
import { BILL_CATEGORIES, OFTEN, WEEKDAYS, addDays, cardBill, dueAfterBill, everyOf, isMonth, monthsOf, nextDue, oftenKey, oftenText, payingFor, perMonth } from '../bills';

// Quick names for the categories bills usually go in.
const QUICK: Record<string, string[]> = {
  Subscriptions: ['Netflix', 'Hotstar', 'Prime Video', 'Spotify', 'YouTube Premium'],
  Rent: ['House rent', 'Office rent'],
  'Loan & EMI': ['Home loan EMI', 'Car loan EMI', 'Bike loan EMI', 'Phone EMI'],
  Investments: ['SIP', 'Mutual fund SIP', 'RD', 'PPF'],
  'Mobile & Internet': ['Mobile recharge', 'Broadband', 'DTH'],
  Electricity: ['Electricity bill'],
  'Water Bill': ['Water bill'],
  Bills: ['Gas', 'Health insurance', 'Life insurance'],
  'Car & Bike Insurance': ['Car insurance', 'Bike insurance'],
  'Home Maintenance': ['Society maintenance'],
  Education: ['School fees', 'Course fees'],
  'Gym & Fitness': ['Gym fees'],
};

export const daysUntil = (day: string, today = todayIST()) => Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
export const dueText = (day: string) => {
  const n = daysUntil(day);
  return n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due in ${n} days · ${niceDay(day)}`;
};
// The next due date of a bill, or far away when it has none.
export const nextOf = (b: any, today = todayIST()) => nextDue(b, today) ?? '9999-12-31';
// Paid (or, for a card, no bill) for the due date a payment now would be for.
export const paidNow = (b: any, today = todayIST()) => !!b.paid_for && b.paid_for === payingFor(b, today);
const shortDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function usePaid() {
  const { reload, toast } = useApp();
  return async (b: any, none = false) => {
    await api('bill-paid', 'POST', { id: b.id, paid: true, none });
    await reload();
    toast(none ? `${b.item}: no bill this month` : `Marked paid: ${b.item}`, {
      label: 'Undo', run: async () => { await api('bill-paid', 'POST', { id: b.id, paid: false }); await reload(); },
    });
  };
}

export default function Bills({ open, onOpened }: { open?: number | null; onOpened?: () => void }) {
  const { data, me, go } = useApp();
  const [edit, setEdit] = useState<any | null>(null);
  const markPaid = usePaid();
  const today = todayIST();
  const hasExp = me.user.sections.includes('expenses');
  useEffect(() => {
    if (!open) return;
    const b = data.recurring.find((x) => x.id === open);
    if (b) setEdit(b);
    onOpened?.();
  }, [open, data.recurring, onOpened]);
  const rows = data.recurring
    .map((b) => ({ ...b, next: nextOf(b, today) }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.next.localeCompare(b.next));
  const active = rows.filter((b) => b.active);
  const cardsWithout = data.accounts.filter((a) => a.kind === 'card' && !data.recurring.some((b) => b.card_id === a.id));
  const fresh = { day: Number(today.slice(8)), active: true, remind: true, add_expense: hasExp };
  return (
    <div className="page">
      <div className="between"><h1>Bills &amp; subscriptions</h1><span className="s13 dim">{plural(active.length, 'bill')}</span></div>
      <div className="s13 dim">Auto-debit happens early in the morning on the due date. So you get a reminder at 11 AM the day before, and at 9 PM on the day until it is marked paid. Tap <b>Paid</b>, or say "I paid Netflix", to stop them.</div>
      {!me.hasPush && active.some((b) => b.remind) && (
        <div className="card warn s13" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          Reminders are off on this phone, so no notification comes yet.
          <button className="ghost" onClick={() => go('settings')}>Turn on reminders in Settings</button>
        </div>
      )}
      {cardsWithout.length > 0 && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <b className="s13">Credit card bills</b>
          <div className="small dim">Add each card's bill date, and its bill shows here with reminders.</div>
          {cardsWithout.map((c) => (
            <button key={c.id} className="ghost" onClick={() => setEdit(cardBill(c))}>+ {c.name}: add bill date</button>
          ))}
        </div>
      )}
      {active.some((b) => b.amount != null) && (
        <div className="card between"><span className="s13 dim">About, every month</span><b className="num" style={{ fontSize: 22 }}>{rupee(active.reduce((s, b) => s + perMonth(b), 0))}</b></div>
      )}
      <div className="card list" style={{ padding: '2px 14px' }}>
        {rows.map((b) => {
          const left = daysUntil(b.next, today);
          const daily = everyOf(b) === 'day';
          const paid = b.active && !daily && paidNow(b, today);
          const soon = b.active && !daily && !paid && left <= 1;
          const ask = b.active && !daily && !paid && left <= 3;
          return (
            <div key={b.id} className="it" style={{ opacity: b.active ? 1 : 0.5, flexWrap: 'wrap', cursor: 'pointer' }} onClick={() => setEdit(b)}>
              <span className="billday" style={soon ? { background: 'var(--warnbg)', color: 'var(--orange)' } : undefined}>
                {daily ? <b style={{ fontSize: 11 }}>Daily</b> : <><b>{Number(b.next.slice(8))}</b><span>{shortDay(b.next).split(' ')[1]}</span></>}
              </span>
              <div className="grow"><div style={{ fontWeight: 600 }}>{b.item}</div>
                <div className="small dim" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                  <span>{b.card_id != null ? 'Credit card' : data.categories.find((c) => c.id === b.category_id)?.name ?? 'Bill'}</span>·
                  <span style={{ color: soon ? 'var(--orange)' : undefined }}>{!b.active ? 'Paused' : daily ? 'Every day' : dueText(b.next)}</span>
                  {b.active && b.remind && !daily && <Icon name="bell" size={12} />}
                  {b.active && b.auto_pay && <span>· auto-pay</span>}
                  {paid && <span style={{ color: 'var(--teal)' }}>· {b.paid_none ? 'No bill this month ✓' : 'Paid ✓'}</span>}
                </div></div>
              {b.amount != null && <b>{rupee(b.amount)}</b>}
              {ask && (
                <div className="row" style={{ width: '100%', paddingLeft: 52, gap: 6 }} onClick={(e) => e.stopPropagation()}>
                  <button className="chip" onClick={() => markPaid(b)}>Paid</button>
                  {b.card_id != null && <button className="chip" onClick={() => markPaid(b, true)}>No bill this month</button>}
                </div>
              )}
            </div>
          );
        })}
        {!rows.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>No bills yet. Tap + to add Netflix, rent, an EMI, a SIP or any payment that repeats.</div>}
      </div>
      {edit && <EditBill row={edit} onClose={() => setEdit(null)} />}
      <Fab onClick={() => setEdit(fresh)} />
    </div>
  );
}


export function EditBill({ row, onClose }: { row: any; onClose: () => void }) {
  const { data, me, reload, toast } = useApp();
  const markPaid = usePaid();
  const today = todayIST();
  const hasExp = me.user.sections.includes('expenses');
  const card = row.card_id != null;
  const named = (n: string) => data.categories.find((c) => c.name === n)?.id;
  const [f, setF] = useState<any>({
    item: row.item ?? '', amount: row.amount ?? '', every: everyOf(row), every_n: monthsOf(row),
    day: Number(row.day ?? Number(today.slice(8))), weekday: row.weekday ?? new Date(today + 'T12:00:00Z').getUTCDay(),
    start_month: isMonth(row.start_month) ? row.start_month : today.slice(0, 7), bill_day: row.bill_day ?? null,
    active: row.active !== false, remind: row.remind !== false, auto_pay: row.auto_pay ?? !row.id,
    add_expense: !card && hasExp && row.add_expense !== false, category_id: row.category_id ?? (row.id ? '' : named('Subscriptions') ?? named('Bills') ?? ''), account_id: row.account_id ?? '',
  });
  const [often, setOften] = useState(oftenKey(row));
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const daily = f.every === 'day';
  const fewMonths = f.every === 'month' && f.every_n > 1;
  // For every few months, the next due date sets both the day and the months it falls in.
  const firstDue = nextDue(f, today) ?? today;
  const needsAmount = f.add_expense && !(Number(f.amount) > 0);
  const catName = data.categories.find((c) => c.id === Number(f.category_id))?.name ?? '';
  function pickOften(key: string) {
    const o = OFTEN.find((x) => x.key === key)!;
    setOften(key);
    setF((x: any) => ({ ...x, every: o.every, every_n: o.n, ...(o.n > 1 && x.every_n === 1 ? { start_month: today.slice(0, 7) } : {}) }));
  }
  function pickDate(d: string) {
    if (!d) return;
    setF((x: any) => ({ ...x, day: Number(d.slice(8)), start_month: d.slice(0, 7) }));
  }
  function pickBillDay(n: number) {
    setF((x: any) => ({ ...x, bill_day: n, ...(x.bill_day == null || x.day === dueAfterBill(x.bill_day) ? { day: dueAfterBill(n) } : {}) }));
  }
  async function save() {
    const body = {
      ...f, amount: f.amount === '' ? null : Number(f.amount), category_id: card ? null : f.category_id || null, account_id: f.account_id || null,
      weekday: f.every === 'week' ? Number(f.weekday) : null, start_month: fewMonths ? f.start_month : row.start_month ?? null,
      ...(card ? { card_id: row.card_id, add_expense: false, kind: 'Credit card' } : {}),
    };
    try {
      await api(row.id ? `recurring/${row.id}` : 'recurring', row.id ? 'PATCH' : 'POST', body);
      onClose(); await reload();
    } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`recurring/${row.id}`, 'DELETE'); onClose(); await reload(); }
  async function undoPaid() { await api('bill-paid', 'POST', { id: row.id, paid: false }); onClose(); await reload(); }
  const paid = row.id && paidNow(row, today);
  const forDue = row.id ? payingFor(row, today) : null;
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? row.item : card ? 'Card bill' : 'New bill'}</h2>
      {row.id && row.active !== false && !daily && forDue && (
        <div className="card" style={{ background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="s13">For the bill due <b>{niceDay(forDue)}</b>{row.amount != null ? ` · ${rupee(row.amount)}` : ''}</span>
          {paid ? (
            <div className="between s13"><span style={{ color: 'var(--teal)' }}>{row.paid_none ? 'No bill this month ✓' : 'Paid ✓'} No more reminders for it.</span><button className="link" onClick={undoPaid}>Undo</button></div>
          ) : (
            <div className="row" style={{ gap: 8 }}>
              <button style={{ flex: 1 }} onClick={async () => { await markPaid(row); onClose(); }}>Paid</button>
              {card && <button className="ghost" style={{ flex: 1 }} onClick={async () => { await markPaid(row, true); onClose(); }}>No bill this month</button>}
            </div>
          )}
        </div>
      )}
      {!card && <CategorySelect only={BILL_CATEGORIES} value={f.category_id} onChange={(v) => set('category_id', v)} />}
      {!row.id && !card && (QUICK[catName] ?? []).length > 0 && (
        <div className="chips">{QUICK[catName].map((q) => <button key={q} className={'chip' + (f.item === q ? ' on' : '')} onClick={() => set('item', q)}>{q}</button>)}</div>
      )}
      <label>Name<input value={f.item} placeholder={card ? 'e.g. HDFC card bill' : 'e.g. Netflix'} onChange={(e) => set('item', e.target.value)} /></label>
      <label>Amount (₹){f.add_expense ? '' : card ? ' (optional, it changes each month)' : ' (optional)'}<input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} /></label>
      {card ? (
        <div className="grid2">
          <label>Bill made on<select value={f.bill_day ?? ''} onChange={(e) => pickBillDay(Number(e.target.value))}>
            {f.bill_day == null && <option value="">Pick</option>}
            {[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
          <label>Pay by<select value={f.day} onChange={(e) => set('day', Number(e.target.value))}>
            {[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
        </div>
      ) : (
        <>
          <label>How often<select value={often} onChange={(e) => pickOften(e.target.value)}>
            {OFTEN.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
          {often === 'custom' && (
            <label>Every<select value={f.every_n} onChange={(e) => set('every_n', Number(e.target.value))}>
              {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => <option key={n} value={n}>{n} months</option>)}</select></label>
          )}
          {f.every === 'week' && (
            <label>Due every<select value={f.weekday} onChange={(e) => set('weekday', Number(e.target.value))}>
              {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</select></label>
          )}
          {f.every === 'month' && f.every_n === 1 && (
            <label>Due every month on<select value={f.day} onChange={(e) => set('day', Number(e.target.value))}>
              {[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
          )}
          {fewMonths && <label>Next due date<input type="date" value={firstDue} min={today} max={addDays(today, 400)} onChange={(e) => pickDate(e.target.value)} /></label>}
        </>
      )}
      <label className="check"><input type="checkbox" checked={f.auto_pay} onChange={(e) => set('auto_pay', e.target.checked)} /><span>Auto-pay: the money is debited by itself</span></label>
      {daily
        ? <div className="small dim">Daily ones get no reminders, so you are not sent one every day.</div>
        : <label className="check"><input type="checkbox" checked={f.remind} onChange={(e) => set('remind', e.target.checked)} /><span>Remind me the day before (11 AM) and on the day (9 PM)</span></label>}
      {hasExp && !card && <label className="check"><input type="checkbox" checked={f.add_expense} onChange={(e) => set('add_expense', e.target.checked)} /><span>Add it to my expenses on the due date</span></label>}
      {card && <div className="small dim">Your card spends are already in your expenses, so paying the card bill is not added again.</div>}
      {!card && (f.add_expense || f.auto_pay) && <AccountSelect value={f.account_id} onChange={(v) => set('account_id', v)} />}
      {row.id && (
        <div className="chips">
          <button className={'chip' + (f.active ? ' on' : '')} onClick={() => set('active', true)}>On</button>
          <button className={'chip' + (!f.active ? ' on' : '')} onClick={() => set('active', false)}>Paused</button>
        </div>
      )}
      <div className="small dim">
        {f.active ? `${oftenText(f)}. Next: ${niceDay(firstDue)}.` : 'Paused: no reminder and nothing added.'}
        {f.every === 'month' && f.day > 28 ? ' In shorter months it is the last day.' : ''}
        {f.add_expense ? ' Added to expenses by itself, so you don\'t need to add it again.' : ''}
      </div>
      <button onClick={save} disabled={!f.item.trim() || needsAmount || (card && f.bill_day == null)}>
        {needsAmount && f.item.trim() ? 'Add the amount to save' : card && f.bill_day == null ? 'Pick the bill date to save' : 'Save'}
      </button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete bill (expenses already added stay)</button>}
    </Sheet>
  );
}
