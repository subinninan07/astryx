import { useEffect, useState } from 'react';
import { addMonths, api, dayOf, download, monthName, rupee, sum, todayIST } from '../api';
import { useApp } from '../App';
import { Bar, Fab, Icon, Sheet } from '../ui';

const COLORS = ['#8F7BFF', '#38D9C0', '#FF9F5A', '#5B8CFF', '#FF7AA8', '#E5C850', '#7FD3FF', '#6B7090'];
const ord = (n: number) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const daysIn = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

export default function Money() {
  const { data, me, month, setMonth, toast } = useApp();
  const [filter, setFilter] = useState<'all' | 'review' | 'unassigned'>('all');
  const [edit, setEdit] = useState<any | null>(null);
  const [sub, setSub] = useState<'' | 'cats' | 'bills'>('');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [ver, setVer] = useState(0);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setFound(null); return; }
    const h = setTimeout(() => api(`search?q=${encodeURIComponent(t)}`).then(setFound).catch((e) => toast(e.message)), 300);
    return () => clearTimeout(h);
  }, [q, ver, toast]);

  if (sub === 'cats') return <Categories onBack={() => setSub('')} />;
  if (sub === 'bills') return <Bills onBack={() => setSub('')} />;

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

  const rows = data.expenses.filter((e) =>
    filter === 'review' ? e.amount == null : filter === 'unassigned' ? e.account_id == null && e.amount != null : true);
  const review = data.expenses.filter((e) => e.amount == null).length;
  const unassigned = data.expenses.filter((e) => e.account_id == null && e.amount != null).length;
  const isCurrent = month >= todayIST().slice(0, 7);

  return (
    <div className="page">
      <div className="between">
        <h1>Money</h1>
        <div className="row" style={{ gap: 4 }}>
          <button className="link" onClick={() => setSub('bills')}>Bills</button>
          <button className="link" onClick={() => setSub('cats')}>Categories</button>
        </div>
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

          <div className="chips">
            <button className={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>All</button>
            <button className={'chip' + (filter === 'review' ? ' on' : '')} onClick={() => setFilter('review')}>Needs review · {review}</button>
            <button className={'chip' + (filter === 'unassigned' ? ' on' : '')} onClick={() => setFilter('unassigned')}>Unassigned · {unassigned}</button>
            <button className="chip" onClick={() => setEdit({ spent_on: isCurrent ? todayIST() : `${month}-01` })}>+ Add</button>
          </div>
          <ExpenseList rows={rows} onPick={setEdit} />
          {data.expenses.length > 0 && (
            <button className="link" onClick={() => download(`export?month=${month}`, `astryx-expenses-${month}.csv`)}>Download {monthName(month)} as CSV (Excel)</button>
          )}
        </>
      )}
      {edit && <EditExpense row={edit} onClose={() => { setEdit(null); setVer((v) => v + 1); }} />}
      <Fab onClick={() => setEdit({ spent_on: isCurrent ? todayIST() : `${month}-01` })} />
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
            <div className="small dim">{longDate ? dayOf(e.spent_on) : dayOf(e.spent_on).slice(5)} · {catOf(e.category_id)?.name ?? 'Other'} · <span style={{ color: e.account_id ? undefined : 'var(--warn)' }}>{accOf(e.account_id)?.name ?? 'Unassigned'}</span>{e.source === 'bill' ? ' · bill' : ''}</div>
          </div>
          {e.amount == null ? <span className="tag" style={{ background: 'var(--warnbg)', color: 'var(--warn)' }}>Add ₹</span> : <b>{rupee(e.amount)}</b>}
        </button>
      ))}
      {!rows.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>Nothing here</div>}
    </div>
  );
}

function CategorySelect({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const { data } = useApp();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <label>Category<select value={value} onChange={(e) => (e.target.value === 'new' ? setAdding(true) : onChange(Number(e.target.value) || ''))}>
        {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value="new">+ New category…</option></select></label>
      {adding && <EditCategory row={{ color: COLORS[1] }} onClose={() => setAdding(false)} onSaved={(r) => onChange(r.id)} />}
    </>
  );
}

function AccountSelect({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const { data } = useApp();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <label>Paid from<select value={value} onChange={(e) => (e.target.value === 'new' ? setAdding(true) : onChange(Number(e.target.value) || ''))}>
        <option value="">Unassigned</option>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        <option value="new">+ New account or card…</option></select></label>
      {adding && <NewAccount onClose={() => setAdding(false)} onSaved={(r) => onChange(r.id)} />}
    </>
  );
}

function NewAccount({ onClose, onSaved }: { onClose: () => void; onSaved: (row: any) => void }) {
  const { reload, toast } = useApp();
  const [kind, setKind] = useState<'bank' | 'card'>('bank');
  const [name, setName] = useState('');
  async function save() {
    try {
      const r = await api('accounts', 'POST', { kind, name: name.trim() });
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
      <button onClick={save} disabled={!name.trim()}>Save</button>
    </Sheet>
  );
}

export function EditExpense({ row, onClose }: { row: any; onClose: () => void }) {
  const { data, reload, toast } = useApp();
  const otherId = data.categories.find((c) => c.name === 'Other')?.id ?? '';
  const onlyAccount = data.accounts.length === 1 ? data.accounts[0].id : '';
  const [f, setF] = useState({
    item: row.item ?? '', amount: row.amount ?? '', category_id: row.category_id ?? otherId,
    account_id: row.account_id ?? (row.id ? '' : onlyAccount), spent_on: dayOf(row.spent_on) || todayIST(),
  });
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  async function save() {
    const body = { ...f, amount: f.amount === '' ? null : Number(f.amount), category_id: f.category_id || null, account_id: f.account_id || null };
    try {
      await api(row.id ? `expenses/${row.id}` : 'expenses', row.id ? 'PATCH' : 'POST', body);
      onClose(); await reload();
    } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`expenses/${row.id}`, 'DELETE'); onClose(); await reload(); }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? 'Edit expense' : 'Add expense'}</h2>
      <label>Item<input value={f.item} onChange={(e) => set('item', e.target.value)} /></label>
      <div className="grid2">
        <label>Amount (₹)<input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <label>Date<input type="date" value={f.spent_on} max={todayIST()} onChange={(e) => e.target.value && set('spent_on', e.target.value)} /></label>
      </div>
      <CategorySelect value={f.category_id} onChange={(v) => set('category_id', v)} />
      <AccountSelect value={f.account_id} onChange={(v) => set('account_id', v)} />
      {row.source === 'bill' && <div className="small dim">Added by a monthly bill. Changing it here changes only this month.</div>}
      <button onClick={save} disabled={!f.item.trim()}>Save</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete</button>}
    </Sheet>
  );
}

