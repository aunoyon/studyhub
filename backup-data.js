// backup-data.js - small tools shared by backups, export, import and trash
import {
  db, collection, getDocsFromServer, waitForPendingWrites, Bytes
} from "./firebase.js";
import { addLog } from "./app.js";
import { withTimeout } from "./ui.js";
import { gzip, gunzipText, decodeValue } from "./kv.js";

const CHUNK_SIZE = 900000;
const SERVER_WAIT_MS = 30000;
const AT_ONCE = 6; // apps read at the same time

export function userCollection(uid, ...path) {
  return collection(db, "users", uid, ...path);
}

export function needInternet() {
  if (!navigator.onLine) throw new Error("Connect to the internet first.");
}

// Always asks the server, so we never work with half-loaded data.
export function readServer(ref) {
  needInternet();
  return withTimeout(getDocsFromServer(ref), SERVER_WAIT_MS,
    "Your account did not answer. Check your internet and try again.");
}

const inTime = (promise, ms) => withTimeout(promise, ms).then(() => true, () => false);

// true = everything on this device has reached the server
export const waitSaved = (ms) => inTime(waitForPendingWrites(db), ms);

// Collects writes, so a refused one is never reported as success.
// Offline writes do not finish, so nothing waits for them one by one.
export function writeSet(what) {
  const writes = [];
  let refused = 0;
  return {
    add(promise) {
      writes.push(promise.catch((err) => {
        refused += 1;
        addLog(what, err, true);
      }));
    },
    // true = the server has it all, false = still on its way
    async finish(ms) {
      const saved = await inTime(Promise.all(writes), ms);
      if (refused) throw new Error(what + ". The server refused " + refused + " of the changes. The Log has the details.");
      return saved;
    }
  };
}

export async function gzipPieces(text) {
  const packed = await gzip(text);
  const pieces = [];
  for (let start = 0; start < packed.length; start += CHUNK_SIZE) {
    pieces.push(Bytes.fromUint8Array(packed.slice(start, start + CHUNK_SIZE)));
  }
  return { pieces, size: new TextEncoder().encode(text).length };
}

export const gunzipPieces = (pieces) => gunzipText(pieces.map((piece) => piece.toUint8Array()));

// ---------- reading everything ----------

// All apps, including the ones in the trash.
export async function readApps(uid) {
  const snapshot = await readServer(userCollection(uid, "apps"));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

// appId -> the progress documents of that app
export async function readKvDocs(uid, appIds) {
  const out = new Map();
  for (let start = 0; start < appIds.length; start += AT_ONCE) {
    await Promise.all(appIds.slice(start, start + AT_ONCE).map(async (appId) => {
      out.set(appId, (await readServer(userCollection(uid, "apps", appId, "kv"))).docs);
    }));
  }
  return out;
}

// Those documents as { appId: { key: value } }
export async function valuesOf(kvDocs) {
  const all = Object.create(null);
  for (const [appId, docs] of kvDocs) {
    const values = Object.create(null);
    for (const entry of docs) {
      const data = entry.data();
      if (typeof data.k !== "string") continue;
      const value = await decodeValue(data);
      if (value !== undefined) values[data.k] = value;
    }
    all[appId] = values;
  }
  return all;
}
// END OF FILE: backup-data.js
