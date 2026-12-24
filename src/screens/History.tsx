import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Icon } from '../ui';

const STATUS: Record<string, [string, string]> = {
  saved: ['Saved', 'var(--teal)'],
  needs_review: ['Needs review', 'var(--orange)'],
  partly: ['Partly saved', 'var(--orange)'],
  unsupported: ['Not supported', 'var(--bad)'],
  failed: ['Not saved', 'var(--bad)'],
  waiting: ['Waiting for AI', 'var(--orange)'],
  undone: ['Undone', 'var(--dim)'],
};

export const canUndo = (h: any) => h.status !== 'undone' && Array.isArray(h.created) && h.created.length > 0;
export const canRetry = (h: any) => h.status === 'failed' || h.status === 'waiting';

export function useEntryActions() {
  const { reload, toast } = useApp();
  const undo = async (id: number) => {
    await api(`history/${id}/undo`, 'POST');
    toast('Undone');
    await reload();
  };
  const retry = async (id: number) => {
    const r = await api<{ message: string; historyId: number; canUndo: boolean }>(`history/${id}/retry`, 'POST');
    toast(r.message, r.canUndo ? { label: 'Undo', run: () => undo(r.historyId) } : undefined);
    await reload();
  };
  return { undo, retry };
}

export function EntryButtons({ h }: { h: any }) {
  const { undo, retry } = useEntryActions();
  const [busy, setBusy] = useState(false);
  const run = (f: (id: number) => Promise<void>) => async () => { setBusy(true); try { await f(h.id); } finally { setBusy(false); } };
  if (!canUndo(h) && !canRetry(h)) return null;
  return (
    <div className="row">
      {canRetry(h) && <button className="ghost" style={{ padding: '7px 14px', minHeight: 0 }} disabled={busy} onClick={run(retry)}>{busy ? 'Trying…' : 'Retry'}</button>}
      {canUndo(h) && <button className="ghost" style={{ padding: '7px 14px', minHeight: 0 }} disabled={busy} onClick={run(undo)}>Undo</button>}
    </div>
  );
}

export default function History() {
  const { data, me, go } = useApp();
  return (
    <div className="page">
      <div className="between">
        <div className="row"><button className="link" aria-label="Back" onClick={() => go('home')}><Icon name="back" /></button><h1>History</h1></div>
        <span className="small dim">AI calls today {me.callsToday} / {me.callLimit}</span>
      </div>
      {data.history.map((h) => {
        const [label, color] = STATUS[h.status] ?? [h.status, 'var(--dim)'];
        return (
          <div key={h.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, opacity: h.status === 'undone' ? 0.6 : 1 }}>
            <div className="between small dim"><span>{new Date(h.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {h.source}</span><span style={{ color, fontWeight: 600 }}>{label}</span></div>
            <div style={{ fontStyle: 'italic' }}>"{h.text}"</div>
            <div className="small" style={{ background: 'var(--card2)', borderRadius: 10, padding: '8px 10px', color: ['unsupported', 'failed'].includes(h.status) ? 'var(--bad)' : undefined }}>{h.summary}</div>
            <EntryButtons h={h} />
          </div>
        );
      })}
      {!data.history.length && <div className="card dim s13">Nothing yet. Voice entries show here: double tap the back of your phone and say something.</div>}
      <div className="small dim" style={{ textAlign: 'center' }}>AI calls reset at {me.resetsAt} IST. Shows your last 60 entries.</div>
    </div>
  );
}
