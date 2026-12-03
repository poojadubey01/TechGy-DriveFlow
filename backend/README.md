# DriveFlow backend

The API behind the DriveFlow app. It handles accounts, Google Drive sync, clients and photos, deck building, share links, client-view tracking, notifications, settings and the brand kit.

**Node 22 · TypeScript · Fastify 5 · Drizzle ORM · PostgreSQL · zod**

Locally it uses an **embedded Postgres** (PGlite), so you don't need to install a database. In production, set `DATABASE_URL` to any Postgres.

---

## Run it

You need Node.js 22.12 or newer. In this folder:

```powershell
npm install
```

```powershell
npm run seed
```

```powershell
npm run dev
```

The API runs at **http://localhost:4000**. Check it with `GET /health`.

`npm run seed` creates a demo account with the app's sample workspace: 4 clients, the 5 sample decks with their original share codes, client visits and notifications. Sign in with **demo@driveflow.local** / **driveflow-demo-1**. Run it again at any time to reset the demo account.

| Script | What it does |
| --- | --- |
| `npm run dev` | Starts the API and restarts it on every change |
| `npm run build` then `npm start` | Production build (`dist/`) and start |
| `npm test` | 75 tests, each file on its own throwaway database |
| `npm run typecheck` | TypeScript check |
| `npm run seed` | Creates or resets the demo account (development only) |
| `npm run db:generate` | Turns changes in `src/db/schema.ts` into a new SQL migration in `drizzle/` |
| `npm run db:migrate` | Applies migrations (the server also does this when it starts) |

Settings are environment variables; [.env.example](.env.example) lists them all. Copy it to `.env` to change any. Nothing is required for local development.

---

## Development stand-ins vs. the real services

`DEV_MOCKS` is on by default outside production. The server refuses to start in production with it on.

