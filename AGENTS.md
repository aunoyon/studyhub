# AGENTS.md — StudyHub OS v2 (BCS Command Center)

> **Purpose:** This file is the single source of truth for any AI coding assistant or developer working on **StudyHub OS v2**. Read this completely before making edits so you preserve offline-first sync, existing module contracts, DOM bindings, and BCS-specific features.

---

## 1. Project Overview
- **Name:** StudyHub OS v2 (BCS Command Center)
- **Goal:** An offline-first, 5-year personal Study Operating System built as a zero-build **Progressive Web App (PWA)** for **Bangladesh Civil Service (BCS)** preparation (50th/51st BCS updated syllabus & marks).
- **Stack:** Vanilla ES Modules (`.js`), pure HTML5 (`index.html`), pure CSS3 (`style.css`, `hub.css`), Service Worker (`sw.js`), **Firebase v13.5.1** (Auth + Firestore with `persistentLocalCache` unlimited offline cache).
- **Hosting:** Static hosting (GitHub Pages at `aunoyon/studyhub`, root deployment). **No bundler, no npm, no build step**—keep everything directly runnable in the browser.

---

## 2. File Map (24 Files)

| File | Responsibility | Key Exports / Contracts |
| :--- | :--- | :--- |
| `index.html` | Full 8-tab app shell, viewer overlay, Universal Trash & System Log modals | Contains every DOM ID bound by `app.js`, `hub.js`, `organize.js`, `settings.js`, `backup-ui.js`, `trash.js` |
| `style.css` | 3-theme design tokens (`light`, `paper`, `dark`), `--font-size` scaling (`14px`–`20px`), responsive layouts | Uses `[data-theme="..."]` on `<html>` |
| `hub.css` | Mini-Apps Vault cards, progress bar, full-screen sandboxed viewer styles | Loaded alongside `style.css` |
| `manifest.json` | PWA metadata (`theme_color: #1d4ed8`, `icon.svg`) | Must stay in sync with `sw.js` |
| `icon.svg` | Vector PWA icon | Referenced in `manifest.json` and `index.html` |
| `sw.js` | Service Worker (`CACHE_NAME = "studyhub-os-v2"`) | Precaches all 23 runtime assets + Firebase `13.5.1` SDK; **3-second weak-internet fallback** |
| `config.js` | Firebase Web App config object | Do **not** overwrite with dummy values |
| `firebase.js` | Initializes Firebase Auth + Firestore with unlimited offline cache | `db`, `doc`, `setDoc`, `onSnapshot`, `signInWithGoogle`, `signOutUser`, `watchAuth`, `watchNotes`, `addNote`, `updateNote`, `patchNote` |
| `app.js` | Main runtime controller (auth, logs, 8 tabs, bilingual UI, timer, bookshelf, syllabus, Cornell notes, mistakes, vocab, OMR exam sim) | Exports `addLog(message, err, isError)` (imported by 11+ modules) |
| `os-state.js` | Offline-first Firestore state manager for `meta/*` docs with 800ms debounced writes | Exports `flushOS()`, `makeId()`, `todayKey()`, `getOSState()`, `onOSStateChange()`, `startOSState()`, `stopOSState()`, `mutateWorkspace()`, `mutateMistakes()`, `mutateVocab()`, `nextLeitnerMs()` |
| `settings.js` | Theme (`light`/`paper`/`dark`), text size, language (`bilingual`/`en`/`bn`), daily goal, MVD streak target, revision day | `getSettings()`, `onSettingsChange()` |
| `hub.js` | Sandboxed HTML Mini-Apps launcher & CRUD | `initHub()` |
| `organize.js` | Mini-app categories, search, filtering, and global folder sync | `setFolderOptions()`, `setAppFolderFilter()` |
| `store.js` | Gzip-chunked storage of uploaded `.html` mini-apps in Firestore | Uses `codec.js` |
| `bridge.js` | Synced `localStorage` bridge between host OS and sandboxed mini-app iframes | Syncs `hub_progress` (`{ done, total }`) |
| `progress.js` | Displays mini-app completion bars | Reads `hub_progress` |
| `codec.js` | Compression/decompression helpers for HTML mini-app storage | Used by `store.js` |
| `offline.js` | Persistent storage request & offline status badge | `getStorageStatus()`, `askToKeepData()` |
| `backup.js` | Automated 30-day rolling daily cloud snapshots | Calls `flushOS()` |
| `backup-data.js` | Snapshot serialization helpers | Used by `backup.js` & `transfer.js` |
| `backup-ui.js` | UI bindings for restore, export, import, erase | Binds `#snapDate`, `#restoreBtn`, `#exportBtn`, `#importBtn`, `#eraseBtn` |
| `transfer.js` | Full vault `.json` export & import (backward-compatible with v1 & v2 backups) | Calls `flushOS()` |
| `trash.js` | Universal Trash modal for soft-deleted notes & mini-apps | Binds `#trashBtn`, `#trashModal`, `#trashList`, `#closeTrashBtn`, `#trashStatus` |
| `README.md` | End-user deployment & mini-app contract guide | Keep concise for humans |

---

## 3. Data & Firestore Schema

All user data lives strictly under `/users/{uid}/`:

