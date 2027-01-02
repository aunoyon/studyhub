// store.js - keeps the study app files in Firestore
import {
  db, collection, doc, getDoc, getDocFromCache,
  setDoc, updateDoc, deleteDoc, onSnapshot, Bytes
} from "./firebase.js";
import { addLog } from "./app.js";
import { gzip, gunzipText } from "./kv.js";

const CHUNK_SIZE = 900000;

function appsCollection(uid) {
  return collection(db, "users", uid, "apps");
}

function appRef(uid, appId) {
  return doc(db, "users", uid, "apps", appId);
}

function chunkRef(uid, appId, ver, i) {
  return doc(db, "users", uid, "apps", appId, "chunks", ver + "_" + i);
}

// Never wait for a write: offline it does not finish until internet returns.
function send(promise, message) {
  promise.catch((err) => addLog(message, err, true));
}

// Reads the chosen file and turns it into compressed pieces.
async function packFile(file) {
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("This file could not be read. Save it as a UTF-8 .html file and try again.");
  }
  if (bytes.length === 0) {
    throw new Error("This file is empty. Choose another file.");
  }
  const packed = await gzip(bytes);
  const pieces = [];
  for (let start = 0; start < packed.length; start += CHUNK_SIZE) {
    pieces.push(packed.slice(start, start + CHUNK_SIZE));
  }
  return { pieces, size: bytes.length };
}

function writeChunks(uid, appId, ver, pieces) {
  pieces.forEach((piece, i) => {
    send(
      setDoc(chunkRef(uid, appId, ver, i), { data: Bytes.fromUint8Array(piece) }),
      "Could not save part of the app file"
    );
  });
}

async function readCacheFirst(ref) {
  try {
    const cached = await getDocFromCache(ref);
    if (cached.exists()) return cached;
  } catch {
    // Not on this device yet. Ask the server below.
  }
  return getDoc(ref);
}

// Calls callback with the visible apps every time the list changes.
export function watchApps(uid, callback, onError) {
  return onSnapshot(
    appsCollection(uid),
    (snapshot) => {
      const apps = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => !item.deleted && typeof item.name === "string")
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
          (a.order || 0) - (b.order || 0));
      callback(apps);
    },
    (err) => {
      addLog("Could not load your app list", err, true);
      if (onError) onError(err);
    }
  );
}

export async function addApp(uid, file, name, category) {
  const { pieces, size } = await packFile(file);
  const ref = doc(appsCollection(uid));
  const now = Date.now();
  const ver = now.toString(36);

  // Pieces first, app document last.
  writeChunks(uid, ref.id, ver, pieces);
  send(
    setDoc(ref, {
      name,
      category,
      pinned: false,
      order: now,
      ver,
      chunkCount: pieces.length,
      size,
      deleted: false,
      updatedAtMs: now
    }),
    "Could not save the app"
  );
  return { id: ref.id, ver };
}

export async function replaceApp(uid, appId, file) {
  const { pieces, size } = await packFile(file);
  const old = (await readCacheFirst(appRef(uid, appId))).data();
  if (!old) {
    throw new Error("This app was not found. Reload the page and try again.");
  }
  const now = Date.now();
  const ver = now.toString(36);

  writeChunks(uid, appId, ver, pieces);
  send(
    updateDoc(appRef(uid, appId), {
      ver,
      chunkCount: pieces.length,
      size,
      updatedAtMs: now
    }),
    "Could not replace the app file"
  );
  for (let i = 0; i < old.chunkCount; i++) {
    send(deleteDoc(chunkRef(uid, appId, old.ver, i)), "Could not remove the old app file");
  }
}

// Used for trash, rename, pin, order and folders. "touch" marks a real change
// of the app (it moves it up when you sort by "Last changed").
export function updateApp(uid, appId, fields, { touch = false } = {}) {
  send(
    updateDoc(appRef(uid, appId), touch ? { ...fields, updatedAtMs: Date.now() } : fields),
    "Could not update the app"
  );
}

const notSaved = () => new Error(navigator.onLine
  ? "Part of this app is missing. Check your internet and try again."
  : "Connect to the internet once to open this app on this device.");

// The compressed pieces of one app, from this device or from the account.
async function readPieces(uid, appId, info) {
  if (!info) {
    throw new Error("This app was not found.");
  }
  const parts = [];
  for (let i = 0; i < info.chunkCount; i++) {
    let snap;
    try {
      snap = await readCacheFirst(chunkRef(uid, appId, info.ver, i));
    } catch (err) {
      if (!navigator.onLine) throw notSaved();
      throw err;
    }
    if (!snap.exists()) {
      const missing = notSaved();
      missing.missingFile = true; // the account does not have it
      throw missing;
    }
    parts.push(snap.data().data.toUint8Array());
  }
  if (parts.length === 0) {
    const missing = notSaved();
    missing.missingFile = true;
    throw missing;
  }
  return parts;
}

// Uses the copy on this device first, so a weak internet does not slow it down.
async function withApp(uid, appId, use) {
  const ref = appRef(uid, appId);
  try {
    return await use((await readCacheFirst(ref)).data());
  } catch {
    // The saved details may be old. Ask the server once.
    return use((await getDoc(ref)).data());
  }
}

export function loadHtml(uid, appId) {
  return withApp(uid, appId, async (info) => gunzipText(await readPieces(uid, appId, info)));
}

// Makes sure the file is on this device, without unpacking it. Gives its version.
export function cacheApp(uid, appId) {
  return withApp(uid, appId, async (info) => {
    await readPieces(uid, appId, info);
    return info.ver;
  });
}
// END OF FILE: store.js
