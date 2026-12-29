// transfer.js - "Export everything" to one file, and "Import" it
import { db, doc, setDoc, deleteDoc } from "./firebase.js";
import { flushAll } from "./progress.js";
import { loadHtml } from "./store.js";
import {
  userCollection, readServer, readApps, readProgress, gzipPieces,
  kvData, keyId, isPlainObject, needInternet, send, waitSaved
} from "./backup-data.js";

// Builds the whole backup text. Any failed read throws: no partial file.
export async function buildExport(uid) {
  flushAll();
  const list = await readApps(uid);
  const progress = await readProgress(uid, list);
  const meta = await readServer(userCollection(uid, "meta"));
  const saved = meta.docs.find((item) => item.id === "settings");
  const syllabus = meta.docs.find((item) => item.id === "syllabus");

  const apps = [];
  for (const item of list) {
    apps.push({
      id: item.id,
      name: item.name,
      category: item.category,
      pinned: item.pinned,
      order: item.order,
      deleted: item.deleted,
      html: await loadHtml(uid, item.id)
    });
  }
  // Marks, exams, plan and study diary.
  const study = Object.fromEntries(meta.docs.filter((item) => isStudyDoc(item.id)).map((item) => [item.id, item.data()]));
  const text = JSON.stringify({
    studyhubExport: 1,
    apps,
    progress,
    settings: saved ? saved.data() : {},
    syllabus: syllabus ? syllabus.data() : {},
    study
  });
  return { text, count: apps.length };
}

function goodId(id) {
  return typeof id === "string" && id !== "" && !id.includes("/") &&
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
  return data;
}

// Keeps the same ids. Deletes no apps and no progress keys.
export async function importBackup(uid, data) {
  needInternet();
  flushAll();
  const existing = new Map((await readApps(uid)).map((item) => [item.id, item]));
  const ver = Date.now().toString(36);

  // Compress every file before writing anything.
  const packed = [];
  for (const item of data.apps) packed.push(await gzipPieces(item.html));

  data.apps.forEach((item, n) => {
    const { pieces, size } = packed[n];
    const chunk = (v, i) => doc(db, "users", uid, "apps", item.id, "chunks", v + "_" + i);
    pieces.forEach((piece, i) => {
      send(setDoc(chunk(ver, i), { data: piece }), "Could not import an app file");
    });
    send(
      setDoc(doc(db, "users", uid, "apps", item.id), {
        name: item.name,
        category: item.category,
        pinned: item.pinned,
        order: item.order,
        ver,
        chunkCount: pieces.length,
        size,
        deleted: item.deleted,
        updatedAtMs: Date.now()
      }),
      "Could not import an app"
    );
    const old = existing.get(item.id);
    if (old && old.ver !== ver) {
      for (let i = 0; i < old.chunkCount; i++) {
        send(deleteDoc(chunk(old.ver, i)), "Could not remove an old app file");
      }
    }
  });

  const known = new Set([...existing.keys(), ...data.apps.map((item) => item.id)]);
  for (const [appId, values] of Object.entries(data.progress)) {
    if (!known.has(appId)) continue;
    for (const [key, value] of Object.entries(values)) {
      const ref = doc(db, "users", uid, "apps", appId, "kv", keyId(key));
      send(setDoc(ref, kvData(key, value)), "Could not import progress");
    }
  }
  if (Object.keys(data.settings).length > 0) {
    const ref = doc(db, "users", uid, "meta", "settings");
    send(setDoc(ref, data.settings, { merge: true }), "Could not import settings");
  }
  // Only the study tracker entries in the file are changed; the others stay.
  const tracker = trackerFrom(data.syllabus);
  if (tracker) {
    const ref = doc(db, "users", uid, "meta", "syllabus");
    send(setDoc(ref, tracker, { merge: true }), "Could not import the study tracker");
  }
  for (const [name, value] of Object.entries(isPlainObject(data.study) ? data.study : {})) {
    const part = withoutEmpty(value);
    if (isStudyDoc(name) && isPlainObject(part) && Object.keys(part).length) {
      send(setDoc(doc(db, "users", uid, "meta", name), part, { merge: true }), "Could not import your study data");
    }
  }
  return waitSaved(30000);
}

const isStudyDoc = (id) => /^(topicinfo|exams|plan|log-\d{4}-\d{2})$/.test(id);

// An empty map in a merge write would wipe the saved one, so it is left out.
function withoutEmpty(value) {
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    const next = withoutEmpty(item);
    if (!isPlainObject(next) || Object.keys(next).length) out[key] = next;
  }
  return out;
}

const goodKey = (id) => typeof id === "string" && /^[a-z0-9_]{1,40}$/.test(id) && !/^__.*__$/.test(id);
const goodName = (v) => typeof v === "string" && v !== "" && v.length <= 200;

// The parts of the file's study tracker that look right, or null.
function trackerFrom(saved) {
  if (!isPlainObject(saved)) return null;
  const rules = {
    ticks: (v) => [1, 2, 3].includes(v),
    last: (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v),
    subjects: (v) => isPlainObject(v) && (goodName(v.n) ? typeof v.o === "number"
      : typeof v.color === "string" || typeof v.icon === "string"), // your colour for a BCS subject
    topics: (v) => isPlainObject(v) && goodName(v.n) && typeof v.o === "number" && goodKey(v.s)
  };
  const out = {};
  for (const [field, ok] of Object.entries(rules)) {
    const entries = Object.entries(isPlainObject(saved[field]) ? saved[field] : {})
      .filter(([id, value]) => goodKey(id) && ok(value));
    if (entries.length) out[field] = Object.fromEntries(entries);
  }
  return Object.keys(out).length ? out : null;
}
// END OF FILE: transfer.js
