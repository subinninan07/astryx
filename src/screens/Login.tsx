import { useEffect, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { api, session } from '../api';
import { Icon, Logo } from '../ui';

const LAST_USER = 'astryx_last_user';

export default function Login({ onDone }: { onDone: () => void }) {
  const [needsAdmin, setNeedsAdmin] = useState(false);
  const [username, setUsername] = useState(localStorage.getItem(LAST_USER) ?? '');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ needsAdmin: boolean }>('bootstrap').then((r) => setNeedsAdmin(r.needsAdmin)).catch((e) => setErr(e.message));
  }, []);

  const finish = (token: string, name: string) => {
    session.set(token);
    localStorage.setItem(LAST_USER, name);
    onDone();
  };

  const withPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (needsAdmin && pin !== pin2) return setErr('The two PINs do not match');
    setBusy(true);
    try {
      const r = await api<{ token: string }>(needsAdmin ? 'register-admin' : 'login', 'POST', { username: username.trim(), pin });
      finish(r.token, username.trim());
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const withFaceId = async () => {
    setErr(''); setBusy(true);
    try {
      const { options, cid } = await api('passkey/login-options', 'POST');
      const response = await startAuthentication({ optionsJSON: options });
      const r = await api<{ token: string; username: string }>('passkey/login-verify', 'POST', { cid, response });
      finish(r.token, r.username);
    } catch (e: any) { setErr(e.name === 'NotAllowedError' ? 'Face ID was cancelled' : e.message); } finally { setBusy(false); }
  };

  const pinInput = (value: string, set: (v: string) => void, label: string) => (
    <label>{label}
      <input value={value} onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" type="password" autoComplete={needsAdmin ? 'new-password' : 'current-password'} style={{ letterSpacing: 12, fontSize: 22 }} />
    </label>
  );

  return (
    <div className="page" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 70px)', gap: 18 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <div style={{ width: 88, height: 88, borderRadius: 24, background: '#17181A', border: '1px solid var(--line2)', display: 'grid', placeItems: 'center' }}><Logo size={58} /></div>
        <h1 style={{ fontSize: 36 }}>Astryx</h1>
        <div className="dim">Every rupee, every bite, every diecast.</div>
      </div>

      {needsAdmin ? (
        <div className="card s13">First time here. Create the <b>admin</b> account. You will add your friends later from Admin. Keep your PIN safe: only an admin can reset a PIN.</div>
      ) : (
        <>
          <button onClick={withFaceId} disabled={busy} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <Icon name="face" /> Log in with Face ID
          </button>
          <div className="row small dim"><span className="grow" style={{ height: 1, background: 'var(--line)' }} />or use your PIN<span className="grow" style={{ height: 1, background: 'var(--line)' }} /></div>
        </>
      )}

      <form onSubmit={withPin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoComplete="username" /></label>
        {pinInput(pin, setPin, needsAdmin ? 'Choose a 4-digit PIN' : 'PIN')}
        {needsAdmin && pinInput(pin2, setPin2, 'Type the PIN again')}
        {err && <div className="err">{err}</div>}
        <button className={needsAdmin ? '' : 'ghost'} disabled={busy || pin.length !== 4 || !username.trim() || (needsAdmin && pin2.length !== 4)}>
          {needsAdmin ? 'Create admin account' : 'Log in with PIN'}
        </button>
      </form>
      {!needsAdmin && <div className="small dim" style={{ textAlign: 'center' }}>First time? Log in with your PIN, then turn on Face ID in Settings.<br />New here? Ask the admin for an account.</div>}
    </div>
  );
}
