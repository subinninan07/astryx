# Astryx

*Every rupee, every bite, every diecast.*

A free iPhone web app (PWA) to track expenses, monthly bills, food, gym days, body weight and a diecast collection (Hot Wheels, Matchbox, MINI GT and more), by voice or by hand.

## Stack

- App: React + TypeScript + Vite, installable PWA (`vite-plugin-pwa`)
- Server: Netlify Functions — `netlify/functions/api.ts` (all requests) and `netlify/functions/remind.ts` (reminders, every 15 minutes)
- Database: Postgres on a free Neon project, read from `NETLIFY_DATABASE_URL`. Tables are created on the first request.
- Diecast photos: Netlify Blobs
- AI: Google Gemini Flash-Lite and Groq (both free tiers). Both read each entry at the same time, and the answers are compared (see "How entries are checked").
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
   - Second AI, strongly suggested: `GROQ_API_KEY` — free from console.groq.com (no card). It checks every entry next to Gemini. Without it, entries are checked by Gemini only. `GROQ_MODEL` changes the model (default `openai/gpt-oss-120b`).
5. Deploy again so the keys take effect. **Right away**, open the site on the iPhone in **Safari**: whoever opens it first becomes the admin.
6. Create the **admin account** (username + PIN, typed twice). Keep the PIN safe.
7. Safari → Share → **Add to Home Screen**, and open Astryx from the Home Screen from now on.

Netlify's Free plan has 300 credits a month and each production deploy uses 15. When they run out the site pauses until next month. Push changes together, not one by one.

## On each iPhone

1. Log in with username + PIN, finish setup. The admin picks which sections (Money, Bills, Food, Gym, Diecast) each person sees. Change the PIN in Settings if the admin gave you one.
2. Settings → **Turn on Face ID**. After that, "Log in with Face ID" needs no username.
3. Settings → **Get Shortcut key**, then follow the steps shown there, and set **Back Tap → Double Tap → Astryx**.
4. Settings → **Turn on reminders** (only when the app was opened from the Home Screen).
5. Optional: Settings → **Gym check-in by location → Set up**. Two iPhone automations (Arrive and Leave at the gym) mark the gym day by themselves after a stay of 20 minutes or more (the admin can change the minutes). No voice or tapping needed.

## Gym check-in by location

- The iPhone's Shortcuts app runs an **Arrive** and a **Leave** automation for the gym. Each opens a private link from Settings.
- Astryx marks the day as "went" when the stay is 20 minutes (Admin → Limits → Gym minutes, 5 to 240) to 5 hours. Shorter stays (walking past) and longer gaps (a missed arrive or leave) are not counted.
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

- **Voice note** (`/api/voice-note`, above): Gemini hears the recording itself and works out the language, even a mix such as Malayalam and English. At the same time Groq's Whisper turns it into English text and Groq reads that. The reply starts with what was heard, in English. The recording is not stored, only the heard text in History.
- **Dictate Text** (`/api/voice`): the iPhone turns speech into text in the one language set in the action (no Malayalam there), and the text is sent as JSON `text`. A little faster and stops by itself after a pause. To switch, change the URL and the Request Body.

Either way, names are saved in English whatever language is spoken, so search and the duplicate check keep working.

## How entries are checked

Every voice entry, typed entry, Retry and "Fill with AI" in the food form goes through the same check:

- Gemini and Groq read it at the same time, each on its own. Neither sees the other's answer.
- The answers are compared field by field. A number must be one you said, a name must be in your words, and the category follows what you used before for that item.
- Two AIs agreeing is not taken as proof: money that both give but you did not say is asked, not saved.
- When they differ on something that matters, nothing is saved. Home and History show **Needs your answer** with the choices, and the Shortcut reply says "Open Astryx to answer". The same happens when an AI says it is not sure.
- Food is cooked unless you say raw. Nutrients come from food tables (IFCT 2017, then USDA) and are shown as estimates. They must add up (protein and carbs 4 kcal per gram, fat 9). If the two AIs give different numbers, or a number fails a check, a third look picks the better one.
- The same sentence within 2 minutes is not saved twice.
- If one AI is busy, slow or past its daily limit, the other answers alone and the reply says "Checked by Gemini only" (or Groq). Groq's free plan allows about 100 requests a day for the text model and about 100 for Whisper (console.groq.com → Settings → Limits). After that, entries are checked by Gemini only until the next day.

## Bills

The Bills tab holds subscriptions, rent and EMIs. Each has its own day of the month. At 9 AM IST on that day, people with reminders on get a notification. A bill can also be added to expenses by itself on its day (it then needs an amount). Days 29 to 31 fall on the last day of shorter months.

## Diecast

Brands: Hot Wheels, Matchbox, MINI GT, Tarmac Works, INNO64, Tomica, Kaido House, CCA, Maisto, or any other typed in. Hot Wheels series: Mainline, Treasure Hunt, Super Treasure Hunt, Premium, Silver Series, Collector Edition, Specialty Series, or another typed in. The price of a model counts in the diecast total; it goes into expenses only when **Add to my expenses** is ticked, so a collection from before Astryx does not land in this month.

Photos: **Find photo online** in the diecast form shows real photos from the brand's fan wiki on Fandom (Hot Wheels, Matchbox, MINI GT, Kaido House, Tarmac Works, INNO64, Tomica, Maisto). Nothing is generated. The search uses everything given: the brand picks the wiki, and the name, year, colour and series find the page and the version. A photo of the car in its package (card or box) comes first when the wiki has one that matches as well as the loose car. Tap the one that matches yours, or upload your own. CCA and other brands have no wiki, so upload those. Cars added by voice get a photo by themselves, found by the checked model name (not the raw words), and only when a wiki page has exactly that name, or one version on it has every year, colour and series given. Such a photo is marked "found online" until it is changed. Google image search is not used: Google has closed its search API to new users.

## Limits

Admin → Limits controls: calls per user per day (default 50), total calls per day (450), calls per minute (12), max users (10), and the gym minimum stay (20 minutes). Each must be 1 or more. In the manual food form the AI can fill the nutrients; that is one call. Each user can have a custom limit, be paused, unlocked, deleted, or have their PIN reset (this logs them out everywhere). The usage day follows Gemini's reset at midnight US Pacific: 1:30 PM IST in winter, 12:30 PM IST in US summer. When the limit is hit, sentences are kept in History with a **Retry** button.

Tap a user in Admin to see their usage: AI calls today and over the last 7 and 30 days, entries in the last 7 days, when they last opened the app, and what they added this month.

Five wrong PINs lock an account for 15 minutes. The admin can unlock it.

## Privacy

What people say or type (with a voice note, the recording itself) is sent to Google Gemini and to Groq (only if `GROQ_API_KEY` is set) to be understood. Diecast model names, years, colours and series are sent to Fandom to find photos. On free tiers they may use it to improve their products. Tell your friends. Each user can download all their data from Settings (backup file).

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
