# StickyDot — Project Rules

## Overview
**StickyDot** is a minimal college project consisting of a Chrome extension and a MERN web dashboard. Users select text on any website and attach a sticky note to it. A small coloured dot appears beside the selected text, and clicking the dot opens the note. Notes sync to a MERN backend and can be managed in a React dashboard.

## Hard Rules (follow in every task)
- **Folders:** `/extension`, `/server`, `/client`
- **Extension:** Manifest V3, JavaScript, built with Vite
- **Server:** Node.js, Express, MongoDB with Mongoose
- **Client:** React with Vite
- **Forbidden technologies:** No Firebase, Next.js, TypeScript, or paid APIs
- **Code style:** Keep code simple, clear, and readable so students can explain every part during a viva
- **Secrets & config:** Keep secrets in `.env`, add `.env` to `.gitignore`, and provide `.env.example`
- **Scope control:** Build only what each prompt asks for — do not add unrequested features

## Architecture Rules (approved additions)
1. **No direct storage access in content scripts:** The content script must never call `chrome.storage` directly. It sends messages (`chrome.runtime.sendMessage`) to the background service worker, which handles all storage and API calls. In the background service worker, call `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` so content scripts cannot read the JWT.
2. **Note `clientId` for idempotency:** Every note gets a `clientId` (UUID generated with `crypto.randomUUID()`) in the extension from Step 2 onwards. In MongoDB, the compound index `(userId, clientId)` must be unique. If a create request is retried with the same `clientId`, the server must return the existing note instead of creating a duplicate.
3. **Self-contained `content.js`:** Configure Vite to bundle `content.js` into a single self-contained IIFE file with no `import` statements in the output.
4. **Drawings across later steps:**
   - **Step 5 (Backend):** Save and validate the `drawing` vector strokes field in MongoDB (in addition to `content` TipTap JSON, `backgroundColor`, `position`, and `size`). Allow notes that contain only a drawing (empty text content).
   - **Step 6 (Extension sync):** Sync the `drawing` field between the extension and backend through the background service worker.
   - **Step 7 (Dashboard):** Render saved drawings on dashboard note cards alongside the formatted text.

## Workflow
- Work one step at a time.
- After each step, stop, explain how to test it, and wait for the user to say `"next"`.
- Commit to Git only after the user confirms the step works.
