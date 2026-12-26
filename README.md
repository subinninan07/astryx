# Astryx

*Every rupee, every bite, every diecast.*

A free iPhone web app (PWA) to track expenses, bills and subscriptions, food, gym days, body weight and a diecast collection (Hot Wheels, Matchbox, MINI GT and more), by voice or by hand.

## Stack

- App: React + TypeScript + Vite, installable PWA (`vite-plugin-pwa`)
- Server: Netlify Functions — `netlify/functions/api.ts` (all requests) and `netlify/functions/remind.ts` (reminders, every 15 minutes)
- Database: Postgres on a free Neon project, read from `NETLIFY_DATABASE_URL`. Tables are created on the first request.
- Diecast photos: Netlify Blobs. Each phone downloads a photo once and keeps it in the app's offline storage; it downloads again only for a new photo, a new phone, or after the app's data is cleared.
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
   - Optional, for diecast photos from Amazon India: `SERPAPI_KEY` — free from serpapi.com (Free plan: 250 searches a month). Copy it from serpapi.com/manage-api-key. Without it, photos come only from the diecast wikis.
5. Deploy again so the keys take effect. **Right away**, open the site on the iPhone in **Safari**: whoever opens it first becomes the admin.
6. Create the **admin account** (username + PIN, typed twice). Keep the PIN safe.
7. Safari → Share → **Add to Home Screen**, and open Astryx from the Home Screen from now on.

Netlify's Free plan has 300 credits a month and each production deploy uses 15. When they run out the site pauses until next month. Push changes together, not one by one.

## On each iPhone

1. Log in with username + PIN, finish setup (with Bills on, a credit card added there is asked for its bill date and pay-by day; Skip is fine). The admin picks which sections (Money, Bills, Food, Gym, Diecast) each person sees. Change the PIN in Settings if the admin gave you one.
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
- Home shows the last entry with Undo on the next 2 times you open the app (coming back after a minute or more counts as an open). After that, Undo is in History.
- The reply comes as soon as the first AI answers. The second AI's answer is checked in the background a moment later. If it changes a number you said, the entry is corrected; if it needs your choice, the entry becomes a question. Either way you get a notification that opens History. If you edited or undid the entry first, your change stays. If the second AI fails, History shows "one AI".
- If one AI is busy, slow or past its daily limit, the other answers alone and the reply says "Checked by one AI only". Groq's free plan allows about 100 requests a day for the text model and about 100 for Whisper (console.groq.com → Settings → Limits). After that, entries are checked by Gemini only until the next day.

## Bills

The Bills page (**Bills & subscriptions**) holds anything that repeats: a subscription, rent, an EMI, a bill, a SIP, insurance or a credit card bill. A bill picks from the Money categories that fit bills (Subscriptions, Rent, Loan & EMI, Bills, Electricity, Water Bill, Mobile & Internet, Investments, Car & Bike Insurance, Home Maintenance, Education, Gym & Fitness, Other); a new one starts in Subscriptions, and each category offers quick names (Netflix, House rent, Home loan EMI, SIP…).

- **How often:** daily, weekly (on a weekday), monthly (on a day), quarterly, half-yearly, yearly, or every 2 to 11 months. For every few months, the next due date sets the day and the months. Days 29 to 31 fall on the last day of shorter months.
- **Auto-pay:** a switch for bills that are debited by themselves.
- **Reminders:** auto-debit happens early in the morning on the due date, so the first reminder comes at **11 AM IST the day before**, and one more at **9 PM IST on the day** if it is not marked paid. Each comes once. Daily bills get none. The text uses the person's name and, for auto-pay, the account to keep the money in.
- **Paid:** tap **Paid** on the bill (it shows from 3 days before), open the bill from the notification, or say "I paid Netflix". That stops the reminders for that due date only; the next one reminds again. Paid can be undone. iPhone notifications from a web app cannot show buttons, so tapping the notification opens the bill.
- **Add to expenses:** a bill with an amount can add itself to expenses on each due date. Missed ones are added when the app opens, at most about a year back. A new bill, or one given new dates, starts from today. It goes in under the bill's category.
- **Credit cards:** each card can have one bill, with **Bill made on** and **Pay by** days (Pay by starts at about 20 days after the bill date, the usual gap; check the statement and change it). Add them when adding a card in Money, or from the Bills page. A card bill offers **Paid** and **No bill this month**, and is never added to expenses, because the card's spends already are.

## Which account paid?

When expenses have no account and the person has more than one account, the app asks "Which account paid?" when it opens. It asks about each expense only once: closing the sheet, or Skip, leaves the rest as **Paid from: ?**, still counted in the totals. They can be set any time in Money → Paid from: ?.

## Spends added by hand

In the Add expense form the category starts as **AI picks**. When the item is typed, the category it went into last time is used (free, no AI); for a new item the AI picks one from the person's own list, the custom ones too. A note shows the pick, and it can be changed. If the AI cannot tell, it goes to Other. Bills keep their own category box.

