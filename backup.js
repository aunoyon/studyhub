// backup.js - automated 30-day rolling daily backups, restore, and safe device erase
import {
  db, doc, setDoc, deleteDoc, terminate, clearIndexedDbPersistence, signOutUser
} from "./firebase.js";
import { flushAll } from "./progress.js";
import { flushOS } from "./os-state.js";
import { addLog } from "./app.js";
import {
  userCollection, readServer, readApps, readProgress, readMetaDocs, readNotesServer,
  gzipPieces, gunzipPieces, kvData, keyId, send, waitSaved, withTimeout
} from "./backup-data.js";

const KEEP = 30;

export function today() {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return now.getFullYear() + "-" + two(now.getMonth() + 1) + "-" + two(now.getDate());
}

function snapshotRef(uid, date) {
  return doc(db, "users", uid, "snapshots", date);
}

function snapshotChunkRef(uid, date, i) {
  return doc(db, "users", uid, "snapshots", date, "chunks", String(i));
}

export async function listSnapshots(uid) {
  const result = await readServer(userCollection(uid, "snapshots"));
  return result.docs
    .map((item) => ({
      date: item.id,
      chunkCount: item.data().chunkCount || 0,
      version: item.data().version || 1
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// Returns "made", "exists", or "none"
export async function makeDailySnapshot(uid) {
  flushAll();
  flushOS();
  const date = today();
  const list = await listSnapshots(uid);
  if (list.some((item) => item.date === date)) return "exists";

  const [apps, meta, notes] = await Promise.all([
    readApps(uid),
    readMetaDocs(uid),
    readNotesServer(uid)
  ]);
  const progress = apps.length > 0 ? await readProgress(uid, apps) : {};

  if (apps.length === 0 && notes.length === 0 && Object.keys(meta).length === 0) {
    return "none";
  }

  const payload = {
    snapshotVersion: 2,
    date,
    progress,
    meta,
    notes
  };

  const { pieces } = await gzipPieces(JSON.stringify(payload));
  pieces.forEach((piece, i) => {
    send(setDoc(snapshotChunkRef(uid, date, i), { data: piece }), "Could not save daily backup chunk");
  });
  send(
    setDoc(snapshotRef(uid, date), {
      version: 2,
      chunkCount: pieces.length,
      createdAtMs: Date.now()
    }),
    "Could not save daily backup"
  );

  // Prune snapshots older than KEEP (30 days)
  for (const old of list.slice(KEEP - 1)) {
    for (let i = 0; i < old.chunkCount; i++) {
      send(deleteDoc(snapshotChunkRef(uid, old.date, i)), "Could not remove old backup chunk");
    }
    send(deleteDoc(snapshotRef(uid, old.date)), "Could not remove old backup");
  }
  return "made";
}

async function readSnapshot(uid, date) {
  const info = (await listSnapshots(uid)).find((item) => item.date === date);
  if (!info) throw new Error("This backup was not found.");
  const result = await readServer(userCollection(uid, "snapshots", date, "chunks"));
  const byId = new Map(result.docs.map((item) => [item.id, item.data().data]));
  const pieces = [];
  for (let i = 0; i < info.chunkCount; i++) {
    if (!byId.has(String(i))) throw new Error("Part of this backup is missing.");
    pieces.push(byId.get(String(i)));
  }
  return JSON.parse(await gunzipPieces(pieces));
}

// Restores both v1 (progress-only) and v2 (progress + OS meta + notes) snapshots safely.
export async function restoreSnapshot(uid, date) {
  flushAll();
  flushOS();
  const parsed = await readSnapshot(uid, date);
  const isV2 = parsed && parsed.snapshotVersion === 2;
  const progress = isV2 ? (parsed.progress || {}) : parsed;

  const apps = new Set((await readApps(uid)).map((item) => item.id));
  const jobs = [];
  for (const appId of Object.keys(progress)) {
    if (!apps.has(appId)) continue;
    const current = await readServer(userCollection(uid, "apps", appId, "kv"));
    jobs.push({ appId, values: progress[appId], current: current.docs });
  }

  for (const { appId, values, current } of jobs) {
    const refs = new Map(current.map((item) => [item.data().k, item.ref]));
    for (const [key, value] of Object.entries(values)) {
      const ref = refs.get(key) || doc(db, "users", uid, "apps", appId, "kv", keyId(key));
      send(setDoc(ref, kvData(key, value)), "Could not restore app progress");
      refs.delete(key);
    }
    for (const ref of refs.values()) {
      send(deleteDoc(ref), "Could not clean extra app key");
    }
  }

  if (isV2 && parsed.meta && typeof parsed.meta === "object") {
    for (const [docId, data] of Object.entries(parsed.meta)) {
      if (data && typeof data === "object") {
        send(setDoc(doc(db, "users", uid, "meta", docId), data), "Could not restore OS data");
      }
    }
  }

  if (isV2 && Array.isArray(parsed.notes)) {
    for (const note of parsed.notes) {
      if (!note || !note.id) continue;
      const { id, ...rest } = note;
      send(setDoc(doc(db, "users", uid, "notes", id), rest), "Could not restore note");
    }
  }

  return waitSaved(20000);
}

function removeHubFlags() {
  Object.keys(localStorage)
    .filter((key) => key.startsWith("hub_") || key.startsWith("studyhub_"))
    .forEach((key) => localStorage.removeItem(key));
}

export async function eraseDevice() {
  flushAll();
  flushOS();
  if (!(await waitSaved(5000))) {
    const sure = window.confirm(
      "Some changes are NOT synced yet. If you erase now, they will be LOST. Erase anyway?"
    );
    if (!sure) return false;
  }
  await signOutUser();
  try {
    await withTimeout(terminate(db), 8000);
    await withTimeout(clearIndexedDbPersistence(db), 8000);
    removeHubFlags();
  } catch (err) {
    addLog("Could not erase local data", err, true);
    window.alert(
      "Could not erase completely. Close all other StudyHub tabs, then sign in and erase again."
    );
  }
  window.location.reload();
  return true;
}
