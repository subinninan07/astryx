import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, cache, session, todayIST, type Data, type Me } from './api';
import { Icon, Toast, type ToastAction } from './ui';
import Login from './screens/Login';
import Setup from './screens/Setup';
import Home from './screens/Home';
import Money from './screens/Money';
import Food from './screens/Food';
import Gym from './screens/Gym';
import Cars from './screens/Cars';
import Bills from './screens/Bills';
import History from './screens/History';
import Settings from './screens/Settings';
import Admin from './screens/Admin';
import Summary from './screens/Summary';
import AssignAccount from './screens/AssignAccount';

export type Screen = 'home' | 'money' | 'bills' | 'food' | 'gym' | 'cars' | 'history' | 'settings' | 'admin' | 'summary';

type Ctx = {
  me: Me; data: Data; month: string; setMonth: (m: string) => void; offline: boolean;
  reload: () => Promise<void>; toast: (t: string, action?: ToastAction) => void; go: (s: Screen) => void;
};
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

const TABS: { id: Screen; label: string; icon: string; section?: string }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'money', label: 'Money', icon: 'money', section: 'expenses' },
  { id: 'bills', label: 'Bills', icon: 'bell', section: 'bills' },
  { id: 'food', label: 'Food', icon: 'food', section: 'food' },
  { id: 'gym', label: 'Gym', icon: 'gym', section: 'gym' },
  { id: 'cars', label: 'Diecast', icon: 'car', section: 'diecast' },
];

const billInUrl = (href: string) => { const n = Number(new URL(href).searchParams.get('bill')); return Number.isInteger(n) && n > 0 ? n : null; };
// A notification about a checked entry opens History.
const historyInUrl = (href: string) => new URL(href).searchParams.get('open') === 'history';

