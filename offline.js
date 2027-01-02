// offline.js - keeps every app and its progress on this device, for use without internet
import { db, collection, getDocsFromServer } from "./firebase.js";
import { cacheApp } from "./store.js";
import { addLog } from "./app.js";
import { withTimeout } from "./ui.js";

const WAIT_MS = 30000; // one stuck app must not block the others
const REFRESH_AFTER_MS = 10 * 60000; // "back online" renews copies older than this

let uid = null;
let apps = [];
let running = false;
let paused = false;
let askedToKeep = false;
let lastFull = 0;
let listener = () => {};
const done = new Set(); // downloaded since Study Hub was opened

const readyKey = (user, appId) => "hub_ready_" + user + "_" + appId;

function readyVer(user, appId) {
  try {
    return localStorage.getItem(readyKey(user, appId));
  } catch {
    return null;
  }
}

// Call when an app's file and progress are on this device.
export function markReady(user, appId, ver) {
  try {
    localStorage.setItem("hub_loaded_" + user + "_" + appId, "1");
    localStorage.setItem(readyKey(user, appId), ver);
  } catch (err) {
    addLog("Could not remember this app on this device", err, true);
  }
}

// { ready, total } for the Settings screen, or null when signed out.
function report() {
  if (!uid) return listener(null);
  return listener({ ready: apps.filter((a) => readyVer(uid, a.id) === a.ver).length, total: apps.length });
}

export function watchOffline(callback) {
  listener = callback;
  report();
}

// Asks the browser not to delete the saved data when space is low.
function askToKeepData() {
  if (askedToKeep || !navigator.storage || !navigator.storage.persist) return;
  askedToKeep = true;
  navigator.storage.persist().catch((err) => {
    addLog("Could not ask the browser to keep offline data", err, true);
  });
}

async function download(user, item) {
  const kv = collection(db, "users", user, "apps", item.id, "kv");
  const [ver] = await withTimeout(Promise.all([cacheApp(user, item.id), getDocsFromServer(kv)]), WAIT_MS);
  markReady(user, item.id, ver); // only reached when BOTH worked
}

// One app at a time, in the background.
async function run() {
  if (running) return;
  running = true;
  const failed = new Set();
  let count = 0;
  try {
    while (uid && !paused && navigator.onLine) {
      const user = uid;
      const mark = (item) => user + "/" + item.id + "/" + item.ver;
      const next = apps.find((item) => !done.has(mark(item)) && !failed.has(mark(item)));
      if (!next) break;
      try {
        await download(user, next);
        done.add(mark(next));
        count += 1;
        report();
      } catch (err) {
        failed.add(mark(next));
        addLog("Could not download \"" + next.name + "\" for offline use", err, true);
      }
    }
  } finally {
    running = false;
  }
  if (count > 0 && failed.size === 0) {
    lastFull = Date.now();
    addLog("Apps are ready for offline use", null, false);
  }
}

// Call every time the app list changes.
export function keepOffline(userId, list) {
  if (userId !== uid) done.clear();
  uid = userId;
  apps = list;
  askToKeepData();
  report();
  run();
}

export function stopOffline() {
  uid = null;
  apps = [];
  done.clear();
  report();
}

// Used while everything is being deleted.
export function pauseOffline(on) {
  paused = on;
  if (!on) run();
}

// Back online: get newer progress, but not on every flicker of the signal.
window.addEventListener("online", () => {
  if (Date.now() - lastFull > REFRESH_AFTER_MS) done.clear();
  run();
});
// END OF FILE: offline.js
