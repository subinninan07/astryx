import { useEffect, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Bar, Icon, Sheet } from '../ui';

type Limits = { perUserDaily: number; totalDaily: number; perMinute: number; maxUsers: number; gymMinutes: number };
type AUser = {
  id: number; username: string; is_admin: boolean; paused: boolean; daily_limit: number | null; calls: number; locked: boolean; sections: string[];
  one_ai: number; calls7: number; calls30: number; entries7: number; last_seen: string | null; last_entry: string | null;
  m_expenses: number; m_foods: number; m_cars: number; m_gym: number;
};

type Said = { perDay: number; leftToday?: number | null; tokensPerMinute?: number | null; at: string } | null;
type Svc = { on: boolean; today: number; month: number; said: Said };
type Services = {
  gemini: Svc; groq: Svc; whisper: Svc; photos: { today: number; month: number };
  amazon: { on: boolean; today: number; month: number; account: { perMonth: number | null; used: number | null; left: number | null; plan: string | null; error?: string } | null; last: { ok: boolean; error: string | null; at: string } | null };
};
type Day = { user_id: number; day: string; calls: number; photos: number };
const n0 = (v: number | null | undefined) => (v == null ? '?' : v.toLocaleString('en-IN'));
const dayName = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

function ago(t: string | null) {
  if (!t) return 'never';
  const min = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  if (min < 2) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
const MONTH_COUNTS: [string, keyof AUser, string, string][] = [['expenses', 'm_expenses', 'expense', 'expenses'], ['food', 'm_foods', 'food', 'foods'], ['diecast', 'm_cars', 'diecast', 'diecast'], ['gym', 'm_gym', 'gym day', 'gym days']];

export const SECTION_LABELS: Record<string, string> = { expenses: 'Money', bills: 'Bills', food: 'Food', gym: 'Gym', diecast: 'Diecast' };
const ALL_SECTIONS = Object.keys(SECTION_LABELS);

const LABELS: [keyof Limits, string][] = [
  ['perUserDaily', 'Default calls per user / day'],
  ['totalDaily', 'Total calls / day (all users)'],
  ['perMinute', 'Calls per minute'],
  ['maxUsers', 'Max users'],
  ['gymMinutes', 'Gym: shortest stay that counts (min)'],
];
const limitOk = (k: keyof Limits, v: string) => (k === 'gymMinutes' ? Number(v) >= 5 && Number(v) <= 240 : Number(v) >= 1);

export default function Admin() {
  const { go, toast, me } = useApp();
  const [d, setD] = useState<{ limits: Limits; users: AUser[]; total: number; shortcutLink: string; backup: { on: boolean; today: number }; services: Services; days: Day[] } | null>(null);
  const [lim, setLim] = useState<Record<keyof Limits, string> | null>(null);
  const [link, setLink] = useState('');
  const [user, setUser] = useState<AUser | null>(null);
  const [adding, setAdding] = useState(false);
  const load = () => api('admin').then((r) => {
    setD(r);
    setLim(Object.fromEntries(Object.entries(r.limits).map(([k, v]) => [k, String(v)])) as any);
    setLink(r.shortcutLink);
  }).catch((e) => toast(e.message));
  useEffect(() => { load(); }, []);
  if (!d || !lim) return <div className="page dim">Loading…</div>;

  const limOk = LABELS.every(([k]) => limitOk(k, lim[k]));
  const pct = (d.total / (d.limits.totalDaily || 1)) * 100;
  async function saveLimits() {
    await api('admin/limits', 'PATCH', Object.fromEntries(LABELS.map(([k]) => [k, Number(lim![k])])));
    toast('Limits saved'); load();
  }
  async function saveLink() { await api('admin/shortcut', 'PATCH', { link }); toast(link ? 'Shortcut link saved' : 'Shortcut link removed'); load(); }

  return (
    <div className="page">
      <div className="row"><button className="link" aria-label="Back" onClick={() => go('settings')}><Icon name="back" /></button><h1 className="grow">Admin</h1>
        <span className="tag" style={{ background: 'var(--orange)', color: '#0A0C18' }}>ADMIN ONLY</span></div>

      <div className={'card' + (pct >= 80 ? ' warn' : '')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="between s13"><b>AI calls today (all users)</b><span>{d.total} / {d.limits.totalDaily}</span></div>
        <Bar pct={pct} color={pct >= 100 ? 'var(--bad)' : pct >= 80 ? 'var(--orange)' : 'var(--teal)'} />
        <div className="small dim">{pct >= 80 ? `${Math.round(pct)}% used. Voice stops for everyone at the limit. ` : ''}Gemini free tier · resets at {me.resetsAt} IST · cost ₹0</div>
        <div className="small dim">
          {d.backup.on
            ? `Two-AI check is on: Gemini and Groq read every voice entry. Today ${d.backup.today} ${d.backup.today === 1 ? 'entry was' : 'entries were'} checked by one AI only (the other was busy).`
            : 'Two-AI check is off: only Gemini reads voice entries. Add GROQ_API_KEY in Netlify to turn on the Groq check (see README).'}
        </div>
      </div>

      <ServicesCard s={d.services} totalDaily={d.limits.totalDaily} />

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <span className="small dim">Limits</span>
        {LABELS.map(([k, label]) => (
          <div key={k} className="between"><span className="s13">{label}</span>
            <input inputMode="numeric" value={lim[k]} onChange={(e) => setLim({ ...lim, [k]: e.target.value.replace(/\D/g, '') })} style={{ width: 90, textAlign: 'center', borderColor: limitOk(k, lim[k]) ? undefined : 'var(--bad)' }} /></div>
        ))}
        <div className="small dim">Each limit must be 1 or more. Keep the total under Gemini's free daily limit (see AI Studio) and calls per minute under 15. A gym visit shorter than the gym minutes (5 to 240) is not counted.</div>
        <button onClick={saveLimits} disabled={!limOk}>Save limits</button>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <span className="small dim">Shortcut link for everyone</span>
        <div className="s13 dim">Build the Shortcut once with an Import Question for the key (see README), then Share → Copy iCloud Link and paste it here. Friends then set up voice with one tap.</div>
        <input placeholder="https://www.icloud.com/shortcuts/..." value={link} onChange={(e) => setLink(e.target.value)} autoCapitalize="none" />
        <button className="ghost" onClick={saveLink}>Save link</button>
      </div>

      <div className="card list" style={{ padding: '2px 14px' }}>
        <div className="between small dim" style={{ padding: '10px 0 4px' }}><span>Users · {d.users.length}</span><span>used today / limit</span></div>
        {d.users.map((u) => {
          const limit = u.paused ? 0 : u.daily_limit ?? d.limits.perUserDaily;
          return (
            <button key={u.id} className="it" style={{ color: u.paused ? 'var(--dim)' : 'var(--text)' }} onClick={() => setUser(u)}>
              <span className="grow"><b>{u.username}</b> {u.is_admin && <span className="small" style={{ color: 'var(--accent2)' }}>admin</span>}{u.paused && ' · paused'}{u.locked && <span className="small" style={{ color: 'var(--bad)' }}> · locked</span>} ›
                <span className="small dim" style={{ display: 'block', fontWeight: 400 }}>{u.sections.map((s) => SECTION_LABELS[s] ?? s).join(' · ')}</span>
                <span className="small dim" style={{ display: 'block', fontWeight: 400 }}>Last 7 days: {u.calls7} AI calls · opened {ago(u.last_seen)}</span></span>
              <span className="s13" style={{ color: Number(u.calls) >= limit && limit > 0 ? 'var(--bad)' : undefined }}>{u.calls} / {limit}</span>
              {u.daily_limit != null && <span className="small dim">custom</span>}
            </button>
          );
        })}
      </div>
      <button onClick={() => setAdding(true)}>+ Add user</button>
      {user && <UserSheet u={user} def={d.limits.perUserDaily} days={d.days.filter((x) => x.user_id === user.id)} resetsAt={me.resetsAt} self={user.id === me.user.id} onClose={() => { setUser(null); load(); }} />}
      {adding && <AddUser onClose={() => { setAdding(false); load(); }} />}
    </div>
  );
}

function SectionPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const flip = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="card" style={{ background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <b className="s13">What they can use</b>
      <div className="chips">{ALL_SECTIONS.map((id) => <button key={id} className={'chip' + (value.includes(id) ? ' on' : '')} onClick={() => flip(id)}>{value.includes(id) ? '✓ ' : ''}{SECTION_LABELS[id]}</button>)}</div>
      <div className="small dim">They see only these tabs, and voice works only for these. At least one.</div>
    </div>
  );
}

function UserSheet({ u, def, days, resetsAt, self, onClose }: { u: AUser; def: number; days: Day[]; resetsAt: string; self: boolean; onClose: () => void }) {
  const { toast, reload } = useApp();
  const [sections, setSections] = useState<string[]>(u.sections);
  const [custom, setCustom] = useState(u.daily_limit != null);
  const [limit, setLimit] = useState(u.daily_limit ?? def);
  const [paused, setPaused] = useState(u.paused);
  const [admin, setAdmin] = useState(u.is_admin);
  const [pin, setPin] = useState('');
  async function save() {
    try {
      await api(`admin/users/${u.id}`, 'PATCH', { daily_limit: custom ? limit : null, paused, is_admin: admin, sections, ...(pin ? { pin } : {}) });
      toast(pin ? 'Saved. The new PIN works now and old logins are ended.' : 'Saved'); onClose();
      if (self) await reload();
    } catch (e: any) { toast(e.message); }
  }
  async function unlock() { await api(`admin/users/${u.id}`, 'PATCH', { unlock: true }); toast(`${u.username} is unlocked`); onClose(); }
  async function remove() {
    if (prompt(`This deletes ${u.username} and all their data for good. Type their username to confirm.`) !== u.username) return;
    await api(`admin/users/${u.id}`, 'DELETE');
    toast(`${u.username} deleted`); onClose();
  }
  return (
    <Sheet onClose={onClose}>
      <h2>{u.username}</h2>
      <div className="card" style={{ background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b className="s13">Usage</b>
        <div className="between s13"><span className="dim">AI calls today</span><span>{u.calls} / {u.paused ? 0 : u.daily_limit ?? def}</span></div>
        {u.one_ai > 0 && <div className="between s13"><span className="dim">Checked by one AI only today</span><span>{u.one_ai}</span></div>}
        <div className="between s13"><span className="dim">AI calls, last 7 / 30 days</span><span>{u.calls7} / {u.calls30}</span></div>
        <div className="between s13"><span className="dim">Voice and typed entries, last 7 days</span><span>{u.entries7}</span></div>
        <div className="between s13"><span className="dim">Last opened the app</span><span>{ago(u.last_seen)}</span></div>
        <div className="between s13"><span className="dim">Last voice or typed entry</span><span>{ago(u.last_entry)}</span></div>
        {MONTH_COUNTS.some(([s]) => u.sections.includes(s)) && (
          <div className="small dim">This month: {MONTH_COUNTS.filter(([s]) => u.sections.includes(s)).map(([, k, one, many]) => `${u[k]} ${u[k] === 1 ? one : many}`).join(' · ')}</div>
        )}
      </div>
      <div className="card" style={{ background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="between"><b className="s13">Last 30 days</b><span className="small dim">limit {u.paused ? 0 : u.daily_limit ?? def} AI calls a day</span></div>
        {days.length
          ? days.map((x) => (
              <div key={x.day} className="between s13"><span className="dim">{dayName(x.day)}</span>
                <span>{x.calls} AI {x.calls === 1 ? 'call' : 'calls'}{x.photos > 0 && ` · ${x.photos} photo ${x.photos === 1 ? 'search' : 'searches'}`}</span></div>
            ))
          : <div className="small dim">Nothing in the last 30 days.</div>}
        <div className="small dim">Days with no use are left out. A day starts at {resetsAt} IST.</div>
      </div>
      <SectionPicker value={sections} onChange={setSections} />
      {u.locked && (
        <div className="card warn s13" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          Locked for 15 minutes after 5 wrong PINs.
          <button className="ghost" onClick={unlock}>Unlock now</button>
        </div>
      )}
      <div className="card" style={{ background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b className="s13">AI calls per day</b>
        <div className="grid2">
          <button className={'chip' + (!custom ? ' on' : '')} onClick={() => setCustom(false)}>Use default ({def})</button>
          <button className={'chip' + (custom ? ' on' : '')} onClick={() => setCustom(true)}>Custom limit</button>
        </div>
        {custom && (
          <div className="row">
            <button className="ghost" aria-label="Lower limit" onClick={() => setLimit(Math.max(0, limit - 5))}>−</button>
            <div className="grow" style={{ textAlign: 'center' }}><div className="num" style={{ fontSize: 30 }}>{limit}</div><div className="small dim">calls / day</div></div>
            <button className="ghost" aria-label="Raise limit" onClick={() => setLimit(limit + 5)}>+</button>
          </div>
        )}
        <div className="small dim">All users together still stop at the daily total.</div>
      </div>
      {!self && <label className="row" style={{ flexDirection: 'row', color: 'var(--text)', fontSize: 15 }}><span className="grow">Pause this user</span><input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} style={{ width: 22, height: 22 }} /></label>}
      {!self && <label className="row" style={{ flexDirection: 'row', color: 'var(--text)', fontSize: 15 }}><span className="grow">Make admin</span><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} style={{ width: 22, height: 22 }} /></label>}
      <label>Reset PIN (leave empty to keep). This logs them out everywhere.<input inputMode="numeric" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
      <button onClick={save} disabled={(pin.length > 0 && pin.length !== 4) || !sections.length}>Save</button>
      {!self && <button className="link" style={{ color: 'var(--bad)' }} onClick={remove}>Delete this user and all their data</button>}
    </Sheet>
  );
}

function AddUser({ onClose }: { onClose: () => void }) {
  const { toast } = useApp();
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [sections, setSections] = useState<string[]>(ALL_SECTIONS);
  async function save() {
    try { await api('admin/users', 'POST', { username: username.trim(), pin, sections }); toast('User added. Share the username and PIN with them; they can change the PIN in Settings.'); onClose(); }
    catch (e: any) { toast(e.message); }
  }
  return (
    <Sheet onClose={onClose}>
      <h2>Add user</h2>
      <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" /></label>
      <label>First PIN (4 digits)<input inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
      <SectionPicker value={sections} onChange={setSections} />
      <button onClick={save} disabled={!username.trim() || pin.length !== 4 || !sections.length}>Add user</button>
    </Sheet>
  );
}

// What each outside service was asked today and this month, the limits the service itself gave, and a button to test it.
function ServicesCard({ s, totalDaily }: { s: Services; totalDaily: number }) {
  const { toast } = useApp();
  const [result, setResult] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState('');
  async function test(which: 'gemini' | 'groq' | 'amazon') {
    setBusy(which);
    try {
      const r = await api(`admin/test/${which}`, 'POST');
      setResult((x) => ({ ...x, [which]: r.ok ? { ok: true, text: `Working · answered in ${(r.ms / 1000).toFixed(1)} s` } : { ok: false, text: `Not working · ${r.error}` } }));
    } catch (e: any) { toast(e.message); } finally { setBusy(''); }
  }
  const said = (x: Said, who: string, unit: string) =>
    x ? `${who} says: ${n0(x.perDay)} ${unit} a day${x.leftToday != null ? `, ${n0(x.leftToday)} left` : ''} (${ago(x.at)})` : null;
  const row = (key: 'gemini' | 'groq' | 'amazon' | null, title: string, use: string, lines: (string | null | false)[], on = true) => (
    <div key={title} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 0', borderTop: '1px solid var(--line)' }}>
      <div className="between"><b className="s13">{title}{!on && <span className="small" style={{ color: 'var(--bad)' }}> · not set up</span>}</b>
        {key && <button className="chip" disabled={busy !== ''} onClick={() => test(key)}>{busy === key ? 'Testing…' : 'Test'}</button>}</div>
      <div className="s13">{use}</div>
      {lines.filter(Boolean).map((l) => <div key={String(l)} className="small dim">{l}</div>)}
      {key && result[key] && <div className="small" style={{ color: result[key].ok ? 'var(--teal)' : 'var(--bad)' }}>{result[key].text}</div>}
    </div>
  );
  const acc = s.amazon.account;
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', paddingBottom: 4 }}>
      <span className="small dim" style={{ paddingBottom: 6 }}>Services (only you see this)</span>
      {row('gemini', 'Gemini (reads voice entries)', `${n0(s.gemini.today)} requests today · ${n0(s.gemini.month)} this month`, [
        said(s.gemini.said, 'Google', 'requests') ?? 'Google tells its free daily limit only when it is reached. See AI Studio → Usage.',
        `Your own cap: ${n0(totalDaily)} voice entries a day for everyone (Limits below).`,
      ], s.gemini.on)}
      {row('groq', 'Groq (second check)', `${n0(s.groq.today)} requests today · ${n0(s.groq.month)} this month`, [
        said(s.groq.said, 'Groq', 'requests') ?? 'Groq tells its limits with its first answer.',
        s.groq.said?.tokensPerMinute != null && `and ${n0(s.groq.said.tokensPerMinute)} tokens a minute`,
      ], s.groq.on)}
      {row(null, 'Groq Whisper (hears recordings)', `${n0(s.whisper.today)} recordings today · ${n0(s.whisper.month)} this month`, [
        said(s.whisper.said, 'Groq', 'requests'),
      ], s.whisper.on)}
      {row('amazon', 'Amazon India (diecast photos, via SerpApi)', `${n0(s.amazon.today)} searches today · ${n0(s.amazon.month)} this month`, [
        !s.amazon.on && 'Add SERPAPI_KEY in Netlify to search Amazon India. Until then photos come from the diecast wikis.',
        acc && !acc.error && `SerpApi says: ${n0(acc.used)} of ${n0(acc.perMonth)} searches used this month, ${n0(acc.left)} left${acc.plan ? ` (${acc.plan})` : ''}.`,
        !!acc?.error && `SerpApi did not answer: ${acc.error}`,
        s.amazon.last && !s.amazon.last.ok && `Last search (${ago(s.amazon.last.at)}): Amazon failed, so the wiki was used. ${s.amazon.last.error ?? ''}`,
      ], s.amazon.on)}
      {row(null, 'Diecast wikis (free, no limit)', `${n0(s.photos.today)} photo searches today · ${n0(s.photos.month)} this month`, ['Every photo search also asks the wiki.'])}
    </div>
  );
}