export default function App() {
  const saved = session.get() ? cache.get() : null;
  const [loggedIn, setLoggedIn] = useState(!!session.get());
  const [me, setMe] = useState<Me | null>(saved?.me ?? null);
  const [data, setData] = useState<Data | null>(saved?.data ?? null);
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  // A tapped bill reminder opens the app at /?bill=<id>: that bill is shown, to mark it paid.
  const [openBill, setOpenBill] = useState<number | null>(() => billInUrl(location.href));
  const [screen, setScreen] = useState<Screen>(openBill ? 'bills' : historyInUrl(location.href) ? 'history' : 'home');
  const [msg, setMsg] = useState<{ text: string; action?: ToastAction } | null>(null);
  const [askAccounts, setAskAccounts] = useState(true);
  const [offline, setOffline] = useState(false);
  const [failed, setFailed] = useState('');
  const thisMonth = useRef(todayIST().slice(0, 7));

  const toast = useCallback((text: string, action?: ToastAction) => setMsg({ text, action }), []);
  const closeToast = useCallback(() => setMsg(null), []);

  const reload = useCallback(async () => {
    try {
      const [m, d] = await Promise.all([api<Me>('me'), api<Data>(`data?month=${month}`)]);
      setMe(m);
      setData(d);
      setOffline(false);
      setFailed('');
      cache.set({ me: m, data: d });
    } catch (e: any) {
      setOffline(true);
      setFailed(e.message);
      throw e;
    }
  }, [month]);

  useEffect(() => {
    // On failure the banner (saved data) or the error card (no saved data) explains it.
    if (loggedIn) reload().catch(() => {});
  }, [loggedIn, reload]);

  // A tapped notification may be about an entry the second AI just corrected, so the data is loaded again.
  const reloadNow = useRef(reload);
  reloadNow.current = reload;
  useEffect(() => {
    if (openBill || historyInUrl(location.href)) history.replaceState(null, '', '/');
    const f = (e: MessageEvent) => {
      if (typeof e.data?.open !== 'string') return;
      const href = new URL(e.data.open, location.origin).href;
      const id = billInUrl(href);
      if (id) { setOpenBill(id); setScreen('bills'); } else if (historyInUrl(href)) setScreen('history');
      reloadNow.current().catch(() => {});
    };
    navigator.serviceWorker?.addEventListener('message', f);
    return () => navigator.serviceWorker?.removeEventListener('message', f);
  }, []);

  // Any button that fails without its own message still tells the user.
  useEffect(() => {
    const f = (e: PromiseRejectionEvent) => { e.preventDefault(); toast(e.reason?.message ?? 'Something went wrong. Try again.'); };
    window.addEventListener('unhandledrejection', f);
    return () => window.removeEventListener('unhandledrejection', f);
  }, [toast]);

  // Coming back to the app: new month, fresh data (voice entries), and ask about accounts again.
  useEffect(() => {
    const f = () => {
      if (document.visibilityState !== 'visible' || !loggedIn) return;
      const cur = todayIST().slice(0, 7);
      if (cur !== thisMonth.current) {
        setMonth((m) => (m === thisMonth.current ? cur : m));
        thisMonth.current = cur;
      }
      setAskAccounts(true);
      reload().catch(() => {});
    };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [loggedIn, reload]);

  // While the app is open and in use, it checks every 10 seconds whether something was saved from outside it
  // (a voice entry run over the app, the gym check-in), and reloads when so.
  const stamp = useRef<string | undefined>(undefined);
  useEffect(() => { stamp.current = data?.stamp; }, [data]);
  useEffect(() => {
    if (!loggedIn) return;
    const IDLE = 10 * 60_000;
    let touched = Date.now(), busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== 'visible' || Date.now() - touched > IDLE) return;
      busy = true;
      try {
        const r = await api<{ stamp: string }>('stamp');
        // The stamp is kept only from data that loaded, so a failed reload is tried again at the next check.
        if (stamp.current !== undefined && r.stamp !== stamp.current) await reload();
      } catch { /* the next check tries again */ } finally { busy = false; }
    };
    const touch = () => {
      const idle = Date.now() - touched > IDLE;
      touched = Date.now();
      if (idle) check();
    };
    const id = setInterval(check, 10_000);
    window.addEventListener('focus', check);
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', check);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [loggedIn, reload]);

  const logout = () => { session.clear(); setLoggedIn(false); setMe(null); setData(null); setScreen('home'); };

  if (!loggedIn) return <Login onDone={() => setLoggedIn(true)} />;
  if (!me || !data) {
    return (
      <div className="page" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 80px)' }}>
        {failed ? (
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <b>Could not load Astryx</b>
            <span className="s13 dim">{failed}</span>
            <button onClick={() => reload().catch(() => {})}>Try again</button>
            <button className="link" onClick={logout}>Log out</button>
          </div>
        ) : <span className="dim">Loading…</span>}
      </div>
    );
  }
  if (!me.user.setup_done) return <Setup me={me} data={data} onDone={reload} />;

  const tabs = TABS.filter((t) => !t.section || me.user.sections.includes(t.section));
  const ctx: Ctx = { me, data, month, setMonth, offline, reload, toast, go: setScreen };
  const showAssign = askAccounts && !offline && me.user.sections.includes('expenses') && data.unassigned.length > 0 && data.accounts.length > 1;

  return (
    <AppCtx.Provider value={ctx}>
      {offline && <div className="small" style={{ background: 'var(--warnbg)', color: 'var(--warn)', textAlign: 'center', padding: 'calc(env(safe-area-inset-top) + 4px) 8px 4px' }}>Can't reach Astryx · showing saved data · <u onClick={() => reload().catch(() => {})}>retry</u></div>}
      {screen === 'home' && <Home />}
      {screen === 'money' && <Money />}
      {screen === 'bills' && <Bills open={openBill} onOpened={() => setOpenBill(null)} />}
      {screen === 'food' && <Food />}
      {screen === 'gym' && <Gym />}
      {screen === 'cars' && <Cars />}
      {screen === 'history' && <History />}
      {screen === 'summary' && <Summary />}
      {screen === 'settings' && <Settings onLogout={logout} />}
      {screen === 'admin' && <Admin />}
      <nav className="tabs">
        {tabs.map((t) => (
          <button key={t.id} className={screen === t.id ? 'on' : ''} onClick={() => setScreen(t.id)}>
            <Icon name={t.icon} />{t.label}
          </button>
        ))}
      </nav>
      {showAssign && <AssignAccount onClose={() => setAskAccounts(false)} />}
      {msg && <Toast text={msg.text} action={msg.action} onDone={closeToast} />}
    </AppCtx.Provider>
  );
}
