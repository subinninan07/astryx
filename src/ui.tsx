import { useEffect, useRef, useState, type ReactNode } from 'react';
import { addMonths, dow, monthName, todayIST } from './api';

export type ToastAction = { label: string; run: () => unknown };

// While a sheet is open the screen behind it stays still; it keeps its place for when the sheet closes.
let locks = 0;
function lockPage() {
  const root = document.getElementById('root');
  if (locks++ === 0 && root) root.style.overflowY = 'hidden';
  return () => { if (--locks === 0 && root) root.style.overflowY = ''; };
}

export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  // The ✕, tapping outside and Escape slide the sheet down first; Save and other buttons close it straight away.
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const shut = useRef(false);
  const close = () => {
    if (shut.current) return;
    shut.current = true;
    setClosing(true);
    timer.current = setTimeout(onClose, 190);
  };
  const latest = useRef(close);
  latest.current = close;
  const bg = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const unlock = lockPage();
    // Escape closes only the sheet on top, so a form under it is kept.
    const key = (e: KeyboardEvent) => {
      const all = document.querySelectorAll('.sheet-bg');
      if (e.key === 'Escape' && all[all.length - 1] === bg.current) latest.current();
    };
    window.addEventListener('keydown', key);
    return () => { clearTimeout(timer.current); window.removeEventListener('keydown', key); unlock(); };
  }, []);
  return (
    <div ref={bg} className={'sheet-bg' + (closing ? ' out' : '')} onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sheet-top">
          <div className="grab" />
          <button type="button" className="sheet-x" aria-label="Close" onClick={close}><Icon name="x" size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toast({ text, action, onDone }: { text: string; action?: ToastAction; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, action ? 8000 : 4500);
    return () => clearTimeout(t);
  }, [text, action, onDone]);
  return (
    <div className="toast" role="status">
      <span className="grow">{text}</span>
      {action && <button onClick={() => { onDone(); action.run(); }}>{action.label}</button>}
    </div>
  );
}

export function Bar({ pct, color = 'var(--accent)' }: { pct: number; color?: string }) {
  return <div className="bar"><div style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: color }} /></div>;
}

export function Ring({ pct, size = 96, color = 'var(--teal)', children }: { pct: number; size?: number; color?: string; children: ReactNode }) {
  const p = Math.min(100, Math.max(0, pct));
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: `conic-gradient(${color} 0 ${p}%, var(--line) ${p}% 100%)`, display: 'grid', placeItems: 'center' }}>
      <div style={{ width: size - 18, height: size - 18, borderRadius: '50%', background: 'var(--card)', display: 'grid', placeItems: 'center', textAlign: 'center' }}>{children}</div>
    </div>
  );
}

export function Fab({ onClick }: { onClick: () => void }) {
  return <button className="fab" aria-label="Add" onClick={onClick}><Icon name="plus" size={26} /></button>;
}

export function Nav({ label, onPrev, onNext, canNext }: { label: string; onPrev: () => void; onNext: () => void; canNext: boolean }) {
  return (
    <div className="nav card" style={{ padding: 6 }}>
      <button className="ghost" aria-label="Back one" onClick={onPrev}><Icon name="back" size={18} /></button>
      <b className="s13">{label}</b>
      <button className="ghost" aria-label="Forward one" onClick={onNext} disabled={!canNext}><span style={{ display: 'inline-block', transform: 'scaleX(-1)' }}><Icon name="back" size={18} /></span></button>
    </div>
  );
}

// A month calendar that opens in place, closed at first. Each date can show a short value under it, like fares on a flight calendar.
export function MonthCalendar({ month, onMonth, value, selected, onPick, hint, onToggle }: {
  month: string; onMonth: (m: string) => void; value: (day: string) => { text: string; good?: boolean } | null;
  selected: string | null; onPick: (day: string) => void; hint?: string; onToggle?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = () => { setOpen(!open); onToggle?.(!open); };
  const today = todayIST();
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const key = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
  return (
    <div className="card">
      <button className="calbar" aria-expanded={open} onClick={toggle}>
        <span className="row"><Icon name="cal" size={18} />{open ? 'Hide calendar' : 'View in calendar'}</span><span className="dim">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <>
          <div className="between" style={{ marginTop: 10 }}>
            <button className="ghost" aria-label="Previous month" onClick={() => onMonth(addMonths(month, -1))}><Icon name="back" size={18} /></button>
            <b className="s13">{monthName(month)}</b>
            <button className="ghost" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => onMonth(addMonths(month, 1))}><span style={{ display: 'inline-block', transform: 'scaleX(-1)' }}><Icon name="back" size={18} /></span></button>
          </div>
          <div className="cal calv">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="dim">{d}</span>)}
            {[...Array(dow(key(1)))].map((_, i) => <span key={'b' + i} />)}
            {[...Array(days)].map((_, i) => {
              const d = key(i + 1);
              const v = d > today ? null : value(d);
              return (
                <button key={d} className={'cday' + (d === selected ? ' on' : '') + (d === today ? ' today' : '')} disabled={d > today} onClick={() => onPick(d)}>
                  {i + 1}<small className={v?.good ? 'good' : ''}>{v?.text ?? ''}</small>
                </button>
              );
            })}
          </div>
          {hint && <div className="small dim" style={{ marginTop: 8 }}>{hint}</div>}
        </>
      )}
    </div>
  );
}

const P: Record<string, string> = {
  home: 'M3 11l9-7 9 7v9H3z',
  money: 'M3 6h18v13H3zM3 10h18',
  food: 'M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 2-3 5-3 8h3v10',
  gym: 'M6 12h12M3 9v6M6 7v10M18 7v10M21 9v6',
  car: 'M3 15l2-5h9l3 3h3v2M5 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v5l3 2',
  gear: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  chart: 'M4 20V11M10 20V5M16 20v-6M2 20h20',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7',
  mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10a7 7 0 0 0 14 0M12 17v4',
  face: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9 16c1.8 1.3 4.2 1.3 6 0',
  x: 'M6 6l12 12M18 6 6 18',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
};

export function Icon({ name, size = 22 }: { name: keyof typeof P | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}

export function Logo({ size = 60 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="262 262 500 500" aria-hidden="true">
      <path d="M282 748 477 277h70l195 471h-92L512 405 374 748z" fill="#F5F2EB" />
      <path d="M462 593h99l20 51H442z" fill="#C6A16A" />
    </svg>
  );
}