### `users/{uid}/meta/os_workspace`
```json
{
  "schemaVersion": 2,
  "folders": [{ "id": "fld_bangla", "name": "Bangla (বাংলা)", "icon": "📕", "color": "#dc2626", "createdAtMs": 0 }],
  "books": [{ "id": "bk_...", "title": "...", "author": "...", "folderId": "...", "totalPages": 300, "currentPage": 0, "status": "reading|planned|completed", "priority": "core|reference", "notes": "...", "updatedAtMs": 0 }],
  "syllabus": [{ "id": "sub_bangla", "stage": "preli", "name": "...", "bn": "...", "marks": 30, "writtenMarks": 200, "folderId": "...", "topics": [{ "id": "...", "title": "...", "status": "todo|learning|revised|mastered", "confidence": 0, "revisionCount": 0, "lastReviewedMs": 0, "nextReviewMs": 0 }] }],
  "roadmap": [{ "id": "rm_1", "phase": "Phase 1", "title": "...", "done": false }],
  "sessions": [{ "id": "ses_...", "date": "YYYY-MM-DD", "minutes": 45, "subjectId": "...", "note": "...", "createdAtMs": 0 }],
  "exams": [{ "id": "exm_...", "title": "...", "subjectId": "...", "total": 200, "correct": 130, "wrong": 20, "skipped": 50, "negMark": 0.5, "netScore": 120, "date": "YYYY-MM-DD", "createdAtMs": 0 }],
  "updatedAtMs": 0
}
```

### `users/{uid}/meta/os_mistakes`
```json
{
  "schemaVersion": 2,
  "items": [{ "id": "mst_...", "subjectId": "...", "topic": "...", "reason": "Concept gap", "question": "...", "yourAnswer": "...", "correctAnswer": "...", "box": 1, "resolved": false, "nextReviewMs": 0, "createdAtMs": 0 }],
  "updatedAtMs": 0
}
```

### `users/{uid}/meta/os_vocab`
```json
{
  "schemaVersion": 2,
  "words": [{ "id": "voc_...", "term": "...", "meaning": "...", "category": "english|idiom|bangla|constitution", "example": "...", "box": 1, "nextReviewMs": 0, "createdAtMs": 0 }],
  "updatedAtMs": 0
}
```

### Notes Collection (`users/{uid}/notes/{noteId}`)
Supports `title`, `text`, `vaultType` (`general|cornell|formula|constitution|written`), `folderId`, `subjectId`, `tags[]`, `cornell[]` (`{ q, a }`), `pinned`, `deleted` (soft delete to Universal Trash), `createdAtMs`, `updatedAtMs`.

---

## 4. Core Invariants & Rules (Do Not Break)

1. **Zero-Build Mandate:** Do not introduce `package.json`, TypeScript, React, or Vite unless explicitly asked. Keep all imports relative (`./file.js`).
2. **Service Worker Sync (`sw.js`):** Whenever you add, rename, or remove a file, update `APP_FILES` and bump `CACHE_NAME` (e.g., `studyhub-os-v2` → `studyhub-os-v3`) so existing PWA installs refresh cleanly.
3. **Critical Exports:**
   - `app.js` **must** always export `addLog(message, err, isError)`.
   - `os-state.js` **must** always export `flushOS()`.
4. **Offline-First Writes:** Always mutate OS state via `mutateWorkspace()`, `mutateMistakes()`, or `mutateVocab()` so writes are debounced, persisted locally via Firestore's offline cache, and flushed on `visibilitychange` / `pagehide`.
5. **DOM ID Stability:** Never rename existing DOM IDs in `index.html` without updating every JS module that references them.
6. **Mini-App Bridge Contract:** Uploaded single-file `.html` mini-apps report progress via:
   ```js
   localStorage.setItem("hub_progress", JSON.stringify({ done: 12, total: 50 }));
   ```
7. **Theme & Accessibility:** Use CSS custom properties (`var(--bg)`, `var(--surface)`, `var(--text)`, `var(--primary)`, etc.) instead of hardcoded colors so all 3 themes (`light`, `paper`, `dark`) and scalable font sizes remain readable.
8. **Bilingual Support:** Preserve English + বাংলা (`bn`) compatibility in navigation labels, syllabus titles, and user-facing headings.

---

## 5. BCS Domain Rules
- **Preliminary Marks (200 total, 50th/51st updated):** Bangla `30`, English `30`, Bangladesh Affairs `25`, International Affairs `25`, Math `20`, Mental Ability `15`, General Science `15`, ICT `15`, Ethics `15`, Geography `10`.
- **Written Marks (900 total):** Bangla `200`, English `200`, Bangladesh Affairs `200`, International Affairs `100`, Math `50`, Mental Ability `50`, Science `60`, ICT `40`.
- **Negative Marking:** Default `-0.50` per wrong MCQ in the Exam Simulator.
- **Spaced Repetition:** Leitner 5-box intervals = `[1, 3, 7, 14, 30]` days (`LEITNER_DAYS` in `os-state.js`).

---

## 6. Checklist Before Committing Changes
- [ ] All relative ES module imports/exports match.
- [ ] Every `$("id")` / `getElementById("id")` exists in `index.html`.
- [ ] `sw.js` `APP_FILES` includes any new/renamed files and `CACHE_NAME` is bumped.
- [ ] `config.js` is untouched (no secrets accidentally leaked or cleared).
- [ ] Tested on both **Light / Paper / Dark** themes and mobile viewport width.