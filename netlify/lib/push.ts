import { sendNotification, setVapidDetails } from 'web-push';
import { sql } from './db';

let configured = false;

export function pushReady() {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  if (!configured) {
    const site = process.env.URL?.startsWith('https:') ? process.env.URL : '';
    setVapidDetails(process.env.VAPID_SUBJECT || site || 'https://example.com', pub, priv);
    configured = true;
  }
  return true;
}

// url: where tapping the notification takes the person in the app.
export async function sendPush(userId: number, msg: { title: string; body: string; url?: string }) {
  if (!pushReady()) return 0;
  const subs = await sql`SELECT endpoint, sub FROM push_subs WHERE user_id = ${userId}`;
  let sent = 0;
  for (const s of subs) {
    try {
      await sendNotification(s.sub, JSON.stringify(msg), { TTL: 3600 });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await sql`DELETE FROM push_subs WHERE endpoint = ${s.endpoint}`;
      else console.error('push failed', e?.statusCode ?? e);
    }
  }
  return sent;
}
