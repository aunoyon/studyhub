// transfer.js - "Export everything" to one file, and "Import" it
import { db, doc, setDoc, deleteDoc } from "./firebase.js";
import { flushAll } from "./progress.js";
import { loadHtml } from "./store.js";
import { isPlainObject, keyId, fullDoc } from "./kv.js";
import {
  userCollection, readServer, readApps, readKvDocs, valuesOf, gzipPieces,
  needInternet, writeSet
} from "./backup-data.js";

const isUsageDoc = (id) => /^usage-\d{4}-\d{2}$/.test(id);
const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text);

// Builds the whole backup text. Any failed read throws: no partial file.
export async function buildExport(uid) {
  flushAll();
  const list = await readApps(uid);
  const progress = await valuesOf(await readKvDocs(uid, list.map((item) => item.id)));
  const meta = await readServer(userCollection(uid, "meta"));
  const saved = meta.docs.find((item) => item.id === "settings");

  const apps = [];
  const skipped = [];
  for (const item of list) {
    let html;
    try {
      html = await loadHtml(uid, item.id);
    } catch (err) {
      if (!err.missingFile) throw err;
      skipped.push(String(item.name || item.id)); // its file is not in the account
      continue;
    }
    apps.push({
      id: item.id,
      name: String(item.name || "App"),
      category: String(item.category || ""),
      pinned: Boolean(item.pinned),
      order: Number(item.order) || 0,
      deleted: Boolean(item.deleted),
      html
    });
  }
  // App usage history.
  const study = Object.fromEntries(meta.docs.filter((item) => isUsageDoc(item.id)).map((item) => [item.id, item.data()]));
  const text = JSON.stringify({
    studyhubExport: 1,
    apps,
    progress,
    settings: saved ? saved.data() : {},
    study
  });
  return { text, count: apps.length, skipped };
}

function goodId(id) {
  return typeof id === "string" && id !== "" && id.length <= 1500 && !id.includes("/") &&
    id !== "." && id !== ".." && !/^__.*__$/.test(id);
}

// Checks the whole file before anything is written.
export function parseBackup(text) {
  const wrong = new Error("This is not a good Study Hub backup file.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw wrong;
  }
  if (!isPlainObject(data) || ![1, 2].includes(data.studyhubExport)) throw wrong;
  if (!Array.isArray(data.apps) || !isPlainObject(data.progress) || !isPlainObject(data.settings)) throw wrong;

  const apps = data.apps.map((item) => {
    if (!isPlainObject(item) || !goodId(item.id) || typeof item.name !== "string" ||
      typeof item.html !== "string" || item.html === "") throw wrong;
    return {
      id: item.id,
      name: item.name,
      html: item.html,
      category: typeof item.category === "string" ? item.category : "",
      pinned: item.pinned === true,
      order: Number.isFinite(item.order) ? item.order : 0,
      deleted: item.deleted === true
    };
  });
  for (const [appId, values] of Object.entries(data.progress)) {
    if (!goodId(appId) || !isPlainObject(values)) throw wrong;
    if (!Object.values(values).every((value) => typeof value === "string")) throw wrong;
  }
  return { ...data, apps };
}

// The usage days of the file, never lower than what the account already counted.
function usageDays(fromFile, current) {
  const days = {};
  for (const [day, list] of Object.entries(fromFile?.days || {})) {
    if (!isDay(day) || !isPlainObject(list)) continue;
    for (const [appId, item] of Object.entries(list)) {
      if (!goodId(appId) || !isPlainObject(item)) continue;
      const entry = {};
      for (const field of ["s", "n", "last"]) {
        const value = Math.max(Number(item[field]) || 0, Number(current?.days?.[day]?.[appId]?.[field]) || 0);
        if (value > 0) entry[field] = value;
      }
      // An empty map in a merge write would wipe the saved one, so it is left out.
      if (Object.keys(entry).length) (days[day] ||= {})[appId] = entry;
    }
  }
  return days;
}

// Keeps the same ids. Deletes no apps and no progress keys.
export async function importBackup(uid, data) {
  needInternet();
  flushAll();
  const existing = new Map((await readApps(uid)).map((item) => [item.id, item]));
  const meta = await readServer(userCollection(uid, "meta"));
  const saved = new Map(meta.docs.map((item) => [item.id, item.data()]));
  const ver = Date.now().toString(36);

  // Prepare everything before writing anything.
  const packed = [];
  for (const item of data.apps) packed.push(await gzipPieces(item.html));
  const known = new Set([...existing.keys(), ...data.apps.map((item) => item.id)]);
  const entries = [];
  for (const [appId, values] of Object.entries(data.progress)) {
    if (!known.has(appId)) continue;
    for (const [key, value] of Object.entries(values)) {
      entries.push([doc(db, "users", uid, "apps", appId, "kv", keyId(key)), await fullDoc(key, value)]);
    }
  }

  const writes = writeSet("Could not import everything");
  data.apps.forEach((item, n) => {
    const { pieces, size } = packed[n];
    const chunk = (v, i) => doc(db, "users", uid, "apps", item.id, "chunks", v + "_" + i);
    pieces.forEach((piece, i) => writes.add(setDoc(chunk(ver, i), { data: piece })));
    writes.add(setDoc(doc(db, "users", uid, "apps", item.id), {
      name: item.name,
      category: item.category,
      pinned: item.pinned,
      order: item.order,
      ver,
      chunkCount: pieces.length,
      size,
      deleted: item.deleted,
      updatedAtMs: Date.now()
    }));
    const old = existing.get(item.id);
    if (old && old.ver !== ver) {
      for (let i = 0; i < old.chunkCount; i++) writes.add(deleteDoc(chunk(old.ver, i)));
    }
  });
  for (const [ref, value] of entries) writes.add(setDoc(ref, value));

  if (Object.keys(data.settings).length > 0) {
    const settings = { ...data.settings };
    // Folders made since the file was saved stay.
    const folders = [saved.get("settings")?.categories, settings.categories].filter(Array.isArray).flat();
    if (folders.length) settings.categories = Array.from(new Set(folders));
    writes.add(setDoc(doc(db, "users", uid, "meta", "settings"), settings, { merge: true }));
  }
  for (const [name, value] of Object.entries(isPlainObject(data.study) ? data.study : {})) {
    if (!isUsageDoc(name)) continue;
    const days = usageDays(value, saved.get(name));
    if (Object.keys(days).length) {
      writes.add(setDoc(doc(db, "users", uid, "meta", name), { days }, { merge: true }));
    }
  }
  return writes.finish(30000);
}
// END OF FILE: transfer.js
