// backup.js - daily backups, restore, and safe sign-out
import {
  db, doc, setDoc, deleteDoc, terminate, clearIndexedDbPersistence, signOutUser
} from "./firebase.js";
import { flushAll } from "./progress.js";
import { addLog } from "./app.js";
import {
  userCollection, needInternet, readServer, readApps, readProgress, gzipPieces, gunzipPieces,
  kvData, keyId, send, waitSaved, withTimeout, readStudy
} from "./backup-data.js";

const KEEP = 30;

// The phone's own date, like 2026-12-26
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

// Newest first.
export async function listSnapshots(uid) {
  const result = await readServer(userCollection(uid, "snapshots"));
  return result.docs
    .map((item) => ({ date: item.id, chunkCount: item.data().chunkCount }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// Returns "made", "exists" or "none" (no apps yet).
export async function makeDailySnapshot(uid) {
  flushAll();
  const date = today();
  const list = await listSnapshots(uid);
  if (list.some((item) => item.date === date)) return "exists"; // never overwrite

  // If any read fails this throws, and nothing is saved.
  const apps = await readApps(uid);
  const study = await readStudy(uid);
  const syllabus = study.syllabus;
  if (apps.length === 0 && Object.keys(study).length === 0) return "none";
  const progress = await readProgress(uid, apps);
  const { pieces } = await gzipPieces(JSON.stringify({
    snapshotVersion: 4, progress, syllabus: syllabus || {}, study
  }));

  // Pieces first, snapshot document last.
  pieces.forEach((piece, i) => {
    send(setDoc(snapshotChunkRef(uid, date, i), { data: piece }), "Could not save the backup");
  });
  send(
    setDoc(snapshotRef(uid, date), { chunkCount: pieces.length, createdAtMs: Date.now() }),
    "Could not save the backup"
  );

  // Keep 30 (today's and 29 older ones). Delete the rest with their pieces.
  for (const old of list.slice(KEEP - 1)) {
    for (let i = 0; i < old.chunkCount; i++) {
      send(deleteDoc(snapshotChunkRef(uid, old.date, i)), "Could not remove an old backup");
    }
    send(deleteDoc(snapshotRef(uid, old.date)), "Could not remove an old backup");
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

// Makes progress exactly like the backup. Returns true if it reached the server.
export async function restoreSnapshot(uid, date) {
  flushAll();
  const backup = await readSnapshot(uid, date);
  // Versions 2 and 3 keep progress inside; the first backups were progress only.
  const progress = backup.snapshotVersion ? backup.progress || {} : backup;
  const apps = new Set((await readApps(uid)).map((item) => item.id));

  // Read everything first. If a read fails, nothing has been changed.
  const study = backup.snapshotVersion === 4 ? backup.study || {} : null;
  const current = study ? await readStudy(uid) : {};
  const jobs = [];
  for (const appId of Object.keys(progress)) {
    if (!apps.has(appId)) continue; // deleted forever since then
    const current = await readServer(userCollection(uid, "apps", appId, "kv"));
    jobs.push({ appId, values: progress[appId], current: current.docs });
  }

  for (const { appId, values, current } of jobs) {
    const refs = new Map(current.map((item) => [item.data().k, item.ref]));
    for (const [key, value] of Object.entries(values)) {
      const ref = refs.get(key) || doc(db, "users", uid, "apps", appId, "kv", keyId(key));
      // No merge: newer ticks must disappear.
      send(setDoc(ref, kvData(key, value)), "Could not restore progress");
      refs.delete(key);
    }
    for (const ref of refs.values()) {
      send(deleteDoc(ref), "Could not restore progress");
    }
  }
  if (backup.snapshotVersion === 3) {
    const ref = doc(db, "users", uid, "meta", "syllabus");
    send(setDoc(ref, backup.syllabus || {}), "Could not restore the syllabus");
  }
  if (study) {
    // No merge: each part goes back exactly as it was. Parts made later are emptied.
    for (const name of new Set([...Object.keys(study), ...Object.keys(current)])) {
      send(setDoc(doc(db, "users", uid, "meta", name), study[name] || {}), "Could not restore your study data");
    }
  }
  return waitSaved(15000);
}

// Deletes apps, progress, study data, settings and backups from the account.
// Returns false if the server has not confirmed it yet.
export async function deleteAllData(uid) {
  flushAll();
  needInternet();
  const gone = (ref) => send(deleteDoc(ref), "Could not delete everything");
  const list = async (...path) => (await readServer(userCollection(uid, ...path))).docs;
  // Pieces first, so that an interrupted reset can simply be run again.
  for (const name of ["apps", "snapshots"]) {
    for (const item of await list(name)) {
      for (const part of name === "apps" ? ["chunks", "kv"] : ["chunks"]) {
        (await list(name, item.id, part)).forEach((piece) => gone(piece.ref));
      }
      gone(item.ref);
    }
  }
  (await list("meta")).forEach((item) => gone(item.ref));
  return waitSaved(60000);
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
