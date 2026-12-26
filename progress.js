// progress.js - loads and saves each study mini-app's localStorage progress
import {
  db, collection, doc, setDoc, deleteDoc,
  getDocsFromServer, getDocsFromCache, waitForPendingWrites
} from "./firebase.js";
import { addLog } from "./app.js";
import { rebuildValue, buildKvWrite, keyId } from "./codec.js";

export { rebuildValue };

const SERVER_WAIT_MS = 6000;
const SAVE_DELAY_MS = 1000;
const pending = new Map();
let changeCount = 0;
let syncListener = null;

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

export function watchSync(callback) {
  syncListener = callback;
  tell("Waiting");
  checkSynced();
}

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
  }
  return values;
}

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
    const data = buildKvWrite(item.key, item.oldValue, item.newValue);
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
    item.newValue = newValue;
  } else {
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
  if (item) clearTimeout(item.timer);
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
