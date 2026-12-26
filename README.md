# StickyDot

Attach calm, paper-style sticky notes and freehand drawings directly to selected text on any webpage, synced to a personal MERN dashboard.

## The Problem It Solves

Reading and researching across Wikipedia, docs, news articles, and web apps usually forces you to copy quotes into a separate notes app—losing the exact place where the thought started. StickyDot pins a small coloured dot right beside the text you selected so your note is always where you need it, while also collecting every note in one searchable dashboard.

---

## Features

### Chrome Extension (`/extension`)
- **Text selection pin:** Select text on a webpage and click **Add note** to attach a sticky note.
- **Page dots without layout changes:** A small `12px` dot with a white ring (`24px` click area) appears near the selected text. All extension UI lives inside an isolated **Shadow DOM** so website styles never break it and the page's own HTML/text is never altered.
- **Tracks scroll and resize:** Dots stay aligned with their text when you scroll (including inner scroll containers) or resize the browser window.
- **Restores notes after reloads & SPAs:** Saves the normalized URL, page title, selected text, and 30 characters before and after (`prefix` / `suffix`). Handles selections across bold text or links, duplicate words, late-loaded content via a debounced `MutationObserver`, and SPA route changes (`#/` / `#!` and `pushState` / `replaceState`).
- **Never deletes unfound notes:** If a page's text changes and a note can't be located, the note stays saved and appears in the extension popup under **Text not found** (with manual delete).
- **Rich text editor (TipTap):** Bold, italic, underline, bullet list, checklist, 5 system fonts (`Arial`, `Georgia`, `Verdana`, `Trebuchet`, `Courier`), 4 text sizes (`Small`, `Medium`, `Large`, `Extra large`), text colour, and multicolor highlight.
- **Freehand drawing (`perfect-freehand`):** Switch between **Write** and **Draw** modes to sketch or highlight directly over the whole note. Includes pen, semi-transparent highlighter (marker), 6 ink colours plus a custom colour picker, 3 thickness options (`Thin`, `Medium`, `Thick`), whole-stroke eraser, undo, redo, and clear (with confirmation). Supports mouse, touch, and stylus pressure via Pointer Events, stays visible in Write mode without blocking typing, scrolls with text, and renders sharply as vector SVG.
- **Paper-note UI:** 6 soft paper colours (**Butter**, **Peach**, **Rose**, **Sage**, **Sky**, **Paper**) with matching dot colours, slim `40px` drag header, corner resize handle (default `320×300`, min `280×220`), autosave with a fading **Saved** / **Not synced** status, `...` menu for colours/clear/delete confirmation, and `150ms` open animation respecting `prefers-reduced-motion`.
- **Keyboard shortcut isolation:** Typing inside a note stops key events from bubbling to the website so site shortcuts aren't triggered.
- **Drawing-only notes:** Notes can contain only a drawing with no text.
- **Account & sync popup:** Register, log in, log out (with a warning if changes aren't synced), offer to upload existing local notes after login, manual **Sync now**, expired-session notice keeping local notes safe, and a per-site pause/enable switch.
- **Offline queue & safe storage:** All API calls and `chrome.storage.local` access run strictly inside the background service worker (locked with `TRUSTED_CONTEXTS`). Offline creates, edits, and deletes sync later (with a 1-minute retry alarm), and tombstones prevent deleted notes from coming back.

### Web Dashboard (`/client`)
- **Login & Register pages:** Clean email/password auth with clear validation, server-offline, and session-expired messages.
- **Responsive paper-note grid:** Displays synced notes using their saved paper colours, dot colours, fonts, sizes, lists, checklists, highlights, and vector drawings (including drawing-only notes).
- **Safe content rendering:** Renders TipTap JSON recursively as React elements (no `dangerouslySetInnerHTML`) and only opens `http://` or `https://` links via **Open page**.
- **Search, filter & sort:** Debounced text search (matching note text, selected quote, and page title), colour filter swatches, and sort by newest or oldest first.
- **Edit without losing drawings:** Opens a modal reusing the same TipTap extensions so formatting is preserved. Shows drawings as view-only and keeps them intact when saving text or colour edits. Sends `updatedAt` with every edit for conflict handling.
- **Inline delete confirmation:** Asks before deleting any note.
- **States & responsiveness:** Loading skeletons, helpful empty and filtered-empty states, server-offline retry screen, and responsive layout for phones and laptops.

### Backend API (`/server`)
- **Auth with bcryptjs & JWT:** Register, login, and current-user (`/api/auth/me`) routes with password hashing (`bcryptjs`) and 7-day Bearer JWTs.
- **Per-user note CRUD:** Create, list, read, update (`PUT` and `PATCH`), and delete notes scoped strictly to the signed-in user (`404` when missing or owned by someone else).
- **Idempotent creates:** Compound unique index `(userId, clientId)` ensures retried creates return the existing note (`200` with `duplicate: true`) instead of making duplicates.
- **Conflict handling:** Last-write-wins check on `PUT` / `PATCH` keeps the newer server edit if an older `updatedAt` arrives.
- **Search & filtering:** Filters by normalized `url`, paper `color` (name or hex), regex-escaped text `search` (or `q`), and `sort=newest|oldest`.
- **Shared URL normalization:** Same rules as the extension (strips tracking parameters like `utm_*`, `gclid`, `fbclid`; drops normal `#section` hashes while keeping `#/` and `#!` SPA routes; keeps only `q`, `tbm`, and `udm` on Google Search).
- **Validation & safety:** Validates auth fields, TipTap JSON shape/size, vector drawing structure/limits, paper colours, coordinates, and sizes; enforces a `1mb` JSON limit; rate limits login/register (`20` attempts per `15` minutes); configures CORS for `CLIENT_URL` and `chrome-extension://` origins; returns clean JSON errors without internal stack traces.
- **Health check:** `GET /api/health` reports whether MongoDB is connected.

---

## Tech Stack

| Part | Technology | Why it is used |
| :--- | :--- | :--- |
| Extension | Chrome Manifest V3 + JavaScript + Vite | Standard Chrome extension format, bundled into self-contained IIFE files without `import` statements |
| UI isolation | Shadow DOM + inline Lucide SVGs | Keeps extension styles completely separate from every website |
| Rich text editor | TipTap v2 | Saves clean, structured JSON instead of raw HTML and works identically in extension and dashboard |
| Freehand drawing | `perfect-freehand` + SVG | Smooth, pressure-sensitive vector lines that stay sharp at any zoom or screen resolution |
| Dashboard | React 18 + Vite | Fast, simple component-based UI for searching, filtering, and editing notes |
| Backend | Node.js + Express 4 | Minimal, readable REST API for auth, validation, and note syncing |
| Database | MongoDB + Mongoose 8 | Stores flexible TipTap JSON and vector drawing strokes alongside indexed user/URL fields |
| Auth & security | `bcryptjs`, `jsonwebtoken`, `express-rate-limit`, `cors`, `dotenv` | Password hashing, stateless login tokens, brute-force protection, origin filtering, and `.env` secrets |
| Tests | Node built-in `node:test`, `supertest`, `mongodb-memory-server` | Fast automated tests that never touch your real MongoDB database |

---

## Architecture

```mermaid
flowchart LR
  subgraph Ext["Chrome Extension (MV3)"]
    CS["Content Script<br/>(Shadow DOM, TipTap, SVG Draw, Anchoring)"]
    BG["Background Service Worker<br/>(All API Calls, Sync Queue, Alarms)"]
    POP["Popup UI<br/>(Auth, Site Toggle, Unfound Notes)"]
    LS["chrome.storage.local<br/>(TRUSTED_CONTEXTS)"]
  end

  subgraph Web["React Dashboard (client/)"]
    DASH["Vite + React App<br/>(http://localhost:5173)"]
  end

  subgraph Api["Express API (server/)"]
    SRV["REST API<br/>(http://localhost:5000)<br/>Auth, Validation, CORS, Rate Limit"]
  end

  DB[("MongoDB / Atlas<br/>(Users, Notes)")]

  CS <-->|"chrome.runtime.sendMessage"| BG
  POP <-->|"chrome.runtime.sendMessage"| BG
  BG <--> LS
  BG -- "fetch + Bearer JWT" --> SRV
  DASH -- "fetch + Bearer JWT" --> SRV
  SRV <--> DB
```

---

## How It Works

### 1. How a Dot Finds Its Text Again
When you create a note, the extension saves:
- The normalized page `url` (removes tracking parameters like `utm_*`, `gclid`, and `fbclid`; drops normal `#section` hashes; keeps `#/` and `#!` SPA routes; keeps only `q`, `tbm`, and `udm` for Google Search).
- The `pageTitle`, trimmed `selectedText`, and up to **30 characters before (`prefix`) and after (`suffix`)** the selection.

When you return to the page:
1. `anchor.js` walks all visible text nodes inside `document.body` (ignoring `script`, `style`, `noscript`, `template`, `textarea`, `title`, `head`, and StickyDot's own Shadow DOM host) and builds one whitespace-collapsed string mapped back to the real DOM text nodes. Because it flattens text nodes continuously, selections that cross **bold text** or **links** still match as one string.
2. It searches for all occurrences of `selectedText` (case-sensitive first, then case-insensitive fallback).
3. If the text appears more than once, each candidate is scored by how many characters of `prefix` match backwards from the start and how many characters of `suffix` match forwards from the end. The highest-scoring visible match wins.
4. It converts the winning start/end indices back into a DOM `Range` and positions the dot right beside it using `getClientRects()`.
5. A **300ms debounced `MutationObserver`** re-checks when late content loads (ignoring StickyDot's own DOM changes), and a `popstate` / `hashchange` + `500ms` URL check handles SPA navigation.
6. If the text still cannot be found, the note is **never deleted**—it stays stored and is listed in the popup under **Text not found**.

### 2. How Login Works
1. From the extension popup or React dashboard, you send name/email/password to `POST /api/auth/register` or email/password to `POST /api/auth/login`. Both routes are rate-limited (`20` requests per `15` minutes).
2. The server hashes passwords with `bcryptjs` (cost `10`) and never returns the `password` field (`select: false` on the schema).
3. On success, the server returns a signed **JWT** (valid for `7d`) containing the user's ID in `sub`.
4. **In the extension:** the JWT is saved in `chrome.storage.local` **only** by the background service worker, which calls `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`. Content scripts cannot read `chrome.storage` directly and never receive the token—every API call goes through the background worker.
5. **In the dashboard:** the JWT is stored in `localStorage` under `stickydot_dashboard_token` and sent in `Authorization: Bearer <token>`.
6. On every protected route, the server verifies the token and scopes queries to `req.user.id`. If a token expires (`401`), the dashboard returns you to the login screen with a message, and the extension keeps your local notes safe until you sign in again.

### 3. How Offline Sync Works
1. Every note gets a `clientId` UUID when created in the extension. MongoDB enforces a unique index on `(userId, clientId)`, so retrying a `POST /api/notes` request returns the existing note instead of creating a duplicate.
2. When you save a note in the extension, it is written to `chrome.storage.local` immediately with `syncStatus: "pending"` and an `updatedAt` timestamp.
3. The background service worker then runs `runSync` (and also retries every **1 minute** via `chrome.alarms`, on Chrome startup, or when you click **Sync now**):
   - **Step 1 — Deletes first (tombstones):** Any note deleted locally adds an entry to `stickydot_deleted_queue`. Pending deletes are sent first, and during the same sync cycle the merge step ignores those `clientId`s so a deleted note can never reappear.
   - **Step 2 — Creates & edits:** Uploads pending notes via `POST /api/notes` (new) or `PUT /api/notes/:id` (existing), including `content`, `drawing`, `backgroundColor`, `position`, `size`, and `updatedAt`.
   - **Step 3 — Pull & merge:** Fetches `GET /api/notes` and merges with local notes. If a note was edited both locally and on the dashboard, **the newer `updatedAt` wins** (both on the server `PUT` check and during local merge).
4. If the server is offline, the note stays saved locally and shows **Not synced**. If a drawing exceeds the server's limits (`200` strokes, `15,000` total points, or `1mb` request body), that note shows a clear error without blocking other notes from syncing.
5. On logout, the popup warns first if any changes are unsynced. After confirmation, it clears the signed-in user's cached notes and tombstones so the next user never sees them.

---

## Folder Structure

```text
sticky-notes/
├── PROJECT_RULES.md           # Project constraints and architecture rules
├── README.md
├── .gitignore                 # Ignores node_modules, dist, .env, logs
│
├── extension/                 # Chrome extension (Manifest V3, JS, Vite)
│   ├── package.json
│   ├── vite.config.js         # Builds content.js, background.js, popup.js as IIFEs
│   ├── public/
│   │   ├── manifest.json
│   │   └── popup.html
│   ├── src/
│   │   ├── anchor.js          # Prefix/suffix text context capture & restoration
│   │   ├── background.js      # Service worker: storage, JWT, API calls, sync, alarms
│   │   ├── config.js          # Single place for API_URL (http://localhost:5000)
│   │   ├── constants.js       # 6 paper colours, legacy colour map, fonts, sizes
│   │   ├── content.js         # Selection listener, dots, Shadow DOM host, SPA watcher
│   │   ├── docUtils.js        # Pure TipTap JSON helpers & legacy text migration
│   │   ├── drawing.js         # perfect-freehand vector strokes, eraser, undo/redo
│   │   ├── editor.js          # TipTap editor setup + custom FontSize extension
│   │   ├── icons.js           # Inline Lucide SVG icons
│   │   ├── noteUI.js          # Paper note card, Write/Draw toolbars, drag/resize
│   │   ├── popup.css
│   │   ├── popup.js           # Auth UI, local upload offer, site toggle, unfound list
│   │   ├── styles.css         # Shadow DOM styles
│   │   ├── sync.js            # Pure sync engine (tombstones, conflict resolution)
│   │   └── url.js             # Shared normalizeUrl helper
│   └── tests/
│       ├── step3.test.js      # URL normalization & context matching tests
│       ├── step4b.test.js     # Vector drawing, undo/redo, eraser, doc utils tests
│       ├── step4c.test.js     # Paper palette, sizes & legacy colour mapping tests
│       └── step6.test.js      # Sync payload, tombstones, conflicts, limits tests
│
├── server/                    # Backend API (Node.js, Express, MongoDB/Mongoose)
│   ├── .env.example
│   ├── package.json
│   ├── src/
│   │   ├── app.js             # Express app, CORS, JSON limit, routes, /api/health
│   │   ├── index.js           # Loads .env, connects MongoDB, starts server
│   │   ├── config/db.js       # Mongoose connection helper
│   │   ├── middleware/
│   │   │   ├── auth.js        # JWT signing & Bearer verification
│   │   │   └── errorHandler.js
│   │   ├── models/
│   │   │   ├── Note.js
│   │   │   └── User.js
│   │   ├── routes/
│   │   │   ├── auth.js
│   │   │   └── notes.js
│   │   └── utils/
│   │       ├── constants.js   # Palette, size bounds, validation limits
│   │       ├── url.js         # Matching normalizeUrl rules
│   │       └── validation.js  # Input, TipTap JSON, drawing, regex-escape helpers
│   └── tests/
│       └── api.test.js        # Integration tests with mongodb-memory-server
│
└── client/                    # Web dashboard (React, Vite, JS)
    ├── .env.example
    ├── index.html
    ├── package.json
    ├── vite.config.js         # Dev server on port 5173
    └── src/
        ├── App.jsx
        ├── api.js             # Fetch wrapper reading VITE_API_URL
        ├── constants.js       # Paper palette, safe http/https URL helper
        ├── drawing.js         # perfect-freehand SVG path helpers
        ├── main.jsx
        ├── styles.css
        ├── tiptapExtensions.js
        ├── components/
        │   ├── DrawingView.jsx
        │   ├── Icons.jsx
        │   ├── NoteCard.jsx
        │   ├── NoteEditorModal.jsx
        │   └── TipTapContent.jsx
        └── pages/
            ├── AuthPage.jsx
            └── Dashboard.jsx
```

---

## Setup Steps (Windows PowerShell)

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+ or v20/v22 LTS recommended — `npm run dev` uses built-in `node --watch`)
- [Git](https://git-scm.com/)
- Google Chrome
- A free [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) cluster (or local MongoDB)

### 1. Clone the repository
```powershell
git clone https://github.com/AkshatPrashar/sticky-notes.git
cd sticky-notes
```

### 2. Set up MongoDB Atlas
1. Create a free M0 cluster on MongoDB Atlas.
2. Under **Database Access**, create a database user with a username and password. (Avoid special characters in the password, or URL-encode them.)
3. Under **Network Access**, add your current IP address (or `0.0.0.0/0` temporarily for a college demo).
4. Click **Connect → Drivers** and copy your connection string. Replace `<password>` with your database user's password and add a database name (for example, `.../stickydot?retryWrites=true&w=majority`).

### 3. Configure and start the backend (`/server`)
```powershell
cd server
npm install
Copy-Item .env.example .env
notepad .env
```
In `.env`, set your real `MONGO_URI` and a long random `JWT_SECRET`. You can generate a random secret locally with:
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
Start the backend (leave this PowerShell window open):
```powershell
npm run dev
```
Verify MongoDB is connected in a second PowerShell window:
```powershell
Invoke-RestMethod http://localhost:5000/api/health
```
You should see `ok: True`, `dbConnected: True`, `status: connected`.

### 4. Build and load the Chrome extension (`/extension`)
From the repo root in a new PowerShell window:
```powershell
cd extension
npm install
npm run build
```
1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select the `extension\dist` folder.

### 5. Start the React dashboard (`/client`)
From the repo root in a new PowerShell window:
```powershell
cd client
npm install
Copy-Item .env.example .env
npm run dev
```
*(Creating `client\.env` is optional when the backend runs on `http://localhost:5000`, because that is already the default.)*

Open **`http://localhost:5173`** in Chrome.

---

## Environment Variables

| File | Variable | Example value | Description |
| :--- | :--- | :--- | :--- |
| `server/.env` | `PORT` | `5000` | Port the Express API listens on |
| `server/.env` | `MONGO_URI` | `mongodb://127.0.0.1:27017/stickydot` | MongoDB local or Atlas connection string |
| `server/.env` | `JWT_SECRET` | `replace-this-with-a-long-random-secret` | Secret used to sign and verify JWT tokens |
| `server/.env` | `CLIENT_URL` | `http://localhost:5173` | Allowed dashboard origin for CORS (comma-separated for multiple) |
| `client/.env` | `VITE_API_URL` | `http://localhost:5000` | Base URL of the Express API used by the dashboard |

Never commit real `.env` files. They are excluded by `.gitignore`.

For the Chrome extension, the backend URL is set in one file: `extension/src/config.js` (`API_URL = 'http://localhost:5000'`), with matching permission in `extension/public/manifest.json` (`host_permissions`).

---

## API Routes

Protected routes require the header `Authorization: Bearer <token>`.

| Method | Route | Login needed | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | No | Returns `{ ok, dbConnected, status }` (`200` connected, `503` disconnected) |
| `POST` | `/api/auth/register` | No (rate-limited) | Creates a new user account, hashes password, returns JWT and user |
| `POST` | `/api/auth/login` | No (rate-limited) | Verifies email/password, returns JWT and user |
| `GET` | `/api/auth/me` | Yes | Returns the currently signed-in user's profile |
| `POST` | `/api/notes` | Yes | Creates a note (idempotent by `userId` + `clientId`; retries return `200` with `duplicate: true`) |
| `GET` | `/api/notes` | Yes | Lists your notes. Supports `?url=`, `?color=` (name or hex), `?search=` (or `?q=`), and `?sort=newest\|oldest` |
| `GET` | `/api/notes/:id` | Yes | Fetches one note owned by you (`404` if missing or owned by another user) |
| `PUT` | `/api/notes/:id` | Yes | Updates a note owned by you (keeps newer server edit on stale `updatedAt`) |
| `PATCH` | `/api/notes/:id` | Yes | Same update handler as `PUT` |
| `DELETE` | `/api/notes/:id` | Yes | Deletes a note owned by you (`404` if missing or owned by another user) |

---

## Database Schema

### `User`
| Field | Type | Notes |
| :--- | :--- | :--- |
| `name` | String | Required, trimmed, max `80` chars |
| `email` | String | Required, unique, lowercase, trimmed, max `160` chars |
| `password` | String | Required, stored as `bcryptjs` hash, `select: false` (hidden by default) |
| `createdAt`, `updatedAt` | Date | Added automatically via Mongoose `timestamps: true` |

### `Note`
| Field | Type | Notes |
| :--- | :--- | :--- |
| `userId` | ObjectId (`ref: 'User'`) | Required, indexed |
| `clientId` | String | Required, trimmed, max `100` chars; unique per user with `(userId, clientId)` |
| `url` | String | Required, indexed, normalized, max `2048` chars |
| `pageTitle` | String | Default `""`, max `300` chars |
| `selectedText` | String | Default `""`, max `5000` chars |
| `prefix` | String | Default `""`, max `200` chars (extension saves up to `30` chars) |
| `suffix` | String | Default `""`, max `200` chars (extension saves up to `30` chars) |
| `content` | Mixed (Object) | TipTap JSON document (`type: "doc"`), max `200 KB` |
| `plainText` | String | Plain-text copy derived from `content` for search, max `20000` chars |
| `drawing` | Mixed (Object) | Vector strokes `{ version: 1, strokes: [...] }` (max `200` strokes, `2000` pts/stroke, `15000` total pts) |
| `backgroundColor` | String | Default `#FFF3B8` (one of the 6 paper colours) |
| `position` | `{ x: Number, y: Number }` | Optional saved drag coordinates, default `null` |
| `size` | `{ width: Number, height: Number }` | Default `{ width: 320, height: 300 }` (clamped `280–1200` × `220–1000`) |
| `createdAt`, `updatedAt` | Date | Added automatically via Mongoose `timestamps: true` |

Allowed `backgroundColor` values:
`#FFF3B8` (Butter), `#FFE0CC` (Peach), `#FBDDE3` (Rose), `#DDEBD3` (Sage), `#D8E9F7` (Sky), `#FAF8F3` (Paper).

---

## Running the Tests

### Extension unit & sync tests (27 tests)
```powershell
cd extension
npm test
```
Covers URL normalization, duplicate context matching, drawing save/restore/undo/redo/eraser, paper palette & legacy colour mapping, full-field sync payloads, tombstones, last-write-wins conflicts, `401` expiry safety, and drawing size limit warnings.

### Backend integration tests (10 tests)
```powershell
cd server
npm test
```
Uses `mongodb-memory-server` and `supertest` — it does **not** connect to or modify your real MongoDB Atlas database. Covers health check, register/login/`/me`, idempotent retries, drawing-only notes, input validation, URL/Google Search/colour/regex-safe search/sorting, cross-user access blocking, auth rate limiting, CORS (`CLIENT_URL` and `chrome-extension://`), and stale-edit conflict handling.

*(The React client does not have automated unit tests yet; verify it with `cd client && npm run build`.)*

---

## Installing the Extension from a ZIP (For Friends)

If you want to share the built extension without making friends run Node.js:

1. On your machine, build the extension:
   ```powershell
   cd extension
   npm install
   npm run build
   ```
2. Right-click the `extension\dist` folder → **Compress to ZIP file** (for example, `stickydot-extension.zip`).
3. Send the ZIP to your friend.
4. Your friend unzips it somewhere they won't delete it (for example, `Documents\stickydot-extension`).
5. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the unzipped folder containing `manifest.json`.
6. They can use notes **locally right away** without any backend. To sync notes to a backend, they either need their own backend running at `http://localhost:5000`, or you must update `extension/src/config.js` and `host_permissions` in `extension/public/manifest.json` before building the ZIP.

---

## Troubleshooting

- **`bad auth` / `MongoServerError: bad auth`:**
  Check the username and password in `server\.env`'s `MONGO_URI`. Make sure you replaced `<password>` (without the angle brackets) and URL-encoded any special characters like `@`, `#`, `/`, or `:`. Also confirm the user exists under MongoDB Atlas → **Database Access**.

- **Server offline / `Could not reach the server`:**
  Make sure `npm run dev` is running inside `server\` and test `Invoke-RestMethod http://localhost:5000/api/health`. If you changed `PORT`, update `extension/src/config.js` (and rebuild) and `client/.env`.

- **`Unknown message type`:**
  The open webpage tab is still running an older copy of `content.js` or talking to a stale service worker after an update. Open `chrome://extensions`, click **Reload** (`↻`) on **StickyDot**, then refresh the webpage tab (`F5` or `Ctrl+R`).

- **Old version still showing:**
  In `extension\`, make sure you ran `npm run build` after pulling new changes. Then reload **StickyDot** on `chrome://extensions` and hard-refresh the website (`Ctrl+Shift+R`). For the dashboard, restart `npm run dev` in `client\` and hard-refresh `http://localhost:5173`.

- **`git pull` blocked by `package-lock.json`:**
  If you haven't intentionally added new packages locally, restore the lockfile before pulling:
  ```powershell
  git checkout -- extension/package-lock.json server/package-lock.json client/package-lock.json
  git pull origin main
  ```
  (Or run `git stash`, `git pull origin main`, and review if needed.)

- **Port 5000 already in use (`EADDRINUSE`):**
  Another terminal or app is already using port `5000`. Find and stop it in PowerShell:
  ```powershell
  netstat -ano | findstr :5000
  taskkill /PID <PID_NUMBER> /F
  ```
  Alternatively, set a different `PORT` (e.g. `5001`) in `server\.env` and match it in `client\.env` and `extension/src/config.js`.

---

## Known Limitations

- **Chrome's own pages:** Extensions cannot inject into `chrome://` pages, extension settings, or the Chrome Web Store.
- **Built-in PDF viewer:** Chrome's PDF viewer does not allow normal content-script text selection or dot anchoring.
- **Websites that edit or remove text:** If an article updates or removes the exact quoted phrase, StickyDot keeps the note safely and lists it under **Text not found** in the popup instead of guessing a random spot.
- **Cross-site backend URL:** Currently points to `http://localhost:5000` by default (suitable for local development and college demos; a deployed API requires updating `config.js`, `manifest.json`, and `VITE_API_URL`).
- **View-only drawings on the dashboard:** Drawings created in the extension display crisply and stay safe during text edits on the dashboard, but editing/drawing strokes on the dashboard is not implemented.
- **Drawing size limits:** Notes are capped at `200` strokes, `2,000` points per stroke, `15,000` total points, and `1mb` per request payload.
- **Retry interval:** Background offline sync retries run once per minute via `chrome.alarms` (or immediately when clicking **Sync now** / saving a note).
- **Accessibility features not built yet:** Keyboard-only dot navigation, a keyboard shortcut to add a note, read-aloud (`speechSynthesis`), and high-contrast mode are planned next.

---

## Future Scope

- Keyboard accessibility: shortcut to add a note, Tab/Enter to open dots, Escape to close notes, read-aloud with `speechSynthesis`, and high-contrast / large-text modes.
- Drawing editor directly inside the React dashboard.
- One-click jump/scroll highlight to a note when opening a page from the dashboard.
- Deployed backend & dashboard (with configurable server URL in the extension options page).
- Demo seed script and `VIVA.md` study guide.
- Exporting notes to Markdown or JSON.

---

## Screenshots

Place your screenshots inside `docs/screenshots/` using these exact file names:

| File path | What to capture |
| :--- | :--- |
| `docs/screenshots/extension-write-mode.png` | A sticky note open in Write mode on a webpage (showing dot and floating toolbar) |
| `docs/screenshots/extension-draw-mode.png` | A sticky note open in Draw mode with pen and highlighter strokes over text |
| `docs/screenshots/extension-popup.png` | The extension popup showing account status, site toggle, and/or unfound notes |
| `docs/screenshots/dashboard-login.png` | The dashboard login / register screen |
| `docs/screenshots/dashboard-grid.png` | The dashboard grid showing multiple paper colours, formatted text, and drawings |
| `docs/screenshots/dashboard-editor.png` | The edit modal showing TipTap formatting and the view-only drawing preview |
| `docs/screenshots/dashboard-mobile.png` | The dashboard on a narrow phone viewport |

---

## Team Members

- **[Team Member 1 Name]** — [Roll Number / Role]
- **[Team Member 2 Name]** — [Roll Number / Role]
- **[Team Member 3 Name]** — [Roll Number / Role]

*(Replace these placeholders with your group's details.)*

---

## Credits

This project was built with **Google Antigravity**.
