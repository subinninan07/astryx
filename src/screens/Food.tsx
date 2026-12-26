import { useEffect, useRef, useState } from 'react';
import { addDays, api, dayOf, dow, guessMeal, niceDay, sum, todayIST } from '../api';
import { useApp } from '../App';
import { Bar, Fab, MonthCalendar, Nav, Sheet } from '../ui';

const NUT = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const;
const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const r1 = (v: number) => Math.round(v * 10) / 10;

export default function Food() {
  const { data, me, reload, toast } = useApp();
  const today = todayIST();
  const [day, setDay] = useState(today);
  const [edit, setEdit] = useState<any | null>(null);
  const [mine, setMine] = useState(false);
  const [older, setOlder] = useState<any[] | null>(null);
  const [ver, setVer] = useState(0);
  const inWindow = day >= addDays(today, -7);
  const [calOpen, setCalOpen] = useState(false);
  const [calMonth, setCalMonth] = useState(day.slice(0, 7));
  const [perDay, setPerDay] = useState<Record<string, number>>({});
  const foodsKey = data.foods.map((x) => `${x.id}:${x.protein}`).join();

  useEffect(() => setCalMonth(day.slice(0, 7)), [day]);
  // Fetched only while the calendar is open.
  useEffect(() => {
    if (!calOpen) return;
    api(`food-days?month=${calMonth}`)
      .then((rows: any[]) => setPerDay(Object.fromEntries(rows.map((r) => [r.day, Number(r.protein)]))))
      .catch((e) => toast(e.message));
  }, [calOpen, calMonth, foodsKey, ver, toast]);

  useEffect(() => {
    setOlder(null);
    if (!inWindow) api(`foods-on?day=${day}`).then(setOlder).catch((e) => toast(e.message));
  }, [day, inWindow, ver, toast]);

  if (mine) return <MyFoods onBack={() => setMine(false)} />;

  const g = me.user.goals;
  const rows = inWindow ? data.foods.filter((f) => dayOf(f.eaten_on) === day) : older ?? [];
  const days = [...Array(7)].map((_, i) => addDays(today, i - 6))
    .map((d) => ({ d, p: sum(data.foods.filter((f) => dayOf(f.eaten_on) === d), 'protein') }));
  const maxP = Math.max(g.protein || 1, ...days.map((x) => x.p));

  const counts = new Map<string, { f: any; n: number }>();
  for (const f of data.foods) {
    const k = f.name.toLowerCase();
    counts.set(k, { f: counts.get(k)?.f ?? f, n: (counts.get(k)?.n ?? 0) + 1 });
  }
  const quick = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 8).map((x) => x.f);
  const prevRows = data.foods.filter((f) => dayOf(f.eaten_on) === addDays(day, -1));
  const repeatable = MEALS.filter((m) => prevRows.some((f) => f.meal === m) && !rows.some((f) => f.meal === m));

  const changed = async () => { await reload(); setVer((v) => v + 1); };
  async function copy(items: any[], label: string) {
    const made: number[] = [];
    for (const f of items) {
      const r = await api('foods', 'POST', { name: f.name, qty: Number(f.qty), grams: f.grams == null ? null : Number(f.grams), meal: f.meal, eaten_on: day, ...Object.fromEntries(NUT.map((k) => [k, Number(f[k])])) });
      made.push(r.id);
    }
    await changed();
    toast(`Added ${label}`, { label: 'Undo', run: async () => { for (const id of made) await api(`foods/${id}`, 'DELETE'); await changed(); } });
  }

  return (
    <div className="page">
      <div className="between"><h1>Food</h1><button className="link" onClick={() => setMine(true)}>My Foods</button></div>
      <Nav label={niceDay(day)} onPrev={() => setDay(addDays(day, -1))} onNext={() => setDay(addDays(day, 1))} canNext={day < today} />
      <MonthCalendar month={calMonth} onMonth={setCalMonth} selected={day} onPick={setDay} onToggle={setCalOpen}
        value={(d) => { const p = perDay[d] ?? 0; return p > 0 ? { text: `${Math.round(p)}g`, good: g.protein > 0 && p >= g.protein } : null; }}
        hint="Protein for each day. Green means you hit your goal. Tap a date to see that day." />

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {(['protein', 'calories'] as const).map((k) => {
          const v = sum(rows, k);
          return (
            <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div className="between s13"><b>{k === 'protein' ? 'Protein' : 'Calories'}</b><span>{Math.round(v)} / {g[k]} {k === 'protein' ? 'g' : 'kcal'}</span></div>
              <Bar pct={(v / (g[k] || 1)) * 100} color={k === 'protein' ? 'var(--teal)' : 'var(--accent)'} />
            </div>
          );
        })}
        <div className="grid4" style={{ textAlign: 'center' }}>
          {(['carbs', 'fat', 'fiber', 'sugar'] as const).map((k) => (
            <div key={k} style={{ background: 'var(--card2)', borderRadius: 12, padding: '8px 0' }}><b>{Math.round(sum(rows, k))}g</b><div className="small dim">{k[0].toUpperCase() + k.slice(1)}</div></div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="between s13 dim" style={{ marginBottom: 8 }}><span>Protein · last 7 days</span><span className="small">tap a day</span></div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, height: 70 }}>
          {days.map((x) => (
            <button key={x.d} aria-label={`${x.d}: ${Math.round(x.p)}g`} onClick={() => setDay(x.d)}
              style={{ flex: 1, padding: 0, minHeight: 0, height: `${Math.max(4, (x.p / maxP) * 100)}%`, background: x.d === day ? 'var(--teal)' : '#2B6F68', borderRadius: '6px 6px 2px 2px' }} />
          ))}
        </div>
        <div className="row small dim" style={{ marginTop: 6 }}>{days.map((x) => <span key={x.d} className="grow" style={{ textAlign: 'center', color: x.d === day ? 'var(--text)' : undefined }}>{'SMTWTFS'[dow(x.d)]}</span>)}</div>
      </div>

      {(repeatable.length > 0 || quick.length > 0) && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span className="s13 dim">Quick add to {day === today ? 'today' : niceDay(day)} · no AI used</span>
          {repeatable.length > 0 && (
            <div className="chips">
              {repeatable.map((m) => (
                <button key={m} className="chip" onClick={() => copy(prevRows.filter((f) => f.meal === m), `the day before's ${m}`)}>↻ Same {m} as the day before</button>
              ))}
            </div>
          )}
          {quick.length > 0 && (
            <div className="chips">
              {quick.map((f) => <button key={f.id} className="chip" onClick={() => copy([f], f.name)}>+ {f.name}{Number(f.qty) !== 1 ? ` × ${Number(f.qty)}` : ''}</button>)}
            </div>
          )}
        </div>
      )}

      <div className="between"><b>Meals · {niceDay(day)}</b><button className="chip" onClick={() => setEdit({ meal: 'snack', qty: 1 })}>+ Add</button></div>
      <div className="card list" style={{ padding: '2px 14px' }}>
        {MEALS.map((meal) => rows.filter((f) => f.meal === meal).map((f) => (
          <button key={f.id} className="it" onClick={() => setEdit(f)}>
            <div className="grow"><div style={{ fontWeight: 600 }}>{f.name}{Number(f.qty) !== 1 ? ` × ${Number(f.qty)}` : ''}{f.grams != null && <span className="dim" style={{ fontWeight: 400 }}> · {Number(f.grams)} g</span>}</div>
              <div className="small dim">{meal} · {Math.round(f.calories)} kcal · {f.from_my_foods ? 'My Foods' : f.source === 'manual' ? 'manual' : 'AI estimate'}</div></div>
            <b style={{ color: 'var(--teal)' }}>{Math.round(f.protein)}g</b>
          </button>
        )))}
        {!inWindow && older == null && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>Loading…</div>}
        {!rows.length && (inWindow || older) && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>Nothing eaten {day === today ? 'yet today' : 'on this day'}</div>}
      </div>
      {edit && <EditFood row={edit} day={day} onClose={() => setEdit(null)} onSaved={changed} />}
      <Fab onClick={() => setEdit({ meal: guessMeal(), qty: 1 })} />
    </div>
  );
}

