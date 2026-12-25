import { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api, clockIST, download, session, todayIST } from '../api';
import { SECTION_LABELS } from './Admin';
import { useApp } from '../App';
import { Icon, Sheet } from '../ui';

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

function keyBytes(b64: string) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export default function Settings({ onLogout }: { onLogout: () => void }) {
  const { me, go, reload, toast } = useApp();
  const [key, setKey] = useState('');
  const [pinOpen, setPinOpen] = useState(false);
  const canPush = 'serviceWorker' in navigator && 'PushManager' in window && standalone();

  async function faceId() {
    try {
      const opts = await api('passkey/register-options', 'POST');
      const res = await startRegistration({ optionsJSON: opts });
      await api('passkey/register-verify', 'POST', res);
      toast('Face ID is on. Next time, tap "Log in with Face ID".');
      await reload();
    } catch (e: any) { toast(e.name === 'NotAllowedError' ? 'Face ID was cancelled' : e.name === 'InvalidStateError' ? 'Face ID is already on for this phone' : e.message); }
  }
  async function faceIdOff() {
    if (!confirm('Turn off Face ID login for this account on all devices? Your PIN keeps working.')) return;
    await api('passkeys', 'DELETE');
    toast('Face ID is off. You can also remove the saved passkey in iPhone Settings → Passwords.');
    await reload();
  }
  async function newKey() {
    if (!confirm('Make a new Shortcut key? The old one stops working.')) return;
    const r = await api<{ key: string }>('voice-key', 'POST');
    setKey(r.key);
  }
  async function pushOn() {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Notifications are blocked. Turn them on in iPhone Settings → Notifications → Astryx.');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(me.pushKey!) });
    await api('push/subscribe', 'POST', { sub: sub.toJSON() });
    toast('Reminders are on');
    await reload();
  }
  async function pushOff() {
    const sub = canPush ? await (await navigator.serviceWorker.ready).pushManager.getSubscription() : null;
    await api('push/unsubscribe', 'POST', { endpoint: sub?.endpoint });
    await sub?.unsubscribe();
    toast('Reminders are off');
    await reload();
  }
  async function redoSetup() { await api('me', 'PATCH', { setup_done: false }); await reload(); }

  return (
    <div className="page">
      <div className="row"><button className="link" aria-label="Back" onClick={() => go('home')}><Icon name="back" /></button><h1>Settings</h1></div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>Face ID and PIN</b>
        <div className="s13 dim">{me.hasFaceId ? 'Face ID is on. Tap "Log in with Face ID" on the login screen; no username needed.' : 'Log in with Face ID instead of your PIN. Your PIN stays as a backup.'}</div>
        <button className={me.hasFaceId ? 'ghost' : ''} onClick={faceId}>{me.hasFaceId ? 'Add this phone again' : 'Turn on Face ID'}</button>
        {me.hasFaceId && <button className="link" onClick={faceIdOff}>Turn off Face ID</button>}
        <button className="ghost" onClick={() => setPinOpen(true)}>Change PIN</button>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>Voice (Back Tap Shortcut)</b>
        <div className="s13 dim">Your personal key for the iPhone Shortcut. It is shown only once.</div>
        {key ? (
          <>
            <input readOnly value={key} onFocus={(e) => e.target.select()} />
            <button onClick={() => navigator.clipboard.writeText(key).then(() => toast('Key copied'))}>1. Copy key</button>
            {me.shortcutLink ? (
              <ol className="s13" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
                <li>Key copied with the button above.</li>
                <li><a href={me.shortcutLink} target="_blank" rel="noreferrer">Open the Astryx Shortcut</a> → <b>Add Shortcut</b>. When it asks for your key, paste it.</li>
                <li>iPhone Settings → Accessibility → Touch → <b>Back Tap</b> → Double Tap → <b>Astryx</b>.</li>
              </ol>
            ) : (
              <ol className="s13" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
                <li>Open the <b>Shortcuts</b> app → <b>+</b> → name it <b>Astryx</b>.</li>
                <li>Add <b>Record Audio</b>: Start Recording <b>Immediately</b>, Finish Recording <b>On Tap</b>.</li>
                <li>Add <b>Get Contents of URL</b>: URL <code>{location.origin}/api/voice-note</code>, Method <b>POST</b>, Header <code>x-voice-key</code> = your key, Request Body <b>File</b> = Recorded Audio.</li>
                <li>Add <b>Show Notification</b> with Contents of URL.</li>
                <li>iPhone Settings → Accessibility → Touch → <b>Back Tap</b> → Double Tap → <b>Astryx</b>.</li>
                <li>Speak in any language, even mixed, then tap stop. English only and a bit faster: use <b>Dictate Text</b> instead, URL <code>{location.origin}/api/voice</code>, Request Body <b>JSON</b> with <code>text</code> = Dictated Text.</li>
              </ol>
            )}
          </>
        ) : (
          <button className="ghost" onClick={newKey}>Get Shortcut key</button>
        )}
        <div className="small dim">Said something wrong? Open History and tap Undo. What you say (the recording, or the text with Dictate Text) is sent to Google Gemini to understand it, or to Groq when Gemini is busy. On their free plans they may use it to improve their products.</div>
      </div>

      {me.user.sections.includes('gym') && <GymCheckIn />}

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>Reminders</b>
        <div className="s13 dim">A notification at 9 AM on the day a bill is due, 1 hour after your gym time if you haven't answered, and at 9 PM if expenses need an account or an amount.</div>
        {!me.pushKey ? (
          <div className="s13 dim">{me.user.is_admin ? 'Not set up yet: add the VAPID keys in Netlify (see README).' : 'Not set up yet. Ask the admin.'}</div>
        ) : !canPush ? (
          <div className="s13 dim">Add Astryx to your Home Screen (Safari → Share → Add to Home Screen) and open it from there to turn on reminders.</div>
        ) : me.hasPush ? (
          <div className="row">
            <button className="ghost grow" onClick={() => api('push/test', 'POST').then(() => toast('Test sent'))}>Send a test</button>
            <button className="ghost grow" onClick={pushOff}>Turn off</button>
          </div>
        ) : <button onClick={pushOn}>Turn on reminders</button>}
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>Your data</b>
        <div className="s13 dim">Keep a copy on your phone. The backup has everything except photos.</div>
        <button className="ghost" onClick={() => download('backup', `astryx-backup-${todayIST()}.json`)}>Download all my data</button>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>Accounts, goals and gym days</b>
        <div className="s13 dim">Run the setup again to change your bank accounts and cards, goals or gym time. You have: {me.user.sections.map((s) => SECTION_LABELS[s] ?? s).join(', ')}. The admin turns sections on or off.</div>
        <button className="ghost" onClick={redoSetup}>Change setup</button>
      </div>

      <div className="card s13 dim">AI calls today: {me.callsToday} of {me.callLimit}. Resets at {me.resetsAt} IST. Manual entry always works.</div>

      {me.user.is_admin && <button className="ghost" onClick={() => go('admin')}>Admin</button>}
      <button className="link" style={{ color: 'var(--bad)' }} onClick={onLogout}>Log out</button>
      {pinOpen && <ChangePin onClose={() => setPinOpen(false)} />}
    </div>
  );
}

