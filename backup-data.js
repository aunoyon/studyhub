// backup-data.js - small tools shared by backups, export, import and trash
import {
  db, collection, getDocsFromServer, waitForPendingWrites, Bytes
} from "./firebase.js";
import { addLog } from "./app.js";
import { rebuildValue } from "./progress.js";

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

// Never wait for a write on the screen: offline it does not finish.
export function send(promise, message) {
  promise.catch((err) => addLog(message, err, true));
}

export function needInternet() {
  if (!navigator.onLine) throw new Error("Connect to the internet first.");
}

// Always asks the server, so we never work with half-loaded data.
export function readServer(ref) {
  needInternet();
  return withTimeout(getDocsFromServer(ref), SERVER_WAIT_MS);
}

// true = everything on this device has reached the server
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

// ---------- the next part must work the same way as progress.js ----------

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function flatten(value, path, out) {
  if (isPlainObject(value) && Object.keys(value).length > 0) {
    for (const name of Object.keys(value)) flatten(value[name], [...path, name], out);
  } else {
    out.push([JSON.stringify(path), JSON.stringify(value)]);
  }
  return out;
}

// The whole kv document for one key: {k, f} for an object, {k, s} for anything else.
export function kvData(key, text) {
  let value = null;
  try {
    value = JSON.parse(text);
  } catch {
    // a plain string
  }
  if (!isPlainObject(value)) return { k: key, s: text };
  return { k: key, f: Object.fromEntries(flatten(value, [], [])) };
}

export function keyId(key) {
  if (key === "") return "%";
  const id = encodeURIComponent(key);
  if (id === "." || id === ".." || /^__.*__$/.test(id)) {
    return id.replace(/\./g, "%2E").replace(/_/g, "%5F");
  }
  return id;
}

// ---------- reading everything ----------

// All apps, including the ones in the trash.
export async function readApps(uid) {
  const snapshot = await readServer(userCollection(uid, "apps"));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

// Everything about your studying (all of "meta" except the settings), by name.
export async function readStudy(uid) {
  const snapshot = await readServer(userCollection(uid, "meta"));
  return Object.fromEntries(snapshot.docs.filter((item) => item.id !== "settings").map((item) => [item.id, item.data()]));
}

// { appId: { key: string } } for every app in the list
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
// END OF FILE: backup-data.js
