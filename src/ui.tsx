import { useEffect, useRef, useState, type ReactNode } from 'react';

export type ToastAction = { label: string; run: () => unknown };

export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  // Tapping outside slides the sheet down first; Save and other buttons close it straight away.
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const close = () => {
    if (closing) return;
    setClosing(true);
    timer.current = setTimeout(onClose, 190);
  };
  return (
    <div className={'sheet-bg' + (closing ? ' out' : '')} onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="grab" />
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

const P: Record<string, string> = {
  home: 'M3 11l9-7 9 7v9H3z',
  money: 'M3 6h18v13H3zM3 10h18',
  food: 'M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 2-3 5-3 8h3v10',
  gym: 'M6 12h12M3 9v6M6 7v10M18 7v10M21 9v6',
  car: 'M3 15l2-5h9l3 3h3v2M5 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v5l3 2',
  gear: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  chart: 'M4 20V11M10 20V5M16 20v-6M2 20h20',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7',
  mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10a7 7 0 0 0 14 0M12 17v4',
  face: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9 16c1.8 1.3 4.2 1.3 6 0',
  x: 'M6 6l12 12M18 6 6 18',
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
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <circle cx="30" cy="34" r="16" fill="#8F7BFF" />
      <path d="M8 40c-6 6 2 9 22 3s30-16 26-20c-2-2-8-1-15 1" stroke="#38D9C0" strokeWidth="3" strokeLinecap="round" />
      <path d="M52 8l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z" fill="#EDEEF7" />
    </svg>
  );
}