function GymCheckIn() {
  const { me, reload, toast } = useApp();
  const [open, setOpen] = useState(false);
  const copy = (link: string, what: string) => navigator.clipboard.writeText(link).then(() => toast(`${what} link copied`));
  async function newLinks() {
    if (!confirm('Make new gym links? The old ones stop working, so you must paste the new ones in both automations.')) return;
    await api('gym-links', 'POST');
    await reload();
    toast('New links made. Paste them in your automations.');
  }
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <b>Gym check-in by location</b>
      <div className="s13 dim">Your iPhone marks the gym by itself when you stay {me.gymMinutes} min or more. No voice, no tapping.</div>
      {me.gymArrivedAt && <div className="s13" style={{ color: 'var(--orange)' }}>At the gym since {clockIST(me.gymArrivedAt)}</div>}
      {open ? (
        <>
          <ol className="s13" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            <li>Tap <b>Copy arrive link</b> below.</li>
            <li>Open the <b>Shortcuts</b> app → <b>Automation</b> → <b>+</b> → <b>Arrive</b>. Choose your gym on the map and make the circle small. Pick <b>Run Immediately</b> → <b>Next</b>.</li>
            <li><b>New Blank Automation</b> → add <b>Get Contents of URL</b> → paste the link as the URL → <b>Done</b>.</li>
            <li>Do the same with <b>Leave</b> and the leave link.</li>
          </ol>
          <div className="row">
            <button className="grow" onClick={() => copy(me.gymLinks.arrive, 'Arrive')}>Copy arrive link</button>
            <button className="grow" onClick={() => copy(me.gymLinks.leave, 'Leave')}>Copy leave link</button>
          </div>
          <div className="small dim">Paste them only into the Shortcuts app on this phone; don't send them in a chat. Anyone with them can mark your gym days. If one gets shared, make new links.</div>
          <button className="link" onClick={newLinks}>Make new links</button>
        </>
      ) : (
        <button className="ghost" onClick={() => setOpen(true)}>Set up</button>
      )}
    </div>
  );
}

function ChangePin({ onClose }: { onClose: () => void }) {
  const { toast } = useApp();
  const [old, setOld] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const digits = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/\D/g, '').slice(0, 4));
  async function save() {
    setErr('');
    if (pin !== pin2) return setErr('The new PINs do not match');
    try {
      const r = await api<{ token: string }>('pin', 'POST', { old, pin });
      session.set(r.token);
      toast('PIN changed. Other phones are logged out.');
      onClose();
    } catch (e: any) { setErr(e.message); }
  }
  return (
    <Sheet onClose={onClose}>
      <h2>Change PIN</h2>
      <label>Current PIN<input type="password" inputMode="numeric" value={old} onChange={digits(setOld)} /></label>
      <label>New PIN<input type="password" inputMode="numeric" value={pin} onChange={digits(setPin)} /></label>
      <label>New PIN again<input type="password" inputMode="numeric" value={pin2} onChange={digits(setPin2)} /></label>
      {err && <div className="err">{err}</div>}
      <button onClick={save} disabled={old.length !== 4 || pin.length !== 4 || pin2.length !== 4}>Save</button>
    </Sheet>
  );
}
