import { useState } from 'react';
import { api, plural, rupee, sum } from '../api';
import { useApp } from '../App';
import { Fab, Icon, Sheet } from '../ui';

const KINDS = [['mainline', 'Mainline'], ['premium', 'Premium'], ['treasure_hunt', 'Treasure Hunt'], ['other', 'Other']];
const words = (s: string) => s.toLowerCase().replace(/hot ?wheels?/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter((w) => w.length > 1);
const score = (q: string, name: string) => { const w = words(q); const n = words(name).join(' '); return w.length ? w.filter((x) => n.includes(x)).length / w.length : 0; };

async function shrink(file: File): Promise<string> {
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

export default function Cars() {
  const { data } = useApp();
  const [tab, setTab] = useState<'have' | 'want'>('have');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const owned = data.cars.filter((c) => !c.wanted);
  const wish = data.cars.filter((c) => c.wanted);
  const searching = words(q).length > 0;
  const matches = searching ? owned.filter((c) => score(q, c.name) >= 0.5) : [];
  const wishMatches = searching ? wish.filter((c) => score(q, c.name) >= 0.5) : [];
  const count = (k: string) => owned.filter((c) => c.kind === k).length;
  const bought = owned.filter((c) => c.got_how === 'bought');
  const list = tab === 'have' ? owned : wish;

  return (
    <div className="page">
      <div className="between"><h1>Hot Wheels</h1><span className="s13 dim">{plural(owned.length, 'car')}</span></div>
      <input placeholder="Do I have it? Type a car name" value={q} onChange={(e) => setQ(e.target.value)} style={{ borderColor: 'var(--accent)' }} />
      {searching && (
        matches.length ? (
          <div className="card warn" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2 style={{ fontSize: 17 }}>You already have {matches.length}</h2>
            {matches.slice(0, 5).map((c) => (
              <button key={c.id} className="row" style={{ background: 'none', padding: 0, minHeight: 0, color: 'inherit', fontWeight: 400, textAlign: 'left' }} onClick={() => setEdit(c)}>
                {c.photo_url && <img className="thumb" src={c.photo_url} alt="" />}
                <span className="s13"><b style={{ color: 'var(--text)' }}>{c.name}</b> {[c.color, c.year, c.series].filter(Boolean).join(' · ')} · {c.got_how}</span>
              </button>
            ))}
          </div>
        ) : <div className="card s13" style={{ color: 'var(--teal)' }}>Not in your collection. Safe to buy.{wishMatches.length ? ' It is on your wishlist.' : ''}</div>
      )}
      <div className="grid4" style={{ gridTemplateColumns: 'repeat(3,minmax(0,1fr))', textAlign: 'center' }}>
        <div className="card"><div className="num" style={{ fontSize: 20 }}>{count('mainline')}</div><div className="small dim">Mainline</div></div>
        <div className="card"><div className="num" style={{ fontSize: 20 }}>{count('premium')}</div><div className="small dim">Premium</div></div>
        <div className="card"><div className="num" style={{ fontSize: 20, color: 'var(--orange)' }}>{count('treasure_hunt')}</div><div className="small dim">Treasure Hunt</div></div>
      </div>
      <div className="card between s13"><span className="dim">Bought {bought.length} · Gift {owned.filter((c) => c.got_how === 'gift').length}</span><span>Spent <b>{rupee(sum(bought, 'price'))}</b></span></div>

      <div className="chips">
        <button className={'chip' + (tab === 'have' ? ' on' : '')} onClick={() => setTab('have')}>Collection · {owned.length}</button>
        <button className={'chip' + (tab === 'want' ? ' on' : '')} onClick={() => setTab('want')}>Wishlist · {wish.length}</button>
      </div>
      <button className="ghost" onClick={() => setEdit(tab === 'have' ? { kind: 'mainline', got_how: 'bought' } : { kind: 'mainline', got_how: 'bought', wanted: true })}>
        {tab === 'have' ? '+ Add car' : '+ Add to wishlist'}
      </button>
      <div className="card list" style={{ padding: '2px 14px' }}>
        {list.map((c) => (
          <button key={c.id} className="it" onClick={() => setEdit(c)}>
            {c.photo_url ? <img className="thumb" src={c.photo_url} loading="lazy" alt="" /> : <span className="thumb" style={{ display: 'grid', placeItems: 'center', color: 'var(--line2)' }}><Icon name="car" size={20} /></span>}
            <div className="grow"><div style={{ fontWeight: 600 }}>{c.name}</div>
              <div className="small dim">{[KINDS.find((k) => k[0] === c.kind)?.[1], c.color, c.year, c.series].filter(Boolean).join(' · ')}</div></div>
            <span className="small" style={{ color: c.got_how === 'gift' ? 'var(--accent2)' : 'var(--dim)' }}>{c.wanted ? 'Want' : c.got_how === 'gift' ? 'Gift' : c.price ? rupee(c.price) : ''}</span>
          </button>
        ))}
        {!list.length && <div className="dim s13" style={{ padding: 16, textAlign: 'center' }}>{tab === 'have' ? 'No cars yet. Say "I bought Hot Wheels Red Bull for 799".' : 'Nothing yet. Say "Add the Nissan Skyline to my wishlist".'}</div>}
      </div>
      {edit && <EditCar row={edit} onClose={() => setEdit(null)} />}
      <Fab onClick={() => setEdit(tab === 'have' ? { kind: 'mainline', got_how: 'bought' } : { kind: 'mainline', got_how: 'bought', wanted: true })} />
    </div>
  );
}

export function EditCar({ row, onClose }: { row: any; onClose: () => void }) {
  const { reload, toast } = useApp();
  const [f, setF] = useState<any>({ name: row.name ?? '', series: row.series ?? '', year: row.year ?? '', color: row.color ?? '', kind: row.kind, got_how: row.got_how, gift_from: row.gift_from ?? '', price: row.price ?? '', wanted: !!row.wanted });
  const [photo, setPhoto] = useState<string | null>(row.photo_url ?? null);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF({ ...f, [k]: v });

  async function pick(file?: File) {
    if (!file) return;
    try {
      const data = await shrink(file);
      setPending(data);
      setPhoto(`data:image/jpeg;base64,${data}`);
    } catch (e: any) { toast(e.message); }
  }
  async function save() {
    setBusy(true);
    const body = { ...f, year: f.year ? Number(f.year) : null, price: !f.wanted && f.got_how === 'bought' && f.price !== '' ? Number(f.price) : null };
    try {
      const r = await api(row.id ? `cars/${row.id}` : 'cars', row.id ? 'PATCH' : 'POST', body);
      const id = row.id ?? r.id;
      if (pending) await api(`cars/${id}/photo`, 'PUT', { data: pending });
      onClose(); await reload();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }
  async function removePhoto() {
    if (row.id && row.photo_url && !pending) await api(`cars/${row.id}/photo`, 'DELETE');
    setPhoto(null); setPending(null);
    if (row.id) await reload();
  }
  async function del() {
    const alsoExpense = row.expense_id ? confirm(`Also delete its ${rupee(row.price)} expense? Tap Cancel to keep the expense.`) : false;
    await api(`cars/${row.id}${alsoExpense ? '?expense=1' : ''}`, 'DELETE');
    onClose(); await reload();
  }
  return (
    <Sheet onClose={onClose}>
      <h2>{row.id ? (f.wanted ? 'Wishlist car' : 'Edit car') : f.wanted ? 'Add to wishlist' : 'Add car'}</h2>
      {f.wanted && row.id && <button style={{ background: 'var(--teal)' }} onClick={() => setF({ ...f, wanted: false, got_how: 'bought' })}>I got it! Move to collection</button>}
      {photo && <img className="photo" src={photo} alt={f.name} />}
      <div className="row">
        <label className="grow" style={{ flexDirection: 'row' }}>
          <span className="chip" style={{ flex: 1, textAlign: 'center' }}>{photo ? 'Change photo' : '+ Add photo'}</span>
          <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => pick(e.target.files?.[0])} />
        </label>
        {photo && <button className="chip" onClick={removePhoto}>Remove photo</button>}
      </div>
      <label>Car name<input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
      <div className="grid2">
        <label>Series<input value={f.series} onChange={(e) => set('series', e.target.value)} /></label>
        <label>Year<input inputMode="numeric" value={f.year} onChange={(e) => set('year', e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
        <label>Color<input value={f.color} onChange={(e) => set('color', e.target.value)} /></label>
        <label>Type<select value={f.kind} onChange={(e) => set('kind', e.target.value)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      </div>
      {!f.wanted && (
        <>
          <div className="chips">{['bought', 'gift', 'other'].map((g) => <button key={g} className={'chip' + (f.got_how === g ? ' on' : '')} onClick={() => set('got_how', g)}>{g[0].toUpperCase() + g.slice(1)}</button>)}</div>
          {f.got_how === 'gift' && <label>Gift from<input value={f.gift_from} onChange={(e) => set('gift_from', e.target.value)} /></label>}
          {f.got_how === 'bought' && <label>Price (₹) — kept in step with its expense<input inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value.replace(/[^\d.]/g, ''))} /></label>}
          {row.expense_id && f.got_how !== 'bought' && <div className="small dim">Its expense will be removed, since it was not bought.</div>}
        </>
      )}
      <button onClick={save} disabled={!f.name.trim() || busy}>{busy ? 'Saving…' : 'Save'}</button>
      {row.id && <button className="link" style={{ color: 'var(--bad)' }} onClick={del}>Delete</button>}
    </Sheet>
  );
}
