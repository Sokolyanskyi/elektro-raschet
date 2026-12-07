# Electricity — usage and payments

An online calculator for electricity bills with **day** and **night** tariffs. Enter
your previous and current meter readings, and the app calculates consumption in kWh
and the amount due. The history of calculations and payments is kept for years.

**Live app:** https://elektro-raschet.vercel.app (owner PIN required)  
**Phone app:** build the offline APK with `npm run apk` — see [Android app](#android-app-apk)  
**Repository:** https://github.com/Sokolyanskyi/elektro-raschet

> The interface is available in **English, Ukrainian, Polish, Chinese, and Russian**.
> The first launch follows the browser language; you can change it in **Settings**.
> Seven colour schemes are available as well. All screenshots and the repository
> description use the English interface.

## Features

- **Two tariffs.** Defaults are 4.60 ₴/kWh for day and 2.30 ₴/kWh for night. Rates can
  be changed in Settings or directly in the calculation form.
- **Instant calculation.** Day usage, night usage, the total amount, and the
  day/night breakdown update as you type.
- **Gas billing.** A dedicated Gas page (`/gas`) with the same calculator flow:
  readings in m³, gas tariff per m³, and a monthly delivery fee. Gas keeps its own
  history, year chart, payment marks, and receipts (GR-…), fully separate from the
  electricity page — one month may hold a record of each type. Older records that
  stored gas together with electricity are migrated automatically on first load:
  the gas part becomes a separate gas record. Switch pages via the Electricity/Gas
  navigation under the header — it stays visible while scrolling on mobile, and both
  pages share one data store, so switching is instant with no loading screens. The
  topbar brand and the browser tab title follow the active meter.
- **Reading entry date.** Saved together with every calculation.
- **Payment date and receipt.** Pick the actual payment date, confirm the payment, and
  the app marks the bill as paid and opens the receipt. The file is **not** downloaded
  automatically — save it with the “Download receipt” button (or print to PDF) and
  reopen it any time from the month details or the record card. A paid record stays
  paid: you can correct its payment date and readings at any time, but deleting it
  requires “Cancel payment” first.
- **Multi-year history.** Filter by year and see yearly totals (usage, charged, paid,
  debt). The monthly charges chart is interactive: tap a bar to inspect that month’s
  usage, amount, payment status, day/night split, and receipt. Records are never removed
  automatically.
- **Same data on every device.** Local mode works out of the box; cloud mode syncs
  history between phone and computer after entering a PIN.
- **Backups.** Export to JSON or CSV (Excel-friendly), import JSON with duplicate-safe
  merging.
- **Historical rates are preserved.** Every record snapshots the rates in effect when
  it was saved, so old amounts never change retroactively. New records use the
  current default rates.
- **Installable on a phone.** Two ways: an Android APK (offline, no server needed —
  see [Android app](#android-app-apk)) or the PWA manifest with icons for the home
  screen. A cold start shows a short animated splash (pulsing logo, orbiting ring) on
  the same dark background as the system launch screen, so the handoff is seamless.
- **Quiet progress feedback.** Cloud saves, payments, and imports show a slim
  indeterminate bar along the top edge instead of blocking dialogs, and a floating
  back-to-top button appears when the history is scrolled deep.
- **Seven colour schemes.** Classic, Sky, Emerald, Sunset, Rose, Midnight, and
  Graphite — five light and two dark palettes, picked in Settings. The choice is
  remembered on the device and applied before the first paint, so a dark scheme never
  flashes light. Colour changes cross-fade, and subtle entrance, hover, and
  checkmark animations keep the interface lively without getting in the way.
- **Five languages.** English, Ukrainian, Polish, Chinese, and Russian. Switch in
  Settings — the choice is remembered on the device; dates, numbers, and currency use
  locale-aware formatting.
- **Accessible by design.** Labelled fields, keyboard-friendly dialogs, visible focus
  states, `role`/`aria` attributes on tabs, language and colour-scheme choices, and
  full `prefers-reduced-motion` support.

## Receipts

Every payment produces an electronic receipt with the billing month, payment date,
day/night (or gas) readings, tariff rates, and the amount paid. The receipt never
interrupts you: it opens on demand from the month details or the record card, and
from there it can be downloaded as HTML or printed to PDF. Electricity receipts
carry a bolt mark and an ER- number; gas receipts a flame mark and a GR- number.

<p align="center">
  <img src="docs/screenshot-receipt.png" alt="Electronic payment receipt" width="760" />
</p>

## Languages

The interface is fully translated into five languages. The language is picked in
Settings, applied instantly, and remembered on the device; the very first launch
follows the browser language. Dates, month names, numbers, kWh, and currency use
locale-aware `Intl` formatting, and server errors are translated on the client.

## Colour schemes

Open **Settings → Appearance** to switch between seven palettes:

- **Light:** Classic (indigo), Sky (azure), Emerald (green), Sunset (warm orange),
  Rose (pink).
- **Dark:** Midnight (deep blue) and Graphite (near-black with lime accents).

The scheme applies instantly, is saved in `localStorage`, and is restored before the
first paint by a tiny inline script, so there is no flash of the wrong theme. Day and
night accents stay meaningful in every palette, primary text keeps strong contrast,
and `prefers-reduced-motion` disables the animations. On a first visit the app follows
the system light/dark preference.

<p align="center">
  <img src="docs/screenshot-settings.png" alt="Appearance, colour schemes, and interface language" width="760" />
</p>

## How the amount is calculated

For each tariff:

```
usage = current reading − previous reading
cost  = usage × rate
total = day cost + night cost
```

Example: day 1,000 → 1,180 kWh (180 kWh × 4.60 ₴ = 828.00 ₴), night 500 → 530 kWh
(30 kWh × 2.30 ₴ = 69.00 ₴). **Total: 897.00 ₴.**

Amounts are rounded to the nearest kopeck. Only one record per billing month is
allowed.

## Tech stack

- [Next.js 16](https://nextjs.org/) (App Router, Turbopack) + React 19 + TypeScript
- [Capacitor 6](https://capacitorjs.com/) for the Android APK shell
- Hand-written CSS with no external UI libraries or web fonts
- Vitest for unit tests
- Vercel KV / Upstash Redis (REST) for optional cloud sync in the web build

## Local development

Requires Node.js 20.9+ (tested on Node 24).

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no environment variables the app runs in local mode
and stores data in the browser's `localStorage`.

Other commands:

```bash
npm run typecheck   # type checking
npm test            # unit tests
npm run build       # production build
npm start           # run the production build
```

## Android app (APK)

The phone app needs no server of its own: the same interface is exported as static
files and shipped inside an Android shell (Capacitor). Two storage modes are
available, both picked in **Settings**:

- **This device** — records stay in the app's `localStorage`; works in airplane
  mode, no PIN, no account.
- **Cloud** — the APK talks to Firebase Authentication and Firebase Realtime
  Database **directly over REST**, without Vercel, SDK, Cloud Functions or billing.
  Every device with the same PIN sees one history, so a phone and a tablet stay in
  sync.

### Building

Requirements: JDK 17, Android SDK with platform `android-34` and build-tools
`34.0.0`, and `ANDROID_HOME` (or `ANDROID_SDK_ROOT`) pointing at it.

```bash
npm install
npm run build:apk    # static export → out/, then copy into android/
npm run apk          # the same plus Gradle: android/app/build/outputs/apk/release/app-release.apk
```

`npm run build:apk` is enough while iterating: it rebuilds the web bundle and runs
`cap sync android`. `npm run apk` also assembles and signs the release APK
(~3.4 MB).

Install it on the phone by copying the APK over and opening it (Android asks to
allow installing from this source once).

### How the shared database works

The build script bakes three **public** values from `.env.local` into the bundle
(see `.env.local.example`):

| Variable in `.env.local` | Ends up as | Purpose |
| --- | --- | --- |
| `FIREBASE_API_KEY` | `NEXT_PUBLIC_FIREBASE_API_KEY` | project key |
| `FIREBASE_DB_URL` | `NEXT_PUBLIC_FIREBASE_DB_URL` | Realtime Database URL |
| `FIREBASE_EMAIL` | `NEXT_PUBLIC_FIREBASE_EMAIL` | the one shared account |

`FIREBASE_PASSWORD` is the PIN. It is **not** in the APK — whoever installs the app
still has to type it. Firebase enforces a six-character minimum, so the PIN is
digits only.

Data access is one rule in `database.rules.json`:

```json
{ "rules": { ".read": "auth != null", ".write": "auth != null" } }
```

So the APK gets to read the `apiKey`, `authDomain`, etc. — and the PIN and the rule
together decide what the data is worth. Firestore, Functions, Hosting: none used.
Deploy the rules with `firebase deploy --only auth,database`.

There is nothing to migrate from the older Upstash build: `scripts/migrate-to-firebase.mjs`
copies `elec:ids` / `elec:rec:*` from Upstash (`KV_REST_API_*`) into Firebase
`records/`, signed in with `FIREBASE_*`. Run it once per database; `--apply`
writes, without it prints a dry run. Since the keys match, records already written
by older APK builds stay visible.

### What changes in the APK

- `/api/*` is not part of the bundle; the app either stays on the device or talks
  to Firebase directly.
- Exports (JSON backup, CSV, receipt HTML) go through the Android share sheet
  instead of the browser download folder; the receipt's “Print” button does the
  same, so it can be sent to a print app.
- The status bar follows the chosen colour scheme, and the hardware Back button
  walks the in-app history before closing the app.
- The top-right badge turns into a button: tap it to pull fresh data from the
  database. The same happens automatically when the app returns to the foreground.
- If the cloud cannot be reached, the app keeps showing the cached list behind a
  warning banner instead of an error page.

### Moving data from the old web app

If the database was already filled from the old data (`migrate-to-firebase.mjs`),
nothing to do. For a device-only history: in the old PWA **Settings → Download
JSON**, in the APK **Settings → Import JSON**. Duplicate months are skipped, missing
ones are added. In cloud mode the same button pair (“Move N records from this
device”) uploads everything local in one go.

### Release signing

The keystore is deliberately kept out of git:

```
android/keystore/elektro-release.jks        # signing key
android/keystore/keystore.properties        # store/key passwords + alias
```

`android/app/build.gradle` picks it up automatically. **Keep both files**: Android
only installs an update over an existing app when it is signed with the same key,
otherwise the app has to be uninstalled (and its records lost). It also refuses a
build whose `versionCode` is already installed — always bump it (see below).

### Renaming, version bumps, icons

- App label: `android/app/src/main/res/values/strings.xml` (`app_name`).
- Package: `capacitor.config.ts` (`appId`) + `android/app/build.gradle`
  (`namespace`, `applicationId`) — then `npx cap sync android`.
- Version: `versionName` / `versionCode` in `android/app/build.gradle`. Bump
  `versionCode` on every build you install over an existing app — Android refuses an
  update with the same or lower code.
- Icons and splash: generated from `public/icon.svg` by
  `node scripts/android-assets.mjs`.

## Cloud sync (phone + computer)

By default, data lives only in the current browser. To share one history across all
devices, connect a free cloud database:

1. Deploy the project to Vercel (see below).
2. In the Vercel project, open **Storage → Marketplace → Upstash Redis** and create a
   free database connected to the project.
3. Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or
   `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`).
4. Add an `APP_PIN` variable — the code used to sign in.
5. Redeploy. The app switches to cloud mode automatically.

| Variable | Required | Purpose |
| --- | --- | --- |
| `KV_REST_API_URL` | for cloud mode | Upstash REST endpoint |
| `KV_REST_API_TOKEN` | for cloud mode | Database access token |
| `APP_PIN` | for cloud mode | Sign-in PIN (for example, 4–8 digits) |

The alternative names `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` are also
supported. If only some of the variables are present, the app stays in local mode.

The APK reaches the same database without Vercel — see
[How the shared database works](#how-the-shared-database-works).

### How it works

- Records are stored in Upstash as `elec:rec:<id>` plus an `elec:ids` set.
- In the web build the PIN is verified on the server; an httpOnly session cookie is
  issued for 400 days. The session is sliding: every authenticated visit renews both
  the cookie and the Upstash key, so regular use never requires re-entering the PIN.
- In the APK there is no server and no Upstash: the app signs in to Firebase
  Authentication with the shared account and the PIN, and reads/writes
  `records/<id>` under `?auth=<idToken>`. The refresh token lives in `localStorage`,
  so the PIN is typed once per device.
- Paid records cannot be deleted until an explicit `{ "unlock": true }` request arrives.
  Their payment date and readings can be corrected without unlocking (`keepPaid`).
- API routes return `401` without a valid session.

> The PIN protects a personal dashboard; it is not a full multi-user authentication
> system. Avoid sharing the app link publicly unless you need to.
>
> `FIREBASE_PASSWORD` is the same secret as the PIN: do not publish `.env.local`.

## Deploying to GitHub and Vercel

The project is already published. To redeploy or fork it:

The local repository is initialized on the `main` branch. If GitHub CLI is installed
and `gh auth login` has been completed:

```bash
gh repo create elektro-raschet --public --source=. --remote=origin --push
```

Without GitHub CLI:

1. Create an empty repository on GitHub (no README or .gitignore).
2. Run:

```bash
git remote add origin https://github.com/<your-login>/elektro-raschet.git
git branch -M main
git push -u origin main
```

Deploying to Vercel:

- **Dashboard:** [vercel.com/new](https://vercel.com/new) → Import Git Repository →
  select the repository → Framework Preset: **Next.js** → Deploy.
- **CLI:**

```bash
npm i -g vercel
vercel
vercel --prod
```

After the first deployment, add the cloud environment variables (see above) in
**Settings → Environment Variables** and redeploy.

## Backups and data migration

In the app's Settings:

- **Download JSON** — a full copy of records and tariffs.
- **Download CSV** — an Excel-friendly table (`;` separator, decimal comma, BOM).
- **Import JSON** — adds new months and updates matching ones; records missing from
  the file are left untouched. Duplicate months and invalid rows are skipped.
- **Move N records from this device** — in cloud mode, uploads local records to the
  cloud (useful if you started using the app before connecting a database).

## Project structure

```
app/
  api/auth/            PIN sign-in and sign-out (web build only)
  api/records/         Record CRUD and bulk import (web build only)
  api/status/          Storage mode and session state (web build only)
  layout.tsx           Metadata, PWA, service worker, pre-paint theme script
  page.tsx             Main page
  gas/page.tsx         Gas page
  globals.css          Design system, seven colour schemes, responsive layout, animations
components/            Form, history, record cards, settings, modals, native bridge
lib/
  calc.ts              Calculations, number parsing, validation keys
  format.ts            Locale-aware money, date, month, and number formatting
  i18n/                Five message catalogues, locale detection, translation
  theme/               Colour scheme ids, metadata, storage, pre-paint script
  client/              localStorage, API client, hooks, export/import, runtime flag
  client/firebase.ts   Firebase cloud client (REST auth + Realtime Database)
  sanitize.ts          Record validation, shared by server and client
  server/              Upstash REST client, sessions, PIN (web build)
android/               Capacitor project: APK shell, icons, signing config
scripts/               APK build, icon generation, Upstash → Firebase migration
capacitor.config.ts    App id, name, webDir, status bar
firebase.json          Database rules and auth provider config (`firebase deploy`)
tests/                 Unit tests for calculations, backups, i18n, and themes
```

## Limitations

- This is a personal ledger, not an integration with an electricity supplier;
  readings are never sent anywhere except the cloud database you configure.
- A device-only history is not synced between devices and can be lost if app data
  is cleared — download a JSON backup regularly, or use the cloud mode.
- Cloud mode in the APK needs the Firebase project values and the shared PIN. The
  web build still expects the Upstash variables plus `APP_PIN`; the two backends
  are independent, and only Upstash can be read by the Vercel build.

## License

MIT. Use and adapt it to your own tariffs.