function Bills({ onBack }: { onBack: () => void }) {
  const { data } = useApp();
  const [edit, setEdit] = useState<any | null>(null);
  const catOf = (id: number) => data.categories.find((c) => c.id === id)?.name ?? 'Other';
  const accOf = (id: number) => data.accounts.find((a) => a.id === id)?.name ?? 'Unassigned';
  const active = data.recurring.filter((b) => b.active);
  return (
    <div className="page">
      <div className="row"><button className="link" aria-label="Back" onClick={onBack}><Icon name="back" /></button><h1>Monthly bills</h1></div>
      <div className="s13 dim">Rent, subscriptions, EMIs. Each one is added to your expenses by itself on its day every month. No AI calls are used.</div>
      {active.length > 0 && <div className="card between"><span className="s13 dim">Every month</span><b className="num" style={{ fontSize: 22 }}>{rupee(sum(active, 'amount'))}</b></div>}
      <div className="card list" style={{ padding: '2px 14px' }}>
        {data.recurring.map((b) => (
          <button key={b.id} className="it" style={{ opacity: b.active ? 1 : 0.5 }} onClick={() => setEdit(b)}>
            <div className="grow"><div style={{ fontWeight: 600 }}>{b.item}{b.active ? '' : ' · paused'}</div>
              <div className="small dim">Every {ord(b.day)} · {catOf(b.category_id)} · {accOf(b.account_id)}</div></div>
            <b>{rupee(b.amount)}</b>
          </button>
        ))}
        {!data.recurring.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>No bills yet</div>}
      </div>
      <button className="ghost" onClick={() => setEdit({ day: 1, active: true })}>+ Add bill</button>
      {edit && <EditBill row={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EditBill({ row, onClose }: { row: any; onClose: () => void }) {
  const { data, reload, toast } = useApp();
  const billsId = data.categories.find((c) => c.name === 'Bills')?.id ?? '';
  const [f, setF] = useState({
    item: row.item ?? '', amount: row.amount ?? '', day: Number(row.day ?? 1),
    category_id: row.category_id ?? billsId, account_id: row.account_id ?? '', active: row.active !== false,
  });
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  const today = todayIST();
  const cur = today.slice(0, 7);
  const passed = Number(today.slice(8)) >= Math.min(f.day, daysIn(cur));
  const firstMonth = passed ? addMonths(cur, 1) : cur;
  const first = `${Math.min(f.day, daysIn(firstMonth))} ${monthName(firstMonth, false)}`;
  async function save() {
    const body = { ...f, amount: Number(f.amount), category_id: f.category_id || null, account_id: f.account_id || null };
    try {
      await api(row.id ? `recurring/${row.id}` : 'recurring', row.id ? 'PATCH' : 'POST', body);
      onClose(); await reload();
    } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`recurring/${row.id}`, 'DELETE'); onClose(); await reload(); }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? 'Edit bill' : 'New monthly bill'}</h2>
      <label>Name<input value={f.item} placeholder="e.g. Rent" onChange={(e) => set('item', e.target.value)} /></label>
      <div className="grid2">
        <label>Amount (₹)<input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <label>Day of month<select value={f.day} onChange={(e) => set('day', Number(e.target.value))}>
          {[...Array(31)].map((_, i) => <option key={i + 1} value={i + 1}>{ord(i + 1)}</option>)}</select></label>
      </div>
      <CategorySelect value={f.category_id} onChange={(v) => set('category_id', v)} />
      <AccountSelect value={f.account_id} onChange={(v) => set('account_id', v)} />
      <div className="chips">
        <button className={'chip' + (f.active ? ' on' : '')} onClick={() => set('active', true)}>On</button>
        <button className={'chip' + (!f.active ? ' on' : '')} onClick={() => set('active', false)}>Paused</button>
      </div>
      <div className="small dim">
        {row.id ? (row.last_month ? `Last added for ${monthName(row.last_month)}.` : '') : `First added on ${first}.`}
        {f.day > 28 ? ' In shorter months it is added on the last day.' : ''}
      </div>
      <button onClick={save} disabled={!f.item.trim() || !(Number(f.amount) > 0)}>Save</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete bill (expenses already added stay)</button>}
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
