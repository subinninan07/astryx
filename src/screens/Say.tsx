import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Icon, Sheet } from '../ui';
import { useEntryActions } from './History';

type SayResult = { status: string; message: string; historyId: number; canUndo: boolean };

// The in-app way to log by "speaking": type it, or use the keyboard's mic button.
export default function Say() {
  const { reload, toast } = useApp();
  const { undo } = useEntryActions();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<SayResult>('say', 'POST', { text });
      toast(r.message, r.canUndo ? { label: 'Undo', run: () => undo(r.historyId) } : undefined);
      setText('');
      setOpen(false);
      await reload();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <>
      <button className="fab" aria-label="Add by typing" onClick={() => setOpen(true)}><Icon name="plus" size={26} /></button>
      {open && (
        <Sheet onClose={() => setOpen(false)}>
          <h2>Say it</h2>
          <div className="s13 dim">Type like you speak, or tap the mic on your keyboard. Example: "Spent 500 on chicken using HDFC, had 2 eggs".</div>
          <form onSubmit={send} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <textarea autoFocus rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
            <button disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save'}</button>
          </form>
          <div className="small dim">To add without AI, use the + Add buttons inside Money, Food or Cars.</div>
        </Sheet>
      )}
    </>
  );
}