## Calendar in Money and Food

Money and Food each have **View in calendar**, closed at first. It opens in place. Under each date Money shows the day's spend (₹250, ₹1.2k) and Food the day's protein, in green when the goal is met. Tapping a date in Money shows only that day's spends (tap again for the whole month); in Food it opens that day. Future dates cannot be picked.

## Diecast

Brands: Hot Wheels, Matchbox, MINI GT, Tarmac Works, INNO64, Tomica, Kaido House, CCA, Maisto, or any other typed in. Only Hot Wheels cars have a series (for now); the form shows it only for them. Hot Wheels series: Mainline, Treasure Hunt, Super Treasure Hunt, Premium, Silver Series, Collector Edition, Specialty Series, or another typed in. When a Hot Wheels car has no series (by voice or in the form), the AI suggests the line the casting is sold in, which is Mainline for most cars; it never guesses Treasure Hunt or Super Treasure Hunt. In the form, a typed model name has its spelling fixed by the AI (only the spelling; the car and its words stay the same), and a note shows what changed. Both can be changed back. The price of a model counts in the diecast total; it goes into expenses only when **Add to my expenses** is ticked, so a collection from before Astryx does not land in this month.

Photos: **Find photo online** in the diecast form searches Amazon India (through SerpApi, when `SERPAPI_KEY` is set) and the brand's fan wiki at the same time. Amazon's photos are mostly the car in its package, and they come first. Sponsored listings are left out, and other brands' cars, bigger scales than the brand makes (e.g. 1:32 for Hot Wheels) and multi-car packs go lower. For a Hot Wheels car the search includes its series, Mainline when none is given; the wiki search leaves Mainline out, as no wiki page is named that. The form suggests adding the series (Hot Wheels only), year and colour for a closer match; they are optional. Each Amazon search uses one of SerpApi's monthly searches; when they run out, or Amazon does not answer, the wiki's photos are still shown. The wiki photos come from the brand's fan wiki on Fandom (Hot Wheels, Matchbox, MINI GT, Kaido House, Tarmac Works, INNO64, Tomica, Maisto). Nothing is generated. The search uses everything given: the brand picks the wiki, and the name, year, colour and series find the page and the version. When the wiki cannot be reached and no photo is sure, a car added by voice looks again the next time the app opens. A photo of the car in its package (card or box) comes first when the wiki has one that matches as well as the loose car. Tap the one that matches yours, or upload your own. CCA and other brands have no wiki, so upload those. Cars added by voice get a photo by themselves, found by the checked model name (not the raw words), and only when a wiki page has exactly that name, or one version on it has every year, colour and series given. With Amazon, the first listing is used only when its title has the whole model name, the brand and the colour given, and the wiki has no exact match. Such a photo is marked "found online" until it is changed.

## Limits

Admin → Limits controls: calls per user per day (default 50), total calls per day (450), calls per minute (12), max users (10), and the gym minimum stay (20 minutes). Each must be 1 or more. In the manual food form the AI can fill the nutrients; that is one call. Each user can have a custom limit, be paused, unlocked, deleted, or have their PIN reset (this logs them out everywhere). The usage day follows Gemini's reset at midnight US Pacific: 1:30 PM IST in winter, 12:30 PM IST in US summer. When the limit is hit, sentences are kept in History with a **Retry** button.

The model-name spelling fix and **AI picks** are small helps, not entries: they do not use up the calls per user, but they are skipped (the form still works) once the user or the app has used up the day's calls, when the calls per minute are reached, or while a service is resting after its own limit. Each asks Gemini first and Groq only if Gemini fails. They show in the Services counts and in the user's day list.

Tap a user in Admin to see their usage: AI calls today and over the last 7 and 30 days, entries in the last 7 days, when they last opened the app, what they added this month, and a day-by-day list of the last 30 days (AI calls and photo searches).

Admin → **Services** shows, for Gemini, Groq, Groq Whisper, Amazon India (SerpApi) and the diecast wikis, the requests made today and this month, and the limits each service itself reports: Groq's requests per day and how many are left (from its answers), Gemini's daily limit (Google reports it only once it is reached), and SerpApi's searches used and left this month. **Test** sends one tiny request to Gemini or Groq, or checks the SerpApi key (free), and says whether it works. Only the admin sees service names; other screens just say "AI".

While the app is open it checks every 10 seconds for an entry saved from outside it (a voice entry run over the app, the gym check-in) and shows it without reopening. It stops when the app is in the background or untouched for 10 minutes.

Five wrong PINs lock an account for 15 minutes. The admin can unlock it.

## Privacy

What people say or type (with a voice note, the recording itself) is sent to Google Gemini and to Groq (only if `GROQ_API_KEY` is set) to be understood. Diecast model names, years, colours and series are sent to Fandom, and to SerpApi for an Amazon India search (only if `SERPAPI_KEY` is set), to find photos. On free tiers they may use it to improve their products. Tell your friends. Each user can download all their data from Settings (backup file).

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
