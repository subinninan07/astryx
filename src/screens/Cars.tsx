import { useEffect, useRef, useState } from 'react';
import { api, apiBlob, rupee, sum } from '../api';
import { useApp } from '../App';
import { BRANDS, HW_SERIES } from '../diecast';
import { Fab, Icon, Sheet } from '../ui';

const words = (s: string) => s.toLowerCase().replace(/hot ?wheels?/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter((w) => w.length > 1);
const score = (q: string, name: string) => { const w = words(q); const n = words(name).join(' '); return w.length ? w.filter((x) => n.includes(x)).length / w.length : 0; };
// Only Hot Wheels cars have a series.
const seriesOf = (c: any) => ((c.brand ?? 'Hot Wheels') === 'Hot Wheels' ? c.series : null);
const isHunt = (c: any) => /treasure hunt/i.test(seriesOf(c) ?? '');

type Photo = { url: string; thumb?: string; sig?: string; tsig?: string; label: string; page: string; sure: boolean };
type Found = { photos: Photo[]; site: string | null; retry?: boolean };
type Fix = { name: string; series: string | null };

async function shrink(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('Could not read that photo')); img.src = url; });
    const s = Math.min(1, 900 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * s);
    c.height = Math.round(img.height * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

const searchQuery = (c: any) =>
  new URLSearchParams({ name: c.name ?? '', brand: c.brand ?? '', series: c.series ?? '', year: c.year ? String(c.year) : '', color: c.color ?? '' }).toString();
// A photo found online, made into the same small JPEG as an uploaded one. When its site refuses the full photo, the small copy is used.
const pull = (u: string, s?: string) => apiBlob(`photo-fetch?u=${encodeURIComponent(u)}${s ? `&s=${encodeURIComponent(s)}` : ''}`);
const online = async (p: Photo) => shrink(await pull(p.url, p.sig).catch((e) => (p.thumb ? pull(p.thumb, p.tsig) : Promise.reject(e))));

// Cars added by voice get a photo found by their checked name; the user can change it.
function useAutoPhotos() {
  const { data, reload } = useApp();
  const tried = useRef(new Set<number>());
  const [finding, setFinding] = useState<number[]>([]);
  useEffect(() => {
    const todo = data.cars.filter((c) => c.photo_wanted && !c.photo_url && !tried.current.has(c.id)).slice(0, 4);
    if (!todo.length) return;
    todo.forEach((c) => tried.current.add(c.id));
    (async () => {
      let changed = false;
      for (const c of todo) {
        setFinding((f) => [...f, c.id]);
        try {
          const r = await api<Found>(`photo-search?${searchQuery(c)}`);
          const p = r.photos.find((x) => x.sure);
          if (p) await api(`cars/${c.id}/photo`, 'PUT', { data: await online(p), source: p.page, auto: true });
          else if (!r.retry) await api(`cars/${c.id}`, 'PATCH', { photo_wanted: false });
          changed = true;
        } catch { /* tried again the next time the app opens */ }
        setFinding((f) => f.filter((x) => x !== c.id));
      }
      if (changed) await reload();
    })();
  }, [data.cars, reload]);
  return finding;
}

export default function Cars() {
  const { data } = useApp();
  const finding = useAutoPhotos();
  const [tab, setTab] = useState<'have' | 'want'>('have');
  const [brand, setBrand] = useState('');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const owned = data.cars.filter((c) => !c.wanted);
  const wish = data.cars.filter((c) => c.wanted);
  const searching = words(q).length > 0;
  const matches = searching ? owned.filter((c) => score(q, c.name) >= 0.5) : [];
  const wishMatches = searching ? wish.filter((c) => score(q, c.name) >= 0.5) : [];
  const bought = owned.filter((c) => c.got_how === 'bought');
  const base = tab === 'have' ? owned : wish;
  const brands = [...new Set(base.map((c) => c.brand || 'No brand'))].map((b) => ({ b, n: base.filter((c) => (c.brand || 'No brand') === b).length })).sort((x, y) => y.n - x.n);
  const list = brand ? base.filter((c) => (c.brand || 'No brand') === brand) : base;
  const fresh = () => (tab === 'have' ? { brand: 'Hot Wheels', got_how: 'bought' } : { brand: 'Hot Wheels', got_how: 'bought', wanted: true });

  return (
    <div className="page">
      <div className="between"><h1>Diecast</h1><span className="s13 dim">{owned.length} in collection</span></div>
      <input placeholder="Do I have it? Type a model name" value={q} onChange={(e) => setQ(e.target.value)} style={{ borderColor: 'var(--accent)' }} />
      {searching && (
        matches.length ? (
          <div className="card warn" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2 style={{ fontSize: 17 }}>You already have {matches.length}</h2>
            {matches.slice(0, 5).map((c) => (
              <button key={c.id} className="row" style={{ background: 'none', padding: 0, minHeight: 0, color: 'inherit', fontWeight: 400, textAlign: 'left' }} onClick={() => setEdit(c)}>
                {c.photo_url && <img className="thumb" src={c.photo_url} alt="" />}
                <span className="s13"><b style={{ color: 'var(--text)' }}>{c.name}</b> {[c.brand, seriesOf(c), c.color, c.year].filter(Boolean).join(' · ')} · {c.got_how}</span>
              </button>
            ))}
          </div>
        ) : <div className="card s13" style={{ color: 'var(--teal)' }}>Not in your collection. Safe to buy.{wishMatches.length ? ' It is on your wishlist.' : ''}</div>
      )}
      <div className="grid4" style={{ gridTemplateColumns: 'repeat(3,minmax(0,1fr))', textAlign: 'center' }}>
        <div className="card"><div className="num" style={{ fontSize: 20 }}>{owned.length}</div><div className="small dim">Models</div></div>
        <div className="card"><div className="num" style={{ fontSize: 20 }}>{new Set(owned.map((c) => c.brand || '')).size}</div><div className="small dim">Brands</div></div>
        <div className="card"><div className="num" style={{ fontSize: 20, color: 'var(--orange)' }}>{owned.filter(isHunt).length}</div><div className="small dim">Treasure Hunts</div></div>
      </div>
      <div className="card between s13"><span className="dim">Bought {bought.length} · Gift {owned.filter((c) => c.got_how === 'gift').length}</span><span>Spent <b>{rupee(sum(bought, 'price'))}</b></span></div>

      <div className="chips">
        <button className={'chip' + (tab === 'have' ? ' on' : '')} onClick={() => { setTab('have'); setBrand(''); }}>Collection · {owned.length}</button>
        <button className={'chip' + (tab === 'want' ? ' on' : '')} onClick={() => { setTab('want'); setBrand(''); }}>Wishlist · {wish.length}</button>
      </div>
      {brands.length > 1 && (
        <div className="chips scroll">
          <button className={'chip' + (!brand ? ' on' : '')} onClick={() => setBrand('')}>All</button>
          {brands.map(({ b, n }) => <button key={b} className={'chip' + (brand === b ? ' on' : '')} onClick={() => setBrand(b)}>{b} · {n}</button>)}
        </div>
      )}
      {list.length > 0 ? (
        <div className="gallery">
          {list.map((c) => (
            <button key={c.id} className="gcard" onClick={() => setEdit(c)}>
              {c.photo_url ? <img src={c.photo_url} loading="lazy" alt="" /> : <span className="gph">{finding.includes(c.id) ? <span className="small dim">Finding photo…</span> : <Icon name="car" size={34} />}</span>}
              {(c.wanted || c.got_how === 'gift' || c.price) && <span className="gbadge">{c.wanted ? 'Want' : c.got_how === 'gift' ? 'Gift' : rupee(c.price)}</span>}
              {isHunt(c) && <span className="gbadge hunt">{/super/i.test(seriesOf(c)) ? 'STH' : 'TH'}</span>}
              <span className="gtext"><b>{c.name}</b><span className="small dim">{[c.brand, seriesOf(c), c.year].filter(Boolean).join(' · ') || ' '}</span></span>
            </button>
          ))}
        </div>
      ) : (
        <div className="card dim s13" style={{ textAlign: 'center' }}>{tab === 'have' ? 'Nothing yet. Tap + to add one, or say "I bought Hot Wheels Red Bull for 799".' : 'Nothing yet. Say "Add the Nissan Skyline to my wishlist".'}</div>
      )}
      {edit && <EditCar row={edit} onClose={() => setEdit(null)} />}
      <Fab onClick={() => setEdit(fresh())} />
    </div>
  );
}

export function EditCar({ row, onClose }: { row: any; onClose: () => void }) {
  const { me, reload, toast } = useApp();
  const firstBrand = row.brand ?? 'Hot Wheels';
  const [f, setForm] = useState<any>({
    name: row.name ?? '', brand: firstBrand, series: row.series ?? '', year: row.year ?? '', color: row.color ?? '',
    got_how: row.got_how ?? 'bought', gift_from: row.gift_from ?? '', price: row.price ?? '', wanted: !!row.wanted, to_expense: !!row.to_expense,
  });
  // The form as it is now, kept in step with every change, so Save and the photo search send what is on screen,
  // and a spelling fix that lands while typing is not undone.
  const latest = useRef(f);
  const setF = (fn: (x: any) => any) => { latest.current = fn(latest.current); setForm(latest.current); };
  const [ownBrand, setOwnBrand] = useState(!BRANDS.includes(firstBrand));
  const [ownSeries, setOwnSeries] = useState(!!row.series && !HW_SERIES.includes(row.series));
  const [photo, setPhoto] = useState<string | null>(row.photo_url ?? null);
  const [pending, setPending] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [looking, setLooking] = useState(false);
  const [saved, setSaved] = useState<string | null>(row.photo_url ?? null);
  const turn = useRef(0);
  const [busy, setBusy] = useState(false);
  // The spelling fix, and the series set for a Hot Wheels car with none (dropped once the user picks a series).
  const [note, setNote] = useState<{ spell?: string; series?: string }>({});
  // One check per name typed; a saved car is not checked again unless its name changes.
  const fixes = useRef(new Map<string, Promise<Fix | null>>(row.id ? [[`${firstBrand}|${(row.name ?? '').trim()}`, Promise.resolve(null)]] : []));
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const hotWheels = !ownBrand && f.brand === 'Hot Wheels';
  const isHW = (x: any) => !ownBrand && x.brand === 'Hot Wheels';
  const merge = (x: any, r: Fix | null) => (r ? { ...x, name: r.name, series: x.series || (isHW(x) && r.series) || '' } : x);

  // The name's spelling is fixed, and a Hot Wheels car with no series gets the line it is most likely sold in.
  // The fix goes into the form once, when it arrives; changed back after that, it stays as the user set it.
  function fixName(): Promise<unknown> {
    const cur = latest.current;
    const name = cur.name.trim();
    if (!name) return Promise.resolve(null);
    const k = `${cur.brand}|${name}`;
    let p = fixes.current.get(k);
    if (!p) {
      p = api<Fix>('diecast-fix', 'POST', { name, brand: cur.brand.trim(), series: cur.series || null }).catch(() => null);
      fixes.current.set(k, p);
      p.then((r) => {
        if (!r) return;
        fixes.current.set(`${cur.brand}|${r.name}`, Promise.resolve(r));
        const now = latest.current;
        if (now.name.trim() !== name || now.brand !== cur.brand) return;
        const spell = r.name !== name ? `Spelling fixed: ${r.name}.` : '';
        const series = !now.series && isHW(now) && r.series ? `Series set to ${r.series}. Change it if yours is different.` : '';
        if (!spell && !series) return;
        setF((x: any) => (x.name.trim() === name && x.brand === cur.brand ? merge(x, r) : x));
        setNote({ spell, series });
      });
    }
    return p;
  }
  const missing = [hotWheels && !f.series.trim() && 'series', !f.year && 'year', !f.color.trim() && 'color'].filter(Boolean) as string[];
  const canExpense = me.user.sections.includes('expenses') && !f.wanted && f.got_how === 'bought';

  function pickBrand(v: string) {
    setOwnBrand(v === 'own');
    setOwnSeries(false);
    setNote((n) => ({ ...n, series: '' }));
    setF((x: any) => ({ ...x, brand: v === 'own' ? '' : v, series: '' }));
  }
  function pickSeries(v: string) {
    setOwnSeries(v === 'own');
    setNote((n) => ({ ...n, series: '' }));
    set('series', v === 'own' ? '' : v);
  }
  async function pick(file?: File) {
    if (!file) return;
    const t = ++turn.current;
    try {
      const data = await shrink(file);
      if (t !== turn.current) return;
      setPending(data);
      setSource(null);
      setFound(null);
      setPhoto(`data:image/jpeg;base64,${data}`);
    } catch (e: any) { toast(e.message); }
  }
  // Real photos found online from the details given; nothing is made up.
  async function findOnline() {
    setLooking(true);
    setChosen(null);
    try {
      await fixName();
      const cur = latest.current;
      const r = await api<Found>(`photo-search?${searchQuery({ ...cur, brand: cur.brand.trim() })}`);
      setFound(r);
      if (!r.photos.length) toast('No photos of this model found online. Upload your own.');
    } catch (e: any) { toast(e.message); } finally { setLooking(false); }
  }
  async function useFound() {
    const p = chosen == null ? null : found?.photos[chosen];
    if (!p) return;
    const t = ++turn.current;
    setLooking(true);
    try {
      const data = await online(p);
      if (t !== turn.current) return;
      setPending(data);
      setSource(p.page);
      setPhoto(`data:image/jpeg;base64,${data}`);
      setFound(null);
    } catch (e: any) { toast(e.message); } finally { setLooking(false); }
  }
  async function save() {
    setBusy(true);
    await fixName();
    const cur = latest.current;
    const price = !cur.wanted && cur.got_how === 'bought' && cur.price !== '' ? Number(cur.price) : null;
    const body = {
      ...cur, brand: cur.brand.trim() || null, series: isHW(cur) ? cur.series.trim() || null : null, year: cur.year ? Number(cur.year) : null, price,
      to_expense: canExpense && price != null && price > 0 && cur.to_expense,
    };
    try {
      const r = await api(row.id ? `cars/${row.id}` : 'cars', row.id ? 'PATCH' : 'POST', body);
      const id = row.id ?? r.id;
      if (pending) await api(`cars/${id}/photo`, 'PUT', { data: pending, source, auto: false });
      onClose(); await reload();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }
  async function removePhoto() {
    ++turn.current;
    if (row.id && saved) { await api(`cars/${row.id}/photo`, 'DELETE'); setSaved(null); }
    setPhoto(null); setPending(null); setSource(null);
    if (row.id) await reload();
  }
  async function del() {
    const alsoExpense = row.expense_id ? confirm(`Also delete its ${rupee(row.price)} expense? Tap Cancel to keep the expense.`) : false;
    await api(`cars/${row.id}${alsoExpense ? '?expense=1' : ''}`, 'DELETE');
    onClose(); await reload();
  }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? (f.wanted ? 'Wishlist model' : 'Edit diecast') : f.wanted ? 'Add to wishlist' : 'Add diecast'}</h2>
      {f.wanted && row.id && <button style={{ background: 'var(--teal)' }} onClick={() => setF((x: any) => ({ ...x, wanted: false, got_how: 'bought', to_expense: true }))}>I got it! Move to collection</button>}
      {photo && <img className="photo" src={photo} alt={f.name} />}
      {row.photo_auto && photo === row.photo_url && (
        <div className="small" style={{ color: 'var(--orange)' }}>This photo was found online from the details you gave. Not your car? Find another or upload your own.</div>
      )}
      <div className="row">
        <label className="grow" style={{ flexDirection: 'row' }}>
          <span className="chip" style={{ flex: 1, textAlign: 'center' }}>{photo ? 'Upload photo' : '+ Upload photo'}</span>
          <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => pick(e.target.files?.[0])} />
        </label>
        <button className="chip" style={{ flex: 1 }} disabled={!f.name.trim() || looking} onClick={findOnline}>{looking && !found ? 'Finding…' : 'Find photo online'}</button>
        {photo && <button className="chip" onClick={removePhoto}>Remove</button>}
      </div>
      {!photo && !found && f.name.trim() && missing.length > 0 && (
        <div className="small dim">Tip: add the {missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0]} below to find your exact car. It's optional.</div>
      )}
      {found && found.photos.length > 0 && (
        <div className="card" style={{ background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="small dim">Photos found online. Tap the one that matches yours.</div>
          <div className="pickgrid">
            {found.photos.map((p, i) => (
              <button key={p.url} className={'ppick' + (chosen === i ? ' on' : '')} onClick={() => setChosen(i)}>
                <img src={p.thumb ?? p.url} alt="" loading="lazy" referrerPolicy="no-referrer" />
                <span className="small">{p.label}</span>
              </button>
            ))}
          </div>
          <button disabled={chosen == null || looking} onClick={useFound}>{looking ? 'Getting the photo…' : 'Use this photo'}</button>
          <label style={{ flexDirection: 'row', justifyContent: 'center' }}>
            <span className="link">None of these? Upload your own</span>
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => pick(e.target.files?.[0])} />
          </label>
        </div>
      )}
      <label>Brand<select value={ownBrand ? 'own' : f.brand} onChange={(e) => pickBrand(e.target.value)}>
        {BRANDS.map((b) => <option key={b} value={b}>{b}</option>)}<option value="own">Other brand…</option></select></label>
      {ownBrand && <label>Brand name<input value={f.brand} placeholder="e.g. Greenlight" onChange={(e) => set('brand', e.target.value)} /></label>}
      <label>Model name<input value={f.name} placeholder="e.g. Nissan Skyline GT-R" onChange={(e) => { set('name', e.target.value); setNote({}); }} onBlur={() => fixName()} /></label>
      {(note.spell || note.series) && <div className="small" style={{ color: 'var(--teal)' }}>{[note.spell, note.series].filter(Boolean).join(' ')}</div>}
      {hotWheels ? (
        <label>Series<select value={ownSeries ? 'own' : f.series} onChange={(e) => pickSeries(e.target.value)}>
          <option value="">Not set</option>{HW_SERIES.map((s) => <option key={s} value={s}>{s}</option>)}<option value="own">Other series…</option></select></label>
      ) : null}
      {hotWheels && ownSeries && <label>Series name<input value={f.series} placeholder="e.g. Car Culture" onChange={(e) => set('series', e.target.value)} /></label>}
      <div className="grid2">
        <label>Year<input inputMode="numeric" value={f.year} onChange={(e) => set('year', e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
        <label>Color<input value={f.color} onChange={(e) => set('color', e.target.value)} /></label>
      </div>
      {!f.wanted && (
        <>
          <div className="chips">{['bought', 'gift', 'other'].map((g) => <button key={g} className={'chip' + (f.got_how === g ? ' on' : '')} onClick={() => set('got_how', g)}>{g[0].toUpperCase() + g.slice(1)}</button>)}</div>
          {f.got_how === 'gift' && <label>Gift from<input value={f.gift_from} onChange={(e) => set('gift_from', e.target.value)} /></label>}
          {f.got_how === 'bought' && <label>Price (₹)<input inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value.replace(/[^\d.]/g, ''))} /></label>}
          {canExpense && (
            <>
              <label className="check"><input type="checkbox" checked={f.to_expense} onChange={(e) => set('to_expense', e.target.checked)} /><span>Add to my expenses</span></label>
              <div className="small dim">{f.to_expense
                ? 'The price is added to your expenses, and changes with it.'
                : 'Leave it off for models you had before Astryx. The price still counts in your diecast total.'}</div>
            </>
          )}
          {row.expense_id && me.user.sections.includes('expenses') && !(canExpense && f.to_expense) &&<div className="small dim">Its expense will be removed.</div>}
        </>
      )}
      <button onClick={save} disabled={!f.name.trim() || (ownBrand && !f.brand.trim()) || busy}>{busy ? 'Saving…' : 'Save'}</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete</button>}
    </Sheet>
  );
}
