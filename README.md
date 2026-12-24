# Astryx

*Every rupee, every bite, every diecast.*

A free iPhone web app (PWA) to track expenses, food, gym days, body weight and a Hot Wheels collection, by voice or by hand.

## Stack

- App: React + TypeScript + Vite, installable PWA (`vite-plugin-pwa`)
- Server: Netlify Functions — `netlify/functions/api.ts` (all requests) and `netlify/functions/remind.ts` (reminders, every 15 minutes)
- Database: Postgres on a free Neon project, read from `NETLIFY_DATABASE_URL`. Tables are created on the first request.
- Car photos: Netlify Blobs
- AI: Google Gemini Flash-Lite (free tier), one call per sentence, fixed JSON schema. Groq (free tier) is the backup when Gemini fails.
- Face ID: passkeys (SimpleWebAuthn)
- Reminders: Web Push (iPhone 16.4+, app added to the Home Screen)

## Deploy (one time)

1. Netlify → **Import from Git → GitHub → astryx**. Keep the build settings from `netlify.toml` (it uses Node 22). Pick the address now: Face ID and Home Screen installs are tied to it.
2. New Netlify projects start private. **Manage → General → Visitor access → Project visibility → Public**, or friends, Shortcuts and reminders cannot reach it.
3. Database: make a free project at neon.com (region **AWS US East 2 (Ohio)**, near Netlify's functions; Postgres only). Copy its connection string (the pooled one).
   Netlify's own Netlify Database is not used: it is not free on the Free plan and needs migration files.
4. **Manage → Keys and secrets → Add a key**, add:
   - `NETLIFY_DATABASE_URL` — the Neon connection string
   - `GEMINI_API_KEY` — from aistudio.google.com, in its own Google project with no billing
   - `SESSION_SECRET` — long random text: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   - Optional, for reminders: `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Make them on your computer with `npx web-push generate-vapid-keys`.
   - Optional, backup AI: `GROQ_API_KEY` — free from console.groq.com (no card). Used only when Gemini is busy, slow or out of quota. `GROQ_MODEL` changes the model (default `openai/gpt-oss-120b`).
5. Deploy again so the keys take effect. **Right away**, open the site on the iPhone in **Safari**: whoever opens it first becomes the admin.
6. Create the **admin account** (username + PIN, typed twice). Keep the PIN safe.
7. Safari → Share → **Add to Home Screen**, and open Astryx from the Home Screen from now on.

Netlify's Free plan has 300 credits a month and each production deploy uses 15. When they run out the site pauses until next month. Push changes together, not one by one.

## On each iPhone

1. Log in with username + PIN, finish setup. Change the PIN in Settings if the admin gave you one.
2. Settings → **Turn on Face ID**. After that, "Log in with Face ID" needs no username.
3. Settings → **Get Shortcut key**, then follow the steps shown there, and set **Back Tap → Double Tap → Astryx**.
4. Settings → **Turn on reminders** (only when the app was opened from the Home Screen).
5. Optional: Settings → **Gym check-in by location → Set up**. Two iPhone automations (Arrive and Leave at the gym) mark the gym day by themselves after a stay of 20 minutes or more. No voice or tapping needed.

## Gym check-in by location

- The iPhone's Shortcuts app runs an **Arrive** and a **Leave** automation for the gym. Each opens a private link from Settings.
- Astryx marks the day as "went" when the stay is 20 minutes to 5 hours. Shorter stays (walking past) and longer gaps (a missed arrive or leave) are not counted.
- It shows up in History as "Gym check-in by location", with Undo.
- While someone is at the gym, the "Did you go?" reminder waits, for at most 3 hours. If the Leave was missed, the normal question comes after that.
- Keep the circle on the map small. Some people report that iPhone arrival automations do not always fire. If Arrive is missed, nothing is marked and the normal gym question comes as usual.
- Paste the links only into the Shortcuts app. Link previews from chat apps are ignored.

## One link for the voice Shortcut (admin, optional)

Build the Shortcut once so friends can add it with one tap:

1. Shortcuts app → **+** → name it **Astryx**.
2. **Record Audio**: Start Recording **Immediately**, Finish Recording **On Tap**.
3. **Get Contents of URL**: URL `https://<your-site>/api/voice-note`, Method **POST**, Header `x-voice-key` = any text for now, Request Body **File** = Recorded Audio.
4. **Show Notification** with Contents of URL.
5. Open the Shortcut's settings (ⓘ) → **Setup** → add an **Import Question** for the `x-voice-key` header value, asking "Paste your Astryx key".
6. Share → **Copy iCloud Link**, and paste it in **Admin → Shortcut link for everyone**.

Friends then tap **Get Shortcut key → Copy key → Open the Astryx Shortcut** and paste the key when asked.

### Two ways to send voice

- **Voice note** (`/api/voice-note`, above): the recording goes to Gemini, which works out the language, even a mix such as Malayalam and English. The reply starts with what it heard, in English. If Gemini fails, Groq's Whisper turns the recording into English text and Groq reads that. The recording is not stored, only the heard text in History.
- **Dictate Text** (`/api/voice`): the iPhone turns speech into text in the one language set in the action (no Malayalam there), and the text is sent as JSON `text`. A little faster and stops by itself after a pause. To switch, change the URL and the Request Body.

Either way, names are saved in English whatever language is spoken, so search and the duplicate check keep working.

## Limits

Admin → Limits controls: calls per user per day (default 50), total calls per day (450), calls per minute (12), max users (10). Each must be 1 or more. Each user can have a custom limit, be paused, unlocked, deleted, or have their PIN reset (this logs them out everywhere). The usage day follows Gemini's reset at midnight US Pacific: 1:30 PM IST in winter, 12:30 PM IST in US summer. When the limit is hit, sentences are kept in History with a **Retry** button.

Five wrong PINs lock an account for 15 minutes. The admin can unlock it.

## Privacy

What people say or type (with a voice note, the recording itself) is sent to Google Gemini to be understood, or to Groq when Gemini fails (only if `GROQ_API_KEY` is set). On free tiers they may use it to improve their products. Tell your friends. Each user can download all their data from Settings (backup file and CSV).

## If the admin forgets the PIN

Only an admin can reset a PIN. If there is no other admin, reset it in the Neon SQL editor:

1. On your computer, in this folder: `node -e "console.log(require('bcryptjs').hashSync('1234', 10))"` (use your new PIN).
2. In Neon → SQL editor: `UPDATE users SET pin_hash = '<the printed hash>', session_v = session_v + 1, failed_pins = 0, locked_until = NULL WHERE username = '<your username>';`

## Changing the database later

Tables are made by `netlify/lib/db.ts`. To add a column, add an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...` line to `SCHEMA` and raise `SCHEMA_VERSION`.

## Local run

```
npm install
npx netlify dev
```

Needs a `.env` (see `.env.example`) or a linked Netlify project.
