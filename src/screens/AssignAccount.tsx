import { useState } from 'react';
import { api, dayOf, rupee } from '../api';
import { useApp } from '../App';
import { Sheet } from '../ui';

export default function AssignAccount({ onClose }: { onClose: () => void }) {
  const { data, reload } = useApp();
  const [list] = useState(data.unassigned);
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const e = list[i];
  if (!e) return null;

  // Each one is asked once: closing marks the rest as asked, and they show as "Paid from: ?" until set in Money.
  const close = async (from: number) => {
    onClose();
    const rest = list.slice(from).map((x) => x.id);
    if (rest.length) await api('accounts-asked', 'POST', { ids: rest }).catch(() => {});
    await reload();
  };
  const next = async (save: boolean) => {
    setBusy(true);
    try {
      await api(`expenses/${e.id}`, 'PATCH', save && pick ? { account_id: pick } : { skip_account: true });
      setPick(null);
      if (i + 1 < list.length) setI(i + 1);
      else await close(i + 1);
    } finally { setBusy(false); }
  };

  const group = (kind: string, title: string) => {
    const accs = data.accounts.filter((a) => a.kind === kind);
    if (!accs.length) return null;
    return (
      <>
        <div className="small dim">{title}</div>
        <div className="chips">{accs.map((a) => <button key={a.id} className={'chip' + (pick === a.id ? ' on' : '')} onClick={() => setPick(a.id)}>{a.name}</button>)}</div>
      </>
    );
  };

  return (
    <Sheet onClose={() => close(i)}>
      <div className="between"><h2>Which account paid?</h2><span className="s13 dim">{i + 1} of {list.length}</span></div>
      <div className="card row" style={{ background: 'var(--card2)' }}>
        <div className="grow"><b>{e.item}</b><div className="small dim">{dayOf(e.spent_on)}</div></div>
        <span className="num" style={{ fontSize: 22 }}>{rupee(e.amount)}</span>
      </div>
      {group('bank', 'Bank accounts')}
      {group('card', 'Credit cards')}
      {group('cash', 'Other')}
      <div className="row">
        <button className="ghost grow" disabled={busy} onClick={() => next(false)}>Skip</button>
        <button className="grow" style={{ flex: 2 }} disabled={!pick || busy} onClick={() => next(true)}>Save &amp; next</button>
      </div>
      <div className="small dim" style={{ textAlign: 'center' }}>You're asked about each one only once. Skipped or closed ones show as <b>Paid from: ?</b> and still count in your totals. Set them any time in Money.</div>
      <button className="link" onClick={() => close(i)}>Close</button>
    </Sheet>
  );
}
