// progress.js - loads and saves each app's progress (its "localStorage")
import {
  db, collection, doc, setDoc, deleteDoc,
  getDocsFromServer, getDocsFromCache, waitForPendingWrites
} from "./firebase.js";
import { addLog } from "./app.js";
import { toast, withTimeout } from "./ui.js";
import { keyId, changeDoc, decodeValue, parseObject } from "./kv.js";

const WAIT_WITH_COPY_MS = 6000; // there is a copy on this device to fall back on
const WAIT_NO_COPY_MS = 15000; // first time on this device: be patient
const SAVE_DELAY_MS = 1000;

const pending = new Map(); // id -> the save that is waiting
const preparing = new Map(); // id -> a big save still being compressed
// ids whose next save is not just the changes: "all" parts after a failed save,
// "whole" when the account holds the value in one piece, "replace" after a refusal.
const nextSave = new Map();
const failedIds = new Set(); // ids that the server refused
let changeCount = 0;
let syncListener = null;
let warned = false;

const idOf = (uid, appId, key) => JSON.stringify([uid, appId, key]);
const kvRef = (uid, appId, key) => doc(db, "users", uid, "apps", appId, "kv", keyId(key));

// ---------- sync badge: "Saving", "Synced", "Saved on device", "Not saved" ----------

function tell(status) {
  if (syncListener) syncListener(status);
}

function checkSynced() {
  if (pending.size > 0 || preparing.size > 0) return;
  if (failedIds.size > 0) {
    tell("Not saved");
    return;
  }
  if (!navigator.onLine) tell("Saved on device");
  const seen = changeCount;
  let waiting;
  try {
    waiting = waitForPendingWrites(db);
  } catch {
    return; // the database is closed: this device is being erased
  }
  waiting.then(
    () => {
      if (seen !== changeCount || pending.size || preparing.size) return;
      tell(failedIds.size ? "Not saved" : "Synced");
    },
    (err) => addLog("Could not check the sync state", err, true)
  );
}

export function watchSync(callback) {
  syncListener = callback;
  tell("Saving");
  checkSynced();
}

// ---------- loading ----------

const readFlag = (flag) => {
  try {
    return localStorage.getItem(flag) === "1";
  } catch {
    return false;
  }
};

export async function loadProgress(uid, appId) {
  flushAll();
  await Promise.all(preparing.values());
  const flag = "hub_loaded_" + uid + "_" + appId;
  const kv = collection(db, "users", uid, "apps", appId, "kv");
  const haveCopy = readFlag(flag);
  let snapshot = null;

  if (navigator.onLine) {
    try {
      snapshot = await withTimeout(getDocsFromServer(kv), haveCopy ? WAIT_WITH_COPY_MS : WAIT_NO_COPY_MS);
      try {
        localStorage.setItem(flag, "1");
      } catch (err) {
        addLog("Could not remember this app on this device", err, true);
      }
    } catch (err) {
      addLog("Could not get progress from your account" + (haveCopy ? ", using this device's copy" : ""), err, !haveCopy);
      if (haveCopy) toast("Slow internet: opened with the progress saved on this device.", { long: true });
    }
  }
  if (!snapshot) {
    if (!haveCopy) {
      throw new Error(navigator.onLine
        ? "Could not reach your account. Check your internet and try again."
        : "Connect to the internet once to open this app on this device.");
    }
    snapshot = await getDocsFromCache(kv);
  }

  const values = Object.create(null);
  for (const item of snapshot.docs) {
    const data = item.data();
    const value = await decodeValue(data);
    const id = idOf(uid, appId, data.k);
    failedIds.delete(id); // we now see exactly what the account holds
    // A value kept in one piece is turned into parts by its next save.
    if (data.z || (typeof data.s === "string" && parseObject(data.s))) nextSave.set(id, "whole");
    else nextSave.delete(id);
    if (value !== undefined) values[data.k] = value;
  }
  return values;
}

// ---------- saving (never wait for a write) ----------

function failure(id, err, mode) {
  failedIds.add(id);
  // The next save sends every part again. A value the server refused as too big
  // or badly formed cannot be added to, so that one is replaced.
  if (err && err.code === "invalid-argument") nextSave.set(id, "replace");
  else nextSave.set(id, mode === "whole" ? "whole" : "all");
  tell("Not saved");
  addLog("Could not save app progress", err, true);
  if (!warned) {
    warned = true;
    toast("Some progress could not be saved to your account. See the log.", { error: true });
  }
}

function send(id, ref, plan, mode) {
  if (!plan) return;
  try {
    const write = plan.merge ? setDoc(ref, plan.data, { merge: true }) : setDoc(ref, plan.data);
    write.then(
      () => {
        if (failedIds.delete(id)) checkSynced();
      },
      (err) => failure(id, err, mode)
    );
  } catch (err) {
    failure(id, err, mode);
  }
}

// Writes for one key stay in order, even while one is being compressed.
// A task returns nothing when it is done, or a promise.
function inOrder(id, task, mode) {
  const before = preparing.get(id);
  let result;
  if (!before) {
    try {
      result = task();
    } catch (err) {
      failure(id, err, mode);
      return;
    }
    if (!result) return;
  }
  const next = (before ? before.then(task) : result)
    .catch((err) => failure(id, err, mode))
    .finally(() => {
      if (preparing.get(id) !== next) return;
      preparing.delete(id);
      checkSynced();
    });
  preparing.set(id, next);
}

function writeNow(id) {
  const item = pending.get(id);
  if (!item) return;
  clearTimeout(item.timer);
  pending.delete(id);
  const mode = nextSave.get(id);
  nextSave.delete(id);
  inOrder(id, () => {
    const ref = kvRef(item.uid, item.appId, item.key);
    const plan = changeDoc(item.key, item.oldValue, item.newValue,
      { every: mode === "all", dropWhole: mode === "whole", replace: mode === "replace" });
    if (plan && plan.then) return plan.then((ready) => send(id, ref, ready, mode));
    send(id, ref, plan, mode);
    return undefined;
  }, mode);
}

export function saveKey(uid, appId, key, newValue, oldValue) {
  const id = idOf(uid, appId, key);
  changeCount += 1;
  tell("Saving");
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
  const id = idOf(uid, appId, key);
  changeCount += 1;
  tell("Saving");
  const item = pending.get(id);
  if (item) clearTimeout(item.timer); // or the old save would come back
  pending.delete(id);
  nextSave.delete(id);
  failedIds.delete(id);
  inOrder(id, () => {
    deleteDoc(kvRef(uid, appId, key)).catch((err) => failure(id, err));
  });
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
window.addEventListener("online", checkSynced);
window.addEventListener("offline", checkSynced);
// END OF FILE: progress.js
