// offline.js - downloads every app and its progress, for use without internet
import { db, collection, getDocsFromServer } from "./firebase.js";
import { loadHtml } from "./store.js";
import { addLog } from "./app.js";

const WAIT_MS = 30000; // one stuck app must not block the others

let uid = null;
let apps = [];
let running = false;
let askedToKeep = false;
const done = new Set(); // downloaded since Study Hub was opened

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("It took too long.")), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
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
  await withTimeout(Promise.all([loadHtml(user, item.id), getDocsFromServer(kv)]), WAIT_MS);
  // Only reached when BOTH worked.
  localStorage.setItem("hub_loaded_" + user + "_" + item.id, "1");
}

// One app at a time, in the background.
async function run() {
  if (running) return;
  running = true;
  const failed = new Set();
  let count = 0;
  try {
    while (uid && navigator.onLine) {
      const user = uid;
      const mark = (item) => user + "/" + item.id + "/" + item.ver;
      const next = apps.find((item) => !done.has(mark(item)) && !failed.has(mark(item)));
      if (!next) break;
      try {
        await download(user, next);
        done.add(mark(next));
        count += 1;
      } catch (err) {
        failed.add(mark(next));
        addLog("Could not download \"" + next.name + "\" for offline use", err, true);
      }
    }
  } finally {
    running = false;
  }
  if (count > 0 && failed.size === 0) {
    addLog("Apps are ready for offline use", null, false);
  }
}

// Call every time the app list changes.
export function keepOffline(userId, list) {
  if (userId !== uid) done.clear();
  uid = userId;
  apps = list;
  askToKeepData();
  run();
}

export function stopOffline() {
  uid = null;
  apps = [];
  done.clear();
}

// Back online: get the newest progress again.
window.addEventListener("online", () => {
  done.clear();
  run();
});
// END OF FILE: offline.js
