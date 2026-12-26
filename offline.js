// offline.js - downloads apps & progress in background for offline use + requests persistent storage
import { db, collection, getDocsFromServer } from "./firebase.js";
import { loadHtml } from "./store.js";
import { addLog } from "./app.js";

const WAIT_MS = 30000;

let uid = null;
let apps = [];
let running = false;
let askedToKeep = false;
let storagePersisted = null;
const done = new Set();

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("It took too long.")), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function askToKeepData() {
  if (askedToKeep || !navigator.storage || !navigator.storage.persist) return;
  askedToKeep = true;
  navigator.storage.persist().then(
    (granted) => {
      storagePersisted = Boolean(granted);
      addLog(granted ? "Browser granted persistent offline storage" : "Browser using standard offline storage", null, false);
    },
    (err) => addLog("Could not ask browser to keep offline data", err, true)
  );
}

export function getStorageStatus() {
  return storagePersisted;
}

async function download(user, item) {
  const kv = collection(db, "users", user, "apps", item.id, "kv");
  await withTimeout(Promise.all([loadHtml(user, item.id), getDocsFromServer(kv)]), WAIT_MS);
  localStorage.setItem("hub_loaded_" + user + "_" + item.id, "1");
}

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
        addLog('Could not download "' + next.name + '" for offline use', err, true);
      }
    }
  } finally {
    running = false;
  }
  if (count > 0 && failed.size === 0) {
    addLog("Study apps are cached for offline use", null, false);
  }
}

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

window.addEventListener("online", () => {
  done.clear();
  run();
});
