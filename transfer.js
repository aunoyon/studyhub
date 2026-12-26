// transfer.js - Full Vault Export (v2) & Verified Import (supports v1 and v2 backups)
import { db, doc, setDoc, deleteDoc } from "./firebase.js";
import { flushAll } from "./progress.js";
import { flushOS } from "./os-state.js";
import { loadHtml } from "./store.js";
import {
  userCollection, readServer, readApps, readProgress, readMetaDocs, readNotesServer,
  gzipPieces, kvData, keyId, isPlainObject, needInternet, send, waitSaved
} from "./backup-data.js";

export async function buildExport(uid) {
  flushAll();
  flushOS();
  const [list, meta, notes] = await Promise.all([
    readApps(uid),
    readMetaDocs(uid),
    readNotesServer(uid)
  ]);
  const progress = await readProgress(uid, list);

  const apps = [];
  for (const item of list) {
    apps.push({
      id: item.id,
      name: item.name,
      category: item.category || "",
      folderId: item.folderId || "",
      pinned: Boolean(item.pinned),
      order: typeof item.order === "number" ? item.order : 0,
      deleted: Boolean(item.deleted),
      html: await loadHtml(uid, item.id)
    });
  }

  const payload = {
    studyhubExport: 2,
    exportedAt: new Date().toISOString(),
    apps,
    progress,
    settings: meta.settings || {},
    meta,
    notes
  };
  localStorage.setItem("studyhub_last_export_ms", String(Date.now()));
  return {
    text: JSON.stringify(payload, null, 2),
    count: apps.length,
    notesCount: notes.length
  };
}

function goodId(id) {
  return typeof id === "string" && id !== "" && !id.includes("/") &&
    id !== "." && id !== ".." && !/^__.*__$/.test(id);
}

export function parseBackup(text) {
  const wrong = new Error("This is not a valid StudyHub backup file.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw wrong;
  }
  if (!isPlainObject(data) || (data.studyhubExport !== 1 && data.studyhubExport !== 2)) {
    throw wrong;
  }
  if (!Array.isArray(data.apps) || !isPlainObject(data.progress)) throw wrong;
  if (!isPlainObject(data.settings)) throw wrong;

  for (const item of data.apps) {
    if (!isPlainObject(item) || !goodId(item.id)) throw wrong;
    if (typeof item.name !== "string" || typeof item.html !== "string") throw wrong;
    if (typeof item.category !== "string" || typeof item.pinned !== "boolean") throw wrong;
    if (typeof item.order !== "number" || typeof item.deleted !== "boolean") throw wrong;
    if (item.html === "") throw wrong;
  }
  for (const [appId, values] of Object.entries(data.progress)) {
    if (!goodId(appId) || !isPlainObject(values)) throw wrong;
    if (!Object.values(values).every((value) => typeof value === "string")) throw wrong;
  }
  if (data.studyhubExport === 2) {
    if (data.notes !== undefined && !Array.isArray(data.notes)) throw wrong;
    if (data.meta !== undefined && !isPlainObject(data.meta)) throw wrong;
  }
  return data;
}

export function summarizeBackup(data) {
  const apps = data.apps.length;
  const notes = Array.isArray(data.notes) ? data.notes.length : 0;
  const meta = data.meta || {};
  const books = Array.isArray(meta.os_workspace?.books) ? meta.os_workspace.books.length : 0;
  const mistakes = Array.isArray(meta.os_mistakes?.items) ? meta.os_mistakes.items.length : 0;
  const vocab = Array.isArray(meta.os_vocab?.words) ? meta.os_vocab.words.length : 0;
  return { version: data.studyhubExport, apps, notes, books, mistakes, vocab };
}

export async function importBackup(uid, data) {
  needInternet();
  flushAll();
  flushOS();
  const existing = new Map((await readApps(uid)).map((item) => [item.id, item]));
  const ver = Date.now().toString(36);

  const packed = [];
  for (const item of data.apps) packed.push(await gzipPieces(item.html));

  data.apps.forEach((item, n) => {
    const { pieces, size } = packed[n];
    const chunk = (v, i) => doc(db, "users", uid, "apps", item.id, "chunks", v + "_" + i);
    pieces.forEach((piece, i) => {
      send(setDoc(chunk(ver, i), { data: piece }), "Could not import app file chunk");
    });
    send(
      setDoc(doc(db, "users", uid, "apps", item.id), {
        name: item.name,
        category: item.category,
        folderId: item.folderId || "",
        pinned: item.pinned,
        order: item.order,
        ver,
        chunkCount: pieces.length,
        size,
        deleted: item.deleted,
        updatedAtMs: Date.now()
      }),
      "Could not import app"
    );
    const old = existing.get(item.id);
    if (old && old.ver !== ver) {
      for (let i = 0; i < (old.chunkCount || 0); i++) {
        send(deleteDoc(chunk(old.ver, i)), "Could not remove old app chunk");
      }
    }
  });

  const known = new Set([...existing.keys(), ...data.apps.map((item) => item.id)]);
  for (const [appId, values] of Object.entries(data.progress)) {
    if (!known.has(appId)) continue;
    for (const [key, value] of Object.entries(values)) {
      const ref = doc(db, "users", uid, "apps", appId, "kv", keyId(key));
      send(setDoc(ref, kvData(key, value)), "Could not import app progress");
    }
  }

  if (data.studyhubExport === 2 && isPlainObject(data.meta)) {
    for (const [docId, docData] of Object.entries(data.meta)) {
      if (goodId(docId) && isPlainObject(docData)) {
        send(setDoc(doc(db, "users", uid, "meta", docId), docData, { merge: true }), "Could not import OS data");
      }
    }
  } else if (Object.keys(data.settings).length > 0) {
    send(setDoc(doc(db, "users", uid, "meta", "settings"), data.settings, { merge: true }), "Could not import settings");
  }

  if (data.studyhubExport === 2 && Array.isArray(data.notes)) {
    for (const note of data.notes) {
      if (!isPlainObject(note) || !goodId(note.id)) continue;
      const { id, ...rest } = note;
      send(setDoc(doc(db, "users", uid, "notes", id), rest, { merge: true }), "Could not import note");
    }
  }

  return waitSaved(30000);
}
