// store.js - keeps study HTML mini-app files in Firestore with gzip chunking
import {
  db, collection, doc, getDoc, getDocFromCache,
  setDoc, updateDoc, deleteDoc, onSnapshot, Bytes
} from "./firebase.js";
import { addLog } from "./app.js";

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

function send(promise, message) {
  promise.catch((err) => addLog(message, err, true));
}

async function gzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzipText(parts) {
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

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
    // Not cached yet
  }
  return getDoc(ref);
}

export function watchApps(uid, callback) {
  return onSnapshot(
    appsCollection(uid),
    (snapshot) => {
      const apps = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => !item.deleted)
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (a.order || 0) - (b.order || 0));
      callback(apps);
    },
    (err) => addLog("Could not load your app list", err, true)
  );
}

export async function addApp(uid, file, name, category = "", folderId = "") {
  const { pieces, size } = await packFile(file);
  const ref = doc(appsCollection(uid));
  const now = Date.now();
  const ver = now.toString(36);

  writeChunks(uid, ref.id, ver, pieces);
  send(
    setDoc(ref, {
      name,
      category,
      folderId: folderId || "",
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
  return ref.id;
}

export async function replaceApp(uid, appId, file) {
  const { pieces, size } = await packFile(file);
  const snap = await readCacheFirst(appRef(uid, appId));
  const old = snap.data();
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
  for (let i = 0; i < (old.chunkCount || 0); i++) {
    send(deleteDoc(chunkRef(uid, appId, old.ver, i)), "Could not remove the old app file");
  }
}

export function updateApp(uid, appId, fields) {
  send(
    updateDoc(appRef(uid, appId), { ...fields, updatedAtMs: Date.now() }),
    "Could not update the app"
  );
}

async function readHtml(uid, appId, info) {
  if (!info) throw new Error("This app was not found.");
  const parts = [];
  for (let i = 0; i < info.chunkCount; i++) {
    const snap = await readCacheFirst(chunkRef(uid, appId, info.ver, i));
    if (!snap.exists()) {
      throw new Error("Part of this app is missing. Connect to the internet and try again.");
    }
    parts.push(snap.data().data.toUint8Array());
  }
  return gunzipText(parts);
}

export async function loadHtml(uid, appId) {
  const ref = appRef(uid, appId);
  try {
    return await readHtml(uid, appId, (await readCacheFirst(ref)).data());
  } catch {
    return readHtml(uid, appId, (await getDoc(ref)).data());
  }
}
