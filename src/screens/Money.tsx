import { useEffect, useRef, useState } from 'react';
import { addMonths, api, dayOf, monthName, niceDay, rupee, shortRupee, sum, todayIST } from '../api';
import { useApp } from '../App';
import { cardBill, dueAfterBill } from '../bills';
import { Bar, Fab, Icon, MonthCalendar, Sheet } from '../ui';

const COLORS = ['#8F7BFF', '#38D9C0', '#FF9F5A', '#5B8CFF', '#FF7AA8', '#E5C850', '#7FD3FF', '#6B7090'];
export const ord = (n: number) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const isCurrentMonth = (month: string) => month >= todayIST().slice(0, 7);
export const daysIn = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

export default function Money() {
  const { data, me, month, setMonth, toast } = useApp();
  const [filter, setFilter] = useState<'all' | 'review' | 'unassigned'>('all');
  const [edit, setEdit] = useState<any | null>(null);
  const [sub, setSub] = useState<'' | 'cats'>('');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [ver, setVer] = useState(0);
  const [day, setDay] = useState<string | null>(null);

  useEffect(() => setDay(null), [month]);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setFound(null); return; }
    const h = setTimeout(() => api(`search?q=${encodeURIComponent(t)}`).then(setFound).catch((e) => toast(e.message)), 300);
    return () => clearTimeout(h);
  }, [q, ver, toast]);

  if (sub === 'cats') return <Categories onBack={() => setSub('')} />;

  const otherId = data.categories.find((c) => c.name === 'Other')?.id;
  const inCat = (e: any, id: number) => (e.category_id ?? otherId) === id;
  const total = sum(data.expenses, 'amount');
  const byCat = data.categories
    .map((c) => ({ ...c, spent: sum(data.expenses.filter((e) => inCat(e, c.id)), 'amount') }))
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);
  let acc = 0;
  const pie = byCat.map((c) => { const from = acc; acc += (c.spent / (total || 1)) * 100; return `${c.color} ${from}% ${acc}%`; }).join(',');
  const warnings = data.categories
    .filter((c) => Number(c.budget) > 0)
    .map((c) => ({ ...c, budget: Number(c.budget), spent: sum(data.expenses.filter((e) => inCat(e, c.id)), 'amount') }))
    .filter((c) => c.spent >= c.budget * 0.8);
  const budget = Number(me.user.total_budget ?? 0);

  const rows = data.expenses.filter((e) => (!day || dayOf(e.spent_on) === day) &&
    (filter === 'review' ? e.amount == null : filter === 'unassigned' ? e.account_id == null && e.amount != null : true));
  const spentOn = (d: string) => sum(data.expenses.filter((e) => dayOf(e.spent_on) === d), 'amount');
  const addOn = day ?? (isCurrentMonth(month) ? todayIST() : `${month}-01`);
  const review = data.expenses.filter((e) => e.amount == null).length;
  const unassigned = data.expenses.filter((e) => e.account_id == null && e.amount != null).length;
  const isCurrent = isCurrentMonth(month);

  return (
    <div className="page">
      <div className="between">
        <h1>Money</h1>
        <button className="link" onClick={() => setSub('cats')}>Categories</button>
      </div>

      <input placeholder="Search all expenses (item or amount)" value={q} onChange={(e) => setQ(e.target.value)} />

      {found ? (
        <>
          <div className="between s13 dim"><span>{found.length === 100 ? 'First 100 matches' : `${found.length} match${found.length === 1 ? '' : 'es'}`}</span>
            <span>{rupee(sum(found, 'amount'))}</span></div>
          <ExpenseList rows={found} longDate onPick={setEdit} />
        </>
      ) : (
        <>
          <div className="nav card" style={{ padding: 6 }}>
            <button className="ghost" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><Icon name="back" size={18} /></button>
            <b className="s13">{monthName(month)}</b>
            <button className="ghost" aria-label="Next month" disabled={isCurrent} onClick={() => setMonth(addMonths(month, 1))}><span style={{ display: 'inline-block', transform: 'scaleX(-1)' }}><Icon name="back" size={18} /></span></button>
          </div>

          <div className="card row" style={{ gap: 16 }}>
            <div style={{ width: 110, height: 110, flex: 'none', borderRadius: '50%', background: total ? `conic-gradient(${pie})` : 'var(--line)', display: 'grid', placeItems: 'center' }}>
              <div style={{ width: 74, height: 74, borderRadius: '50%', background: 'var(--card)', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                <div><div className="small dim">Total</div><b className="s13">{rupee(total)}</b></div>
              </div>
            </div>
            <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {byCat.slice(0, 6).map((c) => (
                <div key={c.id} className="row small"><span style={{ width: 10, height: 10, borderRadius: 3, background: c.color }} /><span className="grow">{c.name}</span><b>{rupee(c.spent)}</b></div>
              ))}
              {!byCat.length && <span className="small dim">No spends this month yet</span>}
            </div>
          </div>

          {budget > 0 && total >= budget * 0.8 && (
            <div className="card warn s13">Total: {rupee(total)} of {rupee(budget)} ({Math.round((total / budget) * 100)}%){total > budget ? ' — over budget' : ''}</div>
          )}
          {warnings.map((c) => (
            <div key={c.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="between s13"><span>{c.name} budget</span><span style={{ color: c.spent > c.budget ? 'var(--bad)' : 'var(--orange)' }}>{rupee(c.spent)} / {rupee(c.budget)}</span></div>
              <Bar pct={(c.spent / c.budget) * 100} color={c.spent > c.budget ? 'var(--bad)' : 'var(--orange)'} />
            </div>
          ))}

          <MonthCalendar month={month} onMonth={setMonth} selected={day} onPick={(d) => setDay(d === day ? null : d)}
            value={(d) => { const v = spentOn(d); return v > 0 ? { text: shortRupee(v) } : null; }}
            hint="Tap a date to see its spends. Tap it again to see the whole month." />
          {day && <div className="between s13"><b>{niceDay(day)} · {rupee(spentOn(day))}</b><button className="link" onClick={() => setDay(null)}>Show whole month</button></div>}
          <div className="chips">
            <button className={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>All</button>
            <button className={'chip' + (filter === 'review' ? ' on' : '')} onClick={() => setFilter('review')}>Needs review · {review}</button>
            <button className={'chip' + (filter === 'unassigned' ? ' on' : '')} onClick={() => setFilter('unassigned')}>Paid from: ? · {unassigned}</button>
            <button className="chip" onClick={() => setEdit({ spent_on: addOn })}>+ Add</button>
          </div>
          <ExpenseList rows={rows} onPick={setEdit} />
        </>
      )}
      {edit && <EditExpense row={edit} onClose={() => { setEdit(null); setVer((v) => v + 1); }} />}
      <Fab onClick={() => setEdit({ spent_on: addOn })} />
    </div>
  );
}

function ExpenseList({ rows, onPick, longDate }: { rows: any[]; onPick: (e: any) => void; longDate?: boolean }) {
  const { data } = useApp();
  const catOf = (id: number) => data.categories.find((c) => c.id === id);
  const accOf = (id: number) => data.accounts.find((a) => a.id === id);
  return (
    <div className="card list" style={{ padding: '2px 14px' }}>
      {rows.map((e) => (
        <button key={e.id} className="it" onClick={() => onPick(e)}>
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{e.item}</div>
            <div className="small dim">{longDate ? dayOf(e.spent_on) : dayOf(e.spent_on).slice(5)} · {catOf(e.category_id)?.name ?? 'Other'} · <span style={{ color: e.account_id ? undefined : 'var(--warn)' }}>{accOf(e.account_id)?.name ?? 'Paid from: ?'}</span>{e.source === 'bill' ? ' · bill' : ''}</div>
          </div>
          {e.amount == null ? <span className="tag" style={{ background: 'var(--warnbg)', color: 'var(--warn)' }}>Add ₹</span> : <b>{rupee(e.amount)}</b>}
        </button>
      ))}
      {!rows.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>Nothing here</div>}
    </div>
  );
}

// With auto, "AI picks" is offered first: the category is chosen from the item when it is typed.
// With only, just those categories are offered (and the one already picked).
export function CategorySelect({ value, onChange, auto, only }: { value: any; onChange: (v: any) => void; auto?: boolean; only?: string[] }) {
  const { data } = useApp();
  const fit = only && data.categories.filter((c) => only.some((n) => n.toLowerCase() === c.name.toLowerCase()) || c.id === Number(value));
  const list = fit?.length ? only!.map((n) => fit.find((c) => c.name.toLowerCase() === n.toLowerCase())).filter(Boolean).concat(fit.filter((c) => !only!.some((n) => n.toLowerCase() === c.name.toLowerCase()))) as any[] : data.categories;
  const [adding, setAdding] = useState(false);
  const pick = (v: string) => (v === 'new' ? setAdding(true) : onChange(v === 'ai' ? 'ai' : Number(v) || ''));
  return (
    <>
      <label>Category<select value={value} onChange={(e) => pick(e.target.value)}>
        {auto && <option value="ai">AI picks</option>}
        {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        {!only && <option value="new">+ New category…</option>}</select></label>
      {adding && <EditCategory row={{ color: COLORS[1] }} onClose={() => setAdding(false)} onSaved={(r) => onChange(r.id)} />}
    </>
  );
}

export function AccountSelect({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const { data } = useApp();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <label>Paid from<select value={value} onChange={(e) => (e.target.value === 'new' ? setAdding(true) : onChange(Number(e.target.value) || ''))}>
        <option value="">Not set</option>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        <option value="new">+ New account or card…</option></select></label>
      {adding && <NewAccount onClose={() => setAdding(false)} onSaved={(r) => onChange(r.id)} />}
    </>
  );
}

// A card's bill date and pay-by day; picking the bill date fills Pay by with the usual gap.
export function CardBillDays({ billDay, due, onChange }: { billDay: number | ''; due: number | ''; onChange: (billDay: number | '', due: number | '') => void }) {
  return (
    <div className="grid2">
      <label>Bill made on<select value={billDay} onChange={(e) => { const n = Number(e.target.value) || ''; onChange(n, n ? dueAfterBill(n) : ''); }}>
        <option value="">Skip</option>{[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
      <label>Pay by<select value={due} disabled={!billDay} onChange={(e) => onChange(billDay, Number(e.target.value) || '')}>
        <option value="">-</option>{[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
    </div>
  );
}

function NewAccount({ onClose, onSaved }: { onClose: () => void; onSaved: (row: any) => void }) {
  const { reload, toast } = useApp();
  const [kind, setKind] = useState<'bank' | 'card'>('bank');
  const [name, setName] = useState('');
  // A card's bill date puts its bill in Bills, with reminders.
  const [billDay, setBillDay] = useState<number | ''>('');
  const [due, setDue] = useState<number | ''>('');
  async function save() {
    try {
      const r = await api('accounts', 'POST', { kind, name: name.trim() });
      if (kind === 'card' && billDay) {
        const bill = cardBill(r, billDay);
        await api('recurring', 'POST', { ...bill, day: due || bill.day }).catch((e) => toast(e.message));
      }
      onSaved(r); onClose(); await reload();
    } catch (e: any) { toast(e.message); }
  }
  return (
    <Sheet onClose={onClose}>
      <h2>New account</h2>
      <div className="chips">
        <button className={'chip' + (kind === 'bank' ? ' on' : '')} onClick={() => setKind('bank')}>Bank account</button>
        <button className={'chip' + (kind === 'card' ? ' on' : '')} onClick={() => setKind('card')}>Credit card</button>
      </div>
      <label>Name<input autoFocus value={name} placeholder={kind === 'bank' ? 'e.g. HDFC Savings' : 'e.g. ICICI Amazon Pay'} onChange={(e) => setName(e.target.value)} /></label>
      {kind === 'card' && (
        <>
          <CardBillDays billDay={billDay} due={due} onChange={(b, d) => { setBillDay(b); setDue(d); }} />
          <div className="small dim">Optional. With the bill date, the card's bill shows in Bills with reminders. Pay by is usually about 20 days after; check your statement.</div>
        </>
      )}
      <button onClick={save} disabled={!name.trim()}>Save</button>
    </Sheet>
  );
}

export function EditExpense({ row, onClose }: { row: any; onClose: () => void }) {
  const { data, reload, toast } = useApp();
  const otherId = data.categories.find((c) => c.name === 'Other')?.id ?? '';
  const onlyAccount = data.accounts.length === 1 ? data.accounts[0].id : '';
  const fresh = !row.id && row.category_id == null;
  const [f, setF] = useState<any>({
    item: row.item ?? '', amount: row.amount ?? '', category_id: fresh ? 'ai' : row.category_id ?? otherId,
    account_id: row.account_id ?? (row.id ? '' : onlyAccount), spent_on: dayOf(row.spent_on) || todayIST(),
  });
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  // While AI picks is on, the category follows the item; choosing one by hand turns it off.
  const [auto, setAuto] = useState(fresh);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const picks = useRef(new Map<string, Promise<any>>());
  const item = useRef(f.item);
  item.current = f.item;
  function pickFor(text: string) {
    const k = text.trim().toLowerCase();
    if (!picks.current.has(k)) picks.current.set(k, api('expense-category', 'POST', { item: text.trim() }).catch(() => null));
    return picks.current.get(k)!;
  }
  async function autoPick(text = f.item, on = auto) {
    if (!on || !text.trim()) return null;
    const r = await pickFor(text);
    if (item.current.trim().toLowerCase() !== text.trim().toLowerCase()) return null;
    const id = r?.category_id ?? otherId;
    set('category_id', id);
    setNote(r?.from === 'past' ? `${r.name}, as last time for this item. Change it if you like.`
      : r?.from === 'ai' ? `AI picked: ${r.name}. Change it if you like.`
      : 'AI could not tell, so it goes to Other. Change it if you like.');
    return id;
  }
  async function save() {
    setBusy(true);
    const cat = f.category_id === 'ai' ? (await autoPick()) ?? otherId : f.category_id;
    const body = { ...f, amount: f.amount === '' ? null : Number(f.amount), category_id: cat || null, account_id: f.account_id || null };
    try {
      await api(row.id ? `expenses/${row.id}` : 'expenses', row.id ? 'PATCH' : 'POST', body);
      onClose(); await reload();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }
  async function del() { await api(`expenses/${row.id}`, 'DELETE'); onClose(); await reload(); }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? 'Edit expense' : 'Add expense'}</h2>
      <label>Item<input value={f.item} onBlur={() => autoPick()}
        onChange={(e) => { set('item', e.target.value); if (auto) { set('category_id', 'ai'); setNote(''); } }} /></label>
      <div className="grid2">
        <label>Amount (₹)<input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <label>Date<input type="date" value={f.spent_on} max={todayIST()} onChange={(e) => e.target.value && set('spent_on', e.target.value)} /></label>
      </div>
      <CategorySelect auto={fresh} value={f.category_id} onChange={(v) => { set('category_id', v); setAuto(v === 'ai'); setNote(''); if (v === 'ai') autoPick(f.item, true); }} />
      {note && <div className="small" style={{ color: 'var(--teal)', marginTop: -6 }}>{note}</div>}
      <AccountSelect value={f.account_id} onChange={(v) => set('account_id', v)} />
      {row.source === 'bill' && <div className="small dim">Added by a monthly bill. Changing it here changes only this month.</div>}
      <button onClick={save} disabled={!f.item.trim() || busy}>{busy ? 'Saving…' : 'Save'}</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete</button>}
    </Sheet>
  );
}

function Categories({ onBack }: { onBack: () => void }) {
  const { data, me, reload, toast } = useApp();
  const [edit, setEdit] = useState<any | null>(null);
  const [total, setTotal] = useState(me.user.total_budget ?? '');
  const set = data.categories.reduce((s, c) => s + Number(c.budget ?? 0), 0);
  async function saveTotal() {
    await api('me', 'PATCH', { total_budget: total === '' ? null : Number(total) });
    toast('Total budget saved'); await reload();
  }
  return (
    <div className="page">
      <div className="row"><button className="link" aria-label="Back" onClick={onBack}><Icon name="back" /></button><h1>Categories</h1></div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderColor: 'var(--accent)' }}>
        <b>Total monthly budget</b>
        <div className="row"><input inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 25000" /><button onClick={saveTotal}>Save</button></div>
        {Number(total) > 0 && <><Bar pct={(set / Number(total)) * 100} />
          <div className="small dim">{rupee(set)} set in category budgets · {rupee(Math.max(0, Number(total) - set))} free for the rest{set > Number(total) ? ' (category budgets are more than the total)' : ''}</div></>}
      </div>
      <div className="s13 dim">Category budgets (optional). The AI files each expense under one of these. You get a warning at 80% and 100%.</div>
      <div className="card list" style={{ padding: '2px 14px' }}>
        {data.categories.map((c) => (
          <button key={c.id} className="it" onClick={() => setEdit(c)}>
            <span style={{ width: 30, height: 30, borderRadius: 9, background: c.color, opacity: 0.85 }} />
            <span className="grow">{c.name} {c.is_custom && <span className="tag" style={{ background: 'var(--accent2)', color: '#0A0C18' }}>yours</span>}</span>
            <span className="s13 dim">{c.budget ? `${rupee(c.budget)} / mo` : 'No budget'}</span>
          </button>
        ))}
      </div>
      <button className="ghost" onClick={() => setEdit({ color: COLORS[1] })}>+ New category</button>
      {edit && <EditCategory row={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EditCategory({ row, onClose, onSaved }: { row: any; onClose: () => void; onSaved?: (row: any) => void }) {
  const { reload, toast } = useApp();
  const [name, setName] = useState(row.name ?? '');
  const [color, setColor] = useState(row.color ?? COLORS[0]);
  const [budget, setBudget] = useState(row.budget ?? '');
  async function save() {
    try {
      const body = { name: name.trim(), color, budget: budget === '' ? null : Number(budget) };
      const r = await api(row.id ? `categories/${row.id}` : 'categories', row.id ? 'PATCH' : 'POST', body);
      onSaved?.(r); onClose(); await reload();
    } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`categories/${row.id}`, 'DELETE'); onClose(); await reload(); }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? 'Edit category' : 'New category'}</h2>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} disabled={row.name === 'Other'} /></label>
      <div><div className="s13 dim" style={{ marginBottom: 6 }}>Color</div>
        <div className="row">{COLORS.map((c) => <button key={c} aria-label={c} onClick={() => setColor(c)} style={{ width: 34, height: 34, minHeight: 0, padding: 0, borderRadius: '50%', background: c, boxShadow: color === c ? '0 0 0 3px var(--card), 0 0 0 5px var(--text)' : 'none' }} />)}</div></div>
      <label>Monthly budget (optional)<input inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} /></label>
      <button onClick={save} disabled={!name.trim()}>Save</button>
      {row.id && row.name !== 'Other' && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete (its expenses move to Other)</button>}
    </Sheet>
  );
}
