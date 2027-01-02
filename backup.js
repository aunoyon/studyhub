// backup.js - daily backups of app progress, restore, and the two erase buttons
import {
  db, doc, setDoc, deleteDoc, terminate, clearIndexedDbPersistence, signOutUser
} from "./firebase.js";
import { flushAll } from "./progress.js";
import { addLog } from "./app.js";
import { withTimeout, dayText } from "./ui.js";
import { keyId, fullDoc } from "./kv.js";
import {
  userCollection, needInternet, readServer, readApps, readKvDocs, valuesOf,
  gzipPieces, gunzipPieces, writeSet, waitSaved
} from "./backup-data.js";

const KEEP_DAILY = 30;
const KEEP_SAFETY = 5; // copies made just before a restore

const isSafety = (id) => id.includes("-before-restore-");
const snapshotRef = (uid, id) => doc(db, "users", uid, "snapshots", id);
const snapshotChunkRef = (uid, id, i) => doc(db, "users", uid, "snapshots", id, "chunks", String(i));

// Newest first.
export async function listSnapshots(uid) {
  const result = await readServer(userCollection(uid, "snapshots"));
  return result.docs
    .map((item) => ({ id: item.id, chunkCount: item.data().chunkCount || 0 }))
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

// Pieces first, the snapshot's own document last.
async function writeSnapshot(uid, id, progress) {
  const { pieces } = await gzipPieces(JSON.stringify({ snapshotVersion: 5, progress }));
  const writes = writeSet("Could not save the backup");
  pieces.forEach((piece, i) => writes.add(setDoc(snapshotChunkRef(uid, id, i), { data: piece })));
  writes.add(setDoc(snapshotRef(uid, id), { chunkCount: pieces.length, createdAtMs: Date.now() }));
  await writes.finish(15000);
}

// Deletes old backups in the background.
function remove(uid, old) {
  const gone = (ref) => deleteDoc(ref).catch((err) => addLog("Could not remove an old backup", err, true));
  for (const item of old) {
    for (let i = 0; i < item.chunkCount; i++) gone(snapshotChunkRef(uid, item.id, i));
    gone(snapshotRef(uid, item.id));
  }
}

// Returns "made", "exists" or "none" (no apps yet).
export async function makeDailySnapshot(uid) {
  flushAll();
  const today = dayText();
  const list = await listSnapshots(uid);
  if (list.some((item) => item.id === today)) return "exists"; // never overwrite

  // If any read fails this throws, and nothing is saved.
  const apps = await readApps(uid);
  if (apps.length === 0) return "none";
  const progress = await valuesOf(await readKvDocs(uid, apps.map((item) => item.id)));
  await writeSnapshot(uid, today, progress);
  remove(uid, list.filter((item) => !isSafety(item.id)).slice(KEEP_DAILY - 1));
  return "made";
}

async function readSnapshot(uid, id) {
  const info = (await listSnapshots(uid)).find((item) => item.id === id);
  if (!info) throw new Error("This backup was not found.");
  const result = await readServer(userCollection(uid, "snapshots", id, "chunks"));
  const byId = new Map(result.docs.map((item) => [item.id, item.data().data]));
  const pieces = [];
  for (let i = 0; i < info.chunkCount; i++) {
    if (!byId.has(String(i))) throw new Error("Part of this backup is missing.");
    pieces.push(byId.get(String(i)));
  }
  return JSON.parse(await gunzipPieces(pieces));
}

// Makes progress exactly like the backup. Returns true if it reached the server.
export async function restoreSnapshot(uid, id) {
  flushAll();
  const backup = await readSnapshot(uid, id);
  // Versions 2 and up keep progress inside; the first backups were progress only.
  const progress = backup.snapshotVersion ? backup.progress || {} : backup;
  const apps = new Set((await readApps(uid)).map((item) => item.id));
  const appIds = Object.keys(progress).filter((appId) => apps.has(appId)); // not deleted forever

  // Read and prepare everything first: if something fails, nothing has changed.
  const current = await readKvDocs(uid, appIds);
  const jobs = [];
  for (const appId of appIds) {
    const refs = new Map(current.get(appId).map((item) => [item.data().k, item.ref]));
    for (const [key, value] of Object.entries(progress[appId] || {})) {
      if (typeof value !== "string") continue;
      const ref = refs.get(key) || doc(db, "users", uid, "apps", appId, "kv", keyId(key));
      jobs.push([ref, await fullDoc(key, value)]);
      refs.delete(key);
    }
    for (const ref of refs.values()) jobs.push([ref, null]);
  }

  // Keep what is there now, so that this restore can be undone.
  const older = (await listSnapshots(uid)).filter((item) => isSafety(item.id));
  const time = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
  await writeSnapshot(uid, dayText() + "-before-restore-" + time, await valuesOf(current));
  remove(uid, older.slice(KEEP_SAFETY - 1));

  const writes = writeSet("Could not restore progress");
  // No merge: newer ticks must disappear.
  for (const [ref, data] of jobs) writes.add(data ? setDoc(ref, data) : deleteDoc(ref));
  return writes.finish(15000);
}

// Deletes apps, progress, usage history, settings and backups from the account.
// Returns false if the server has not confirmed it yet.
export async function deleteAllData(uid) {
  flushAll();
  needInternet();
  const writes = writeSet("Could not delete everything");
  const list = async (...path) => (await readServer(userCollection(uid, ...path))).docs;
  // Pieces first, so that an interrupted reset can simply be run again.
  for (const name of ["apps", "snapshots"]) {
    for (const item of await list(name)) {
      for (const part of name === "apps" ? ["chunks", "kv"] : ["chunks"]) {
        (await list(name, item.id, part)).forEach((piece) => writes.add(deleteDoc(piece.ref)));
      }
      writes.add(deleteDoc(item.ref));
    }
  }
  (await list("meta")).forEach((item) => writes.add(deleteDoc(item.ref)));
  return writes.finish(60000);
}

function removeHubFlags() {
  Object.keys(localStorage)
    .filter((key) => key.startsWith("hub_"))
    .forEach((key) => localStorage.removeItem(key));
}

export async function eraseDevice() {
  flushAll();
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
    if ("caches" in window) await caches.delete("studyhub-shared"); // files shared into the app
  } catch (err) {
    addLog("Could not erase the saved data", err, true);
    window.alert(
      "Could not erase. Close all other Study Hub tabs and the installed app, " +
      "then sign in and erase again."
    );
  }
  window.location.reload();
  return true;
}
// END OF FILE: backup.js