export function EditFood({ row, day, onClose, onSaved }: { row: any; day: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const { data, toast } = useApp();
  const [f, setF] = useState<any>({ name: row.name ?? '', qty: String(Number(row.qty ?? 1)), grams: row.grams == null ? '' : String(Number(row.grams)), meal: row.meal ?? 'snack', ...Object.fromEntries(NUT.map((k) => [k, row[k] == null ? '' : String(Number(row[k]))])) });
  // Values for a quantity of 1, so changing the quantity changes the nutrients too.
  const perOne = (v: any) => Object.fromEntries(NUT.map((k) => [k, v[k] === '' ? null : Number(v[k]) / (Number(v.qty) || 1)]));
  const [unit, setUnit] = useState<Record<string, number | null>>(() => perOne(f));
  const gramsOne = (v: any) => (Number(v.grams) > 0 ? Number(v.grams) / (Number(v.qty) || 1) : null);
  const [gOne, setGOne] = useState<number | null>(() => gramsOne(f));
  // Grams typed when the weight was not known only say what the values are for; once the box is left, new grams scale them.
  const gKnown = useRef(gOne != null);
  const [asking, setAsking] = useState(false);
  const [bone, setBone] = useState<string | null>(null);
  const empty = NUT.every((k) => f[k] === '');

  // Grams and nutrients are kept for a quantity of 1, so clearing a box and typing again still works out right.
  // A new quantity changes the grams and nutrients with it; new grams change the nutrients.
  const setQty = (v: string) => {
    const q = Number(v);
    if (!(q > 0)) return setF({ ...f, qty: v });
    setF({ ...f, qty: v, ...(gOne ? { grams: String(r1(gOne * q)) } : {}), ...Object.fromEntries(NUT.map((k) => [k, unit[k] == null ? f[k] : String(r1(unit[k]! * q))])) });
  };
  const setGrams = (v: string) => {
    const g = Number(v), q = Number(f.qty) || 1;
    if (!(g > 0)) return setF({ ...f, grams: v });
    setGOne(g / q);
    if (!gOne || !gKnown.current) return setF({ ...f, grams: v });
    const next = Object.fromEntries(NUT.map((k) => [k, unit[k] == null ? null : (unit[k]! * g) / q / gOne]));
    setUnit(next);
    setF({ ...f, grams: v, ...Object.fromEntries(NUT.map((k) => [k, next[k] == null ? f[k] : String(r1(next[k]! * q))])) });
  };
  const setNut = (k: string, v: string) => {
    setF({ ...f, [k]: v });
    setUnit({ ...unit, [k]: v === '' ? null : Number(v) / (Number(f.qty) || 1) });
  };
  const pickMine = (id: number) => {
    const m = data.myFoods.find((x) => x.id === id);
    if (!m) return;
    const q = Number(f.qty) || 1;
    // A saved food is one serving; its weight is not known.
    const next = { ...f, name: m.name, grams: '', ...Object.fromEntries(NUT.map((k) => [k, String(r1(Number(m[k]) * q))])) };
    setF(next);
    setUnit(Object.fromEntries(NUT.map((k) => [k, Number(m[k])])));
    setGOne(null);
    gKnown.current = false;
  };

  // The AI fills the nutrients for what was typed; the user can still change them.
  async function askAI() {
    setAsking(true);
    try {
      const r = await api<Record<string, any>>('food-estimate', 'POST', { name: f.name.trim(), qty: Number(f.qty) || 1, grams: Number(f.grams) || null });
      const next = { ...f, ...(r.grams ? { grams: String(r.grams) } : {}), ...Object.fromEntries(NUT.map((k) => [k, String(r[k] ?? 0)])) };
      setF(next);
      setUnit(perOne(next));
      setGOne(gramsOne(next));
      gKnown.current = gramsOne(next) != null;
      setBone([r.bone, r.note].filter(Boolean).join(' ') || null);
      return next;
    } catch (e: any) { toast(e.message); return null; } finally { setAsking(false); }
  }
  async function save() {
    const v = empty ? await askAI() : f;
    if (!v) return;
    const body = { ...v, qty: Number(v.qty) || 1, grams: Number(v.grams) > 0 ? Number(v.grams) : null, ...(row.id ? {} : { eaten_on: day }), ...Object.fromEntries(NUT.map((k) => [k, Number(v[k]) || 0])) };
    try { await api(row.id ? `foods/${row.id}` : 'foods', row.id ? 'PATCH' : 'POST', body); onClose(); await onSaved(); } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`foods/${row.id}`, 'DELETE'); onClose(); await onSaved(); }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? 'Edit food' : 'Add food'}</h2>
      {!row.id && data.myFoods.length > 0 && (
        <label>From My Foods<select value="" onChange={(e) => pickMine(Number(e.target.value))}>
          <option value="">Pick one (optional)</option>{data.myFoods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      )}
      <label>Food<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="grid2">
        <label>Quantity<input inputMode="decimal" value={f.qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <label>Grams<input inputMode="decimal" value={f.grams} placeholder="AI fills" onChange={(e) => setGrams(e.target.value.replace(/[^\d.]/g, ''))} onBlur={() => { if (gOne) gKnown.current = true; }} /></label>
      </div>
      <label>Meal<select value={f.meal} onChange={(e) => setF({ ...f, meal: e.target.value })}>{MEALS.map((m) => <option key={m}>{m}</option>)}</select></label>
      <button className="ghost" onClick={askAI} disabled={!f.name.trim() || asking}>{asking ? 'Asking the AI…' : empty ? 'Fill nutrition with AI' : 'Ask the AI again'}</button>
      {bone && <div className="small" style={{ color: 'var(--teal)' }}>{bone}</div>}
      <div className="grid2">{NUT.map((k) => <label key={k}>{k} {k === 'calories' ? '(kcal)' : '(g)'}<input inputMode="decimal" value={f[k]} placeholder="AI fills" onChange={(e) => setNut(k, e.target.value.replace(/[^\d.]/g, ''))} /></label>)}</div>
      <div className="small dim">Type the food and amount, e.g. "200 g beef ribs" or "2 roti". Leave the numbers empty and the AI fills them when you save (1 AI call). You can change them. Values are totals for the whole amount: change the grams or quantity and they change with it.</div>
      <button onClick={save} disabled={!f.name.trim() || asking}>{asking ? 'Asking the AI…' : 'Save'}</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete</button>}
    </Sheet>
  );
}