| Service | Development (no keys needed) | Real (add keys in `.env`) |
| --- | --- | --- |
| Email codes | Printed in the server log and listed at `GET /dev/outbox` | [Resend](https://resend.com): `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` |
| Google sign-in | `POST /auth/google` with `idToken: "dev:<email>:<Name>"` | Google ID tokens checked against `GOOGLE_CLIENT_IDS` |
| Google Drive | `POST /drive/connect` with `{ "mock": true }`: a "Projects" folder with the 4 sample clients and the app's own photos | Drive v3, read-only scope, with `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` |
| Chat assistant | A built-in rule-based reader (client names, deck type, slide count, photo kind, template) | Claude (`claude-opus-5-5`) with `ANTHROPIC_API_KEY` |
| Photo analysis | Labels from file names and Drive descriptions ("pool", "living", "night"…) | Claude looks at every photo (same key): inside or outside, night, subject, caption, tags |
| Deck writing | Slides cycle through the photos with fixed titles; the template is the one chosen (or the default), in the brand look | Claude designs each deck (same key): template, palette, title typeface and a layout per slide, the photo order, and the name, subtitle, titles, captions, paragraphs and facts (facts only from the client's notes files) |
| Push notifications | Sent through Expo's push service as soon as a phone registers; no key needed | Same; optional `EXPO_ACCESS_TOKEN` if push security is on for your Expo project |

The real Google and Resend code is written but **hasn't been tested against live Google or Resend yet**, because there are no keys. Test it once you add keys.

### Setting up Google (when you're ready)

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable the **Google Drive API**.
2. Set up the **OAuth consent screen** with the scopes `openid`, `email`, `profile` and `https://www.googleapis.com/auth/drive.readonly`.
3. Create OAuth clients:
   - A **Web application** client. Its client ID and secret go in `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`, and its client ID in `GOOGLE_CLIENT_IDS`.
   - An **Android** client: package `com.techgylink.driveflow` and the SHA-1 of each signing key (for local builds, the debug key: `cd frontend/android && ./gradlew signingReport`).
   - An **iOS** client: bundle ID `com.techgylink.driveflow`.
4. While the consent screen is in "Testing", add your Google accounts as **test users**. `drive.readonly` is a restricted scope, so other people can only connect after Google verifies the app.
5. In the app, set the client IDs ([frontend/README.md → Turning on real Google](../frontend/README.md#turning-on-real-google)). The app uses native Google sign-in, which issues tokens for the Web client:
   - It sends the **ID token** to `POST /auth/google`.
   - It sends a **server auth code** (with no redirect URI) to `POST /drive/connect`.

Real Google tokens and codes are accepted even while `DEV_MOCKS` is on, so you can test them next to the demo account.

---

## How it works

- **Accounts:** email and password with a 6-digit email code, or Google.
  - Passwords are hashed with scrypt.
  - Codes are keyed hashes. They last 15 minutes, allow 5 tries, and can be resent once every 30 seconds.
  - Each signed-in device gets a random bearer token. The server stores only its hash, and it expires after `SESSION_DAYS`.
  - Resetting a password signs out every device. Changing it signs out the other devices.
- **Drive → clients:** you pick one Drive folder, and each sub-folder becomes a client.
  - The sub-folder's Drive description becomes the client's short description, e.g. "Luxury villas".
  - The images in a sub-folder become its photos. You can fix a photo's kind by hand; syncs keep it.
- **Photo analysis:** what each photo shows decides which photos a deck gets.
  - At every sync, each photo is first labelled from its file name and Drive description: inside or outside (`scene`: exterior / interior / other for floor plans and maps), `night`, a `subject` ("swimming pool") and `tags`.
  - **Notes files:** each client folder's README / notes files (`.txt`, `.md`, Google Docs) are read at sync and stored as the client's `notes` (12,000 characters a file, 20,000 a client). A file is only downloaded again when it changes in Drive. `GET /clients/:id` lists them (`notes: [{ name, chars }]`). Claude gets them when it labels photos (only the lines that name that photo's file), picks photos for a typed request, and writes decks. They are the only source of facts on slides.
  - With `ANTHROPIC_API_KEY` set, Claude then looks at every new or changed photo in the background (an 800 px copy, two at a time) and replaces those labels with what it sees, plus a short `caption`. Photos it has seen keep its labels until the file changes in Drive. If Claude fails, a photo keeps its file-name labels and the next sync tries again.
  - Picking (`POST /clients/:id/pick-photos`, and the same rules in the app) never mixes kinds: "Exteriors" are only outside views (daytime first, then night), "Interiors" only rooms. With fewer than 3 of a kind, the deck repeats them; with none, all photos come back for the user to trim. Typed requests ("the pool and the garden") are read by Claude against the labels when the key is set, otherwise matched to the labels' words.
  - Re-syncing picks up new and deleted photos. If notifications for new photos are turned on, you get one.
  - Google refresh tokens are stored encrypted with AES-256-GCM.
- **Templates** (`GET /templates`): the four templates, each with how it looks (`blurb`) and what it suits (`bestFor`), plus the `palettes`, `typefaces` and slide `layouts` Claude designs with. The app shows the templates in the chat and on the Templates screen; `ai: true` means Claude can choose one. A template is a starting point: each has its own cover, and Claude's palette, typeface and layouts make each deck its own.
- **Decks:** written by Claude when `ANTHROPIC_API_KEY` is set, otherwise built by rules.
  - With Claude, `POST /decks` sends Claude the chosen photos with their labels, the deck type, the slide count, the agent's own words from the chat (`request`) and the templates. Claude chooses the template (for `template: "auto"`; a named template is always kept), orders the photos like a walkthrough, chooses a `design` (`palette` + title `type`) for the project and a `layout` per slide (`cover`, `photo`, `feature` with a `body`, `pair` with a second photo, `text` with a `body` and up to four `facts`, `closing` last: the Thank you page), and writes the deck's name, the cover subtitle and every slide's title and `caption`. It also gets the client's notes files. The answer is checked: only this deck's photos, the cover first and a closing only last, exactly the slide count, known template/palette/typeface, text cut to the limits; slides it can't draw become photo slides. The response adds `writer: "ai"` and Claude's `note` for the chat. One call, medium effort, server-side fallbacks on (about 15 to 40 seconds).
  - Without Claude, or if it fails: slides cycle through the chosen photos (or all of them), the cover carries the deck's name, and the other slides get a title that matches the photo. `"auto"` uses the default template. `writer` is `"rules"`.
  - The app draws the slides and makes the PDF from what the API returns (template, design, layouts, words), with the same title fonts embedded in the PDF, so the PDF is the deck Claude designed.
  - A repeated deck name gets a number ("… portfolio 2").
  - **Thank you page:** every deck, built by Claude or by the rules, ends on a `closing` slide titled "Thank you" (Claude adds a next-step caption). The app draws the sender's contact details on it: name, company, email, and the optional `phone` and `website` from `PATCH /me` (the Account screen). Deck details and share links carry them as `sender`.
  - Edit deck saves the whole slide list (captions, layouts, pairs, paragraphs and facts included). Reset goes back to the slides as built.
- **Share links:** `https://driveflow.techgylink.com/p/<12-character code>`.
  - The client's page (`/public/...`) needs no sign-in and can only load that deck's photos.
  - Each visit records the device, seconds per slide (capped, so it can't be inflated) and PDF downloads.
  - The owner gets a "Client opened your deck" notification. Repeat visits within 30 minutes update the same notification.
  - "Stop sharing" makes the link answer `410`. "New link" makes the old code stop working.
- **Background Drive sync:** every `SYNC_INTERVAL_MINUTES` (default 30), each connected folder is synced again, so new photos and "new photos" notifications arrive without anyone opening the app. The app also has **Sync now** in Profile.
- **Push notifications:** each phone registers an Expo push token (`POST /me/push-tokens`), tied to its sign-in.
  - Every in-app notification (deck ready, client opened a deck, new Drive photos) is also pushed to that person's phones, unless they turned that kind off.
  - Signing out, or resetting the password, stops pushes to that phone. Uninstalled phones are removed automatically.
- **Chat assistant** (`POST /assistant/understand`): reads a typed request like "a 10-slide proposal for Highrize with night shots in the bold template" into client, deck type, slide count, photos and template, so the chat can skip those questions.
  - With `ANTHROPIC_API_KEY` set, it uses Claude (`claude-opus-5-5`, low effort, structured JSON output).
  - Server-side fallbacks are on: if the model declines, the API retries on a fallback model in the same call.
  - The answer is checked before use: only the account's own client ids and slide counts from 4 to 40 are accepted. "You choose the template" comes back as `template: "auto"`.
  - Without a key, or if Claude can't be reached, the built-in rule-based reader answers instead.
- **Errors** always look like `{ "error": { "code": "...", "message": "..." } }`. The message is written to be shown in the app as is. Validation errors also list `fields`.

## API

Send `Authorization: Bearer <token>` on every route except the ones marked *public*.

Photo URLs in responses are paths like `/photos/<id>/image`. The app adds the API base URL and loads them with the same `Authorization` header (`expo-image` supports `headers`).

| Method & path | What it does |
| --- | --- |
| **Auth** (public) | |
| `POST /auth/sign-up` | `{ name, email, company?, password }` → emails a code |
| `POST /auth/verify-email` | `{ email, code }` → `{ token, user }` |
| `POST /auth/resend-code` | `{ email, purpose: "verify" \| "reset" }` |
| `POST /auth/sign-in` | `{ email, password }` → `{ token, user }` |
| `POST /auth/google` | `{ idToken }` → `{ token, user, isNew }` |
| `POST /auth/forgot-password` | `{ email }` → emails a reset code |
| `POST /auth/reset-password` | `{ email, code, password }` |
| `POST /auth/change-password` | `{ current, next }` (signed in) |
| `POST /auth/sign-out` | Signs out this device |
| **Account** | |
| `GET /me` | User, Drive state, settings, brand kit, unread count |
| `PATCH /me` | `{ name?, company? }` |
| `DELETE /me` | `{ email }` (typed to confirm). Deletes everything |
| `GET`, `PATCH /me/settings` | `defaultSlides` (8/12/15), `defaultTemplate`, `notifyReady`, `notifyViews`, `notifyPhotos` |
| `GET`, `PATCH /me/brand` | `{ on, name, accent }` → also `displayName` |
| `POST /me/push-tokens` | `{ token, platform }` registers this phone for push notifications |
| `DELETE /me/push-tokens` | `{ token }` stops pushes to a phone |
| `GET /notifications` | `{ items, unread }` |
| `POST /notifications/:id/read`, `POST /notifications/read-all` | Mark notifications as read |
| **Google Drive** | |
| `GET /drive` | `{ connected, account, folder, lastSync }` |
| `POST /drive/connect` | `{ code, redirectUri?, codeVerifier? }` (the app's server auth code has no redirect URI) or `{ mock: true }` |
| `GET /drive/folders` | Top-level folders with how many client folders each has |
| `POST /drive/folder` | `{ folderId }` picks the projects folder |
| `POST /drive/sync` | Reads clients and photos → `{ result: { clients, photos, newPhotos } }` |
| `DELETE /drive` | Disconnects (and revokes Google's grant) |
| **Clients & photos** | |
| `GET /clients`, `GET /clients/:id` | Clients with photo and deck counts, cover, photos |
| `PATCH /clients/:id` | `{ meta }` short description |
| `POST /clients/:id/pick-photos` | `{ choice }` ("Interiors", "the pool"…) → `{ photos, note, source }` (`ai` when Claude read a typed request) |
| `PATCH /photos/:id` | `{ kind: "exterior" \| "interior" \| "night" \| null }` |
| `GET /photos/:id/image` | The photo as a JPEG, 1600 px on its longest side, or 320 / 800 px with `?w=`. It's resized from the Drive original on first view and kept in `PHOTO_CACHE_DIR`. |
| **Decks** | |
| `GET /decks?clientId=` | Your decks, newest first |
| `POST /decks` | `{ clientId, type, slides?, title?, photoIds?, template? (id or `"auto"`), request? }` → the deck, plus `writer` (`ai` / `rules`) and `note` |
| `GET /decks/:id` | Deck with `slideList` and `sender` |
| `PATCH /decks/:id` | `{ title?, template?, design? }`; `design` = `{ palette, type }` (`null` = the brand look) |
| `PUT /decks/:id/slides` | `{ slides: [{ photoId, title, caption?, layout?, photo2Id?, body?, facts? }] }` (Edit deck) |
| `GET /decks/:id/pptx` | The deck as an editable PowerPoint file (.pptx): real text boxes in the deck's fonts and colours, photos cropped to their frames; opens in PowerPoint, Keynote and Google Slides |
| `POST /decks/:id/reset` | Back to the slides as built |
| `DELETE /decks/:id` | Deletes the deck |
| `GET`, `PATCH /decks/:id/share` | `{ active, allowPdf }` |
| `POST /decks/:id/share/new-link` | New share code; the old one stops working |
| `GET /decks/:id/activity` | `{ opens, totalSeconds, downloads, perSlide, visits }` |
| **Chat** | |
| `POST /assistant/understand` | `{ text, clientId?, clientIds? }` → `{ source, clientId, clientIds, deckType, slides, photoChoice, photoChoices, template, reply }`; several clients and/or photo sets = one deck each (`clientId` / `photoChoice` stay the first, for older apps) |
| **Client view** (public) | |
| `GET /public/decks/:shareId` | Deck for the share link (title, sender, brand, slides) |
| `GET /public/decks/:shareId/photos/:photoId` | A photo on that deck |
| `POST /public/decks/:shareId/visits` | Starts a visit → `{ visitId, token }` |
| `POST /public/visits/:visitId/progress` | `{ token, entries: [{ slide, seconds }] }` (every few seconds) |
| `POST /public/visits/:visitId/download` | `{ token }` when the PDF is downloaded |
| **Other** (public) | |
| `POST /support/feedback` | `{ message, email?, device? }` |
| `GET /templates` | `{ templates: [{ id, name, blurb, bestFor }], palettes, typefaces, layouts, ai }` |
| `GET /meta` | Deck types, templates, accents, slide limits |
| `GET /health` | `{ ok, database }` |
| `GET /dev/outbox` | Development only: emails the server "sent" |

## Deploying

1. Create a Postgres database and set `DATABASE_URL`.
2. Set:
   - `NODE_ENV=production` and `DEV_MOCKS=false`
   - `TOKEN_ENCRYPTION_KEY`
   - `EMAIL_PROVIDER=resend` and `RESEND_API_KEY`
   - `CORS_ORIGINS`
   - the Google keys
   - `TRUST_PROXY=true` if it runs behind a load balancer

   The server checks these when it starts and refuses unsafe settings.
3. Run `npm ci && npm run build && npm start`. It applies migrations when it starts.

It runs anywhere that runs Node, such as Render, Railway, Fly.io or a VM.

`npm audit` reports 4 moderate advisories, all inside `drizzle-kit`'s development-only build tools. None of them ship with the server.

## Not built yet

- Team workspaces.
- Server-side PDF rendering. The app builds the PDF itself.
