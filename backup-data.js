// backup-data.js - shared Firestore server-read & gzip utilities for backup, export, import, trash
import {
  db, collection, getDocsFromServer, waitForPendingWrites, Bytes
} from "./firebase.js";
import { addLog } from "./app.js";
import { rebuildValue, kvData, keyId, isPlainObject } from "./codec.js";

export { kvData, keyId, isPlainObject };

const CHUNK_SIZE = 900000;
const SERVER_WAIT_MS = 30000;

export function userCollection(uid, ...path) {
  return collection(db, "users", uid, ...path);
}

export function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("It took too long. Try again.")), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function send(promise, message) {
  promise.catch((err) => addLog(message, err, true));
}

export function needInternet() {
  if (!navigator.onLine) throw new Error("Connect to the internet first.");
}

export function readServer(ref) {
  needInternet();
  return withTimeout(getDocsFromServer(ref), SERVER_WAIT_MS);
}

export async function waitSaved(ms) {
  try {
    await withTimeout(waitForPendingWrites(db), ms);
    return true;
  } catch {
    return false;
  }
}

export async function gzipPieces(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  const pieces = [];
  for (let start = 0; start < packed.length; start += CHUNK_SIZE) {
    pieces.push(Bytes.fromUint8Array(packed.slice(start, start + CHUNK_SIZE)));
  }
  return { pieces, size: new TextEncoder().encode(text).length };
}

export async function gunzipPieces(pieces) {
  const parts = pieces.map((piece) => piece.toUint8Array());
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

export async function readApps(uid) {
  const snapshot = await readServer(userCollection(uid, "apps"));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function readNotesServer(uid) {
  const snapshot = await readServer(userCollection(uid, "notes"));
  return snapshot.docs.map((item) => {
    const d = item.data();
    return {
      id: item.id,
      title: d.title || "",
      text: d.text || "",
      folderId: d.folderId || "",
      subjectId: d.subjectId || "",
      topicId: d.topicId || "",
      bookId: d.bookId || "",
      vaultType: d.vaultType || "",
      tags: Array.isArray(d.tags) ? d.tags : [],
      cornell: Array.isArray(d.cornell) ? d.cornell : [],
      pinned: Boolean(d.pinned),
      deleted: Boolean(d.deleted),
      createdAtMs: d.createdAtMs || Date.now(),
      updatedAtMs: d.updatedAtMs || d.createdAtMs || Date.now()
    };
  });
}

export async function readMetaDocs(uid) {
  const snapshot = await readServer(userCollection(uid, "meta"));
  const out = Object.create(null);
  for (const item of snapshot.docs) {
    out[item.id] = item.data();
  }
  return out;
}

export async function readProgress(uid, apps) {
  const all = Object.create(null);
  for (const item of apps) {
    const snapshot = await readServer(userCollection(uid, "apps", item.id, "kv"));
    const values = Object.create(null);
    for (const entry of snapshot.docs) {
      const data = entry.data();
      const value = rebuildValue(data);
      if (value !== undefined) values[data.k] = value;
    }
    all[item.id] = values;
  }
  return all;
}
