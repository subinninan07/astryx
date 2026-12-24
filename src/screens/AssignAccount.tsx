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

  const done = async () => { onClose(); await reload(); };
  const next = async (save: boolean) => {
    setBusy(true);
    try {
      // Skipped ones are not asked again; they stay Unassigned and still count.
      await api(`expenses/${e.id}`, 'PATCH', save && pick ? { account_id: pick } : { skip_account: true });
      setPick(null);
      if (i + 1 < list.length) setI(i + 1);
      else await done();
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
    <Sheet onClose={done}>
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
      <div className="small dim" style={{ textAlign: 'center' }}>Skipped ones stay as <b>Unassigned</b> and are not asked again. The money still counts in your totals. You can set them later in Money.</div>
      <button className="link" onClick={done}>Ask me later</button>
    </Sheet>
  );
}
