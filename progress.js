// progress.js - loads and saves each app's progress (its "localStorage")
import {
  db, collection, doc, setDoc, deleteDoc, deleteField,
  getDocsFromServer, getDocsFromCache, waitForPendingWrites
} from "./firebase.js";
import { addLog } from "./app.js";

const SERVER_WAIT_MS = 6000;
const SAVE_DELAY_MS = 1000;
const pending = new Map(); // one waiting save for each app key
let changeCount = 0;
let syncListener = null;
// Object keys the server holds as one piece of text (a newer trial version saved
// big apps that way). Their next save must write every part, not only changes.
const savedAsText = new Set();

// ---------- helpers ----------

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Returns the object if the text is a JSON object, otherwise null.
function parseObject(text) {
  if (typeof text !== "string") return null;
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

// Map of JSON.stringify(path) -> JSON.stringify(leaf)
function flatten(value, path = [], out = new Map()) {
  if (isPlainObject(value) && Object.keys(value).length > 0) {
    for (const name of Object.keys(value)) flatten(value[name], [...path, name], out);
  } else {
    out.set(JSON.stringify(path), JSON.stringify(value));
  }
  return out;
}

// Sets a normal property, even when the name is "__proto__".
function put(target, name, value) {
  Object.defineProperty(target, name, {
    value, writable: true, enumerable: true, configurable: true
  });
}

// Turns a saved kv document back into the app's string (undefined = no key).
export function rebuildValue(data) {
  if (typeof data.s === "string") return data.s;
  const entries = Object.entries(data.f || {})
    .map(([path, leaf]) => [JSON.parse(path), JSON.parse(leaf)])
    .sort((a, b) => a[0].length - b[0].length); // nested entries win
  if (entries.length === 0) return undefined;

  let root = {};
  for (const [path, leaf] of entries) {
    if (path.length === 0) {
      root = leaf;
      continue;
    }
    if (!isPlainObject(root)) root = {};
    let node = root;
    for (const name of path.slice(0, -1)) {
      if (!Object.prototype.hasOwnProperty.call(node, name) || !isPlainObject(node[name])) {
        put(node, name, {});
      }
      node = node[name];
    }
    put(node, path[path.length - 1], leaf);
  }
  return JSON.stringify(root);
}

// What to write when a value changes from oldValue to newValue (null = nothing).
function buildWrite(key, oldValue, newValue) {
  if (oldValue === newValue) return null;
  const newObject = parseObject(newValue);
  if (!newObject) return { k: key, s: newValue, f: deleteField() };

  const oldObject = parseObject(oldValue);
  const before = oldObject ? flatten(oldObject) : new Map();
  const after = flatten(newObject);
  const changes = [];
  for (const [path, leaf] of after) {
    if (before.get(path) !== leaf) changes.push([path, leaf]);
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changes.push([path, deleteField()]);
  }
  if (changes.length === 0) return null;
  return { k: key, f: Object.fromEntries(changes), s: deleteField() };
}

// Firestore does not allow a few ids, so those are written another way.
function keyId(key) {
  if (key === "") return "%";
  const id = encodeURIComponent(key);
  if (id === "." || id === ".." || /^__.*__$/.test(id)) {
    return id.replace(/\./g, "%2E").replace(/_/g, "%5F");
  }
  return id;
}

// ---------- sync badge ----------

function tell(status) {
  if (syncListener) syncListener(status);
}

function checkSynced() {
  if (pending.size > 0) return;
  const seen = changeCount;
  waitForPendingWrites(db).then(
    () => {
      if (seen === changeCount && pending.size === 0) tell("Synced");
    },
    (err) => addLog("Could not check the sync state", err, true)
  );
}

// callback gets "Waiting" or "Synced"
export function watchSync(callback) {
  syncListener = callback;
  tell("Waiting");
  checkSynced();
}

// ---------- loading ----------

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The server took too long.")), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export async function loadProgress(uid, appId) {
  flushAll();
  const flag = "hub_loaded_" + uid + "_" + appId;
  const kv = collection(db, "users", uid, "apps", appId, "kv");
  let snapshot = null;

  if (navigator.onLine) {
    try {
      snapshot = await withTimeout(getDocsFromServer(kv), SERVER_WAIT_MS);
      try {
        localStorage.setItem(flag, "1");
      } catch (err) {
        addLog("Could not remember this app on this device", err, true);
      }
    } catch (err) {
      addLog("Could not get progress from the server", err, true);
    }
  }
  if (!snapshot) {
    if (localStorage.getItem(flag) !== "1") {
      throw new Error("Connect once to open this app here");
    }
    snapshot = await getDocsFromCache(kv);
  }

  const values = Object.create(null);
  for (const item of snapshot.docs) {
    const data = item.data();
    const value = rebuildValue(data);
    if (value !== undefined) values[data.k] = value;
    const id = JSON.stringify([uid, appId, data.k]);
    if (typeof data.s === "string" && parseObject(data.s)) savedAsText.add(id);
    else savedAsText.delete(id);
  }
  return values;
}

// ---------- saving (never wait for a write) ----------

function send(startWrite) {
  const failed = (err) => addLog("Could not save app progress", err, true);
  try {
    startWrite().catch(failed);
  } catch (err) {
    failed(err);
  }
}

function kvRef(uid, appId, key) {
  return doc(db, "users", uid, "apps", appId, "kv", keyId(key));
}

function writeNow(id) {
  const item = pending.get(id);
  if (!item) return;
  clearTimeout(item.timer);
  pending.delete(id);
  send(() => {
    const oldValue = savedAsText.delete(id) ? null : item.oldValue;
    const data = buildWrite(item.key, oldValue, item.newValue);
    if (!data) return Promise.resolve();
    return setDoc(kvRef(item.uid, item.appId, item.key), data, { merge: true });
  });
}

export function saveKey(uid, appId, key, newValue, oldValue) {
  const id = JSON.stringify([uid, appId, key]);
  changeCount += 1;
  tell("Waiting");
  const item = pending.get(id);
  if (item) {
    item.newValue = newValue; // keep the first old value of the burst
  } else {
    // The timer is not restarted, so a busy app is still saved every second.
    const timer = setTimeout(() => {
      writeNow(id);
      checkSynced();
    }, SAVE_DELAY_MS);
    pending.set(id, { uid, appId, key, oldValue, newValue, timer });
  }
  if (document.visibilityState === "hidden") flushAll();
}

export function removeKey(uid, appId, key) {
  const id = JSON.stringify([uid, appId, key]);
  changeCount += 1;
  tell("Waiting");
  const item = pending.get(id);
  if (item) clearTimeout(item.timer); // or the old save would come back
  pending.delete(id);
  send(() => deleteDoc(kvRef(uid, appId, key)));
  checkSynced();
}

export function flushAll() {
  for (const id of Array.from(pending.keys())) writeNow(id);
  checkSynced();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushAll();
});
window.addEventListener("pagehide", flushAll);
// END OF FILE: progress.js
