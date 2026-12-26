# StudyHub OS v2 — BCS Command Center

An offline-first, 5-year personal Study OS built as a Progressive Web App (PWA) backed by Firebase Auth + Firestore (`persistentLocalCache` with unlimited offline cache).

## Key Features
- **Today / Command Center**: Focus timer (Pomodoro / Stopwatch), daily hour goal, minimum viable day streak, Friday/custom weekly revision day banner, due spaced-repetition queue, and 7-day study log chart.
- **Bookshelf & Folders**: Subject folders synced with Mini-Apps and Notes, book reading progress tracker (`+5p`, `+10p`, custom pages), status filters.
- **Sandboxed HTML Mini-Apps Vault**: Upload single-file `.html` study apps (gzip-chunked in Firestore), synced `localStorage` bridge (`hub_progress` progress bar support), pin/rename/reorder/replace/trash, and background offline download.
- **BCS Syllabus & Roadmap (50th/51st BCS Updated Marks)**: 200-mark Preliminary & 900-mark Written breakdown, high-yield topic mastery states (`Todo` → `Learning` → `Revised` → `Mastered`), and 6-phase mastery roadmap.
- **Active Recall & Cornell Notes**: Structured notes with subject/folder/vault tags, interactive hide/reveal Cornell Q&A cards, pinning, search, and soft-delete to Universal Trash.
- **Mistake Notebook & Vocab/Facts Vault**: Leitner spaced-repetition review boxes (1, 3, 7, 14, 30 days) with interactive flashcard flip drills.
- **BCS Exam Simulator**: Timed OMR MCQ practice & manual mock score logger with exact **-0.50 negative marking** and one-click logging to the Mistake Notebook.
- **3-2-1 Data Safety**: Automated 30-day rolling daily cloud snapshots, full vault JSON export/import (supports both v1 and v2 backups), Universal Trash, and safe local device erase.
- **Themes & Bilingual Mode**: Light, Paper (warm reading sepia), and Dark themes, customizable text size (`14px`–`20px`), and Bilingual / English / বাংলা labels.

## Deploy to GitHub Pages
1. Extract all files from `studyhub-os-v2.zip` into the root of your `aunoyon/studyhub` repository (replacing old files).
2. Confirm `config.js` contains your Firebase project configuration.
3. Ensure Firestore Security Rules allow your authenticated UID full access to `/users/{uid}/{document=**}`.
4. Push to `main` and reload the live site twice to activate the `studyhub-os-v2` Service Worker cache.

## Mini-App Progress Bar Contract
Inside any uploaded `.html` mini-app, save progress in `localStorage` and update:
```js
localStorage.setItem("hub_progress", JSON.stringify({ done: 12, total: 50 }));
```
StudyHub OS automatically syncs and displays the completion bar on the app card.