function MyFoods({ onBack }: { onBack: () => void }) {
  const { data, reload, toast } = useApp();
  const [edit, setEdit] = useState<any | null>(null);
  const [f, setF] = useState<any>({});
  const open = (row: any) => { setEdit(row); setF({ name: row.name ?? '', ...Object.fromEntries(NUT.map((k) => [k, row[k] ?? ''])) }); };
  async function save() {
    const body = { name: f.name.trim(), ...Object.fromEntries(NUT.map((k) => [k, Number(f[k]) || 0])) };
    try { await api(edit.id ? `my_foods/${edit.id}` : 'my_foods', edit.id ? 'PATCH' : 'POST', body); setEdit(null); await reload(); } catch (e: any) { toast(e.message); }
  }
  async function del() { await api(`my_foods/${edit.id}`, 'DELETE'); setEdit(null); await reload(); }
  return (
    <div className="page">
      <div className="row"><button className="link" aria-label="Back" onClick={onBack}>‹ Back</button><h1>My Foods</h1></div>
      <div className="s13 dim">Your exact values for foods you eat often, for one serving. When you say this food, these values are used instead of the AI estimate.</div>
      <div className="card list" style={{ padding: '2px 14px' }}>
        {data.myFoods.map((m) => (
          <button key={m.id} className="it" onClick={() => open(m)}>
            <span className="grow">{m.name}</span><span className="s13 dim">{Math.round(m.protein)}g · {Math.round(m.calories)} kcal</span>
          </button>
        ))}
        {!data.myFoods.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>None yet. Example: "Whey scoop" = 24g protein, 120 kcal.</div>}
      </div>
      <button className="ghost" onClick={() => open({})}>+ Add my food</button>
      {edit && (
        <Sheet onClose={() => setEdit(null)}>
          <h2>{edit.id ? 'Edit' : 'New'} food (one serving)</h2>
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <div className="grid2">{NUT.map((k) => <label key={k}>{k} {k === 'calories' ? '(kcal)' : '(g)'}<input inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}</div>
          <button onClick={save} disabled={!f.name?.trim()}>Save</button>
          {edit.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete</button>}
        </Sheet>
      )}
    </div>
  );
}
