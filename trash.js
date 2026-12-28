// trash.js - the Trash window: restore an app, or delete it forever
import { db, doc, deleteDoc, onSnapshot } from "./firebase.js";
import { updateApp } from "./store.js";
import { addLog } from "./app.js";
import { viewSwitch } from "./explorer.js";
import { userCollection, readServer, send, waitSaved } from "./backup-data.js";

const $ = (id) => document.getElementById(id);
let stopWatching = null;

function showStatus(text, type) {
  const box = $("trashStatus");
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

// Firestore keeps sub-collections, so delete them first, the app last.
export async function deleteForever(uid, appId) {
  const chunks = await readServer(userCollection(uid, "apps", appId, "chunks"));
  const keys = await readServer(userCollection(uid, "apps", appId, "kv"));
  for (const item of [...chunks.docs, ...keys.docs]) {
    send(deleteDoc(item.ref), "Could not delete part of the app");
  }
  send(deleteDoc(doc(db, "users", uid, "apps", appId)), "Could not delete the app");
  localStorage.removeItem("hub_loaded_" + uid + "_" + appId);
  return waitSaved(10000);
}

function makeButton(className, text, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

function render(uid, apps) {
  const list = $("trashList");
  list.textContent = "";
  if (apps.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "The trash is empty.";
    list.appendChild(empty);
    return;
  }
  for (const item of apps) {
    const card = document.createElement("div");
    card.className = "hub-item";
    const name = document.createElement("span");
    name.className = "hub-name";
    name.textContent = item.name;

    const row = document.createElement("div");
    row.className = "form-actions trash-actions";
    row.appendChild(makeButton("btn", "Restore", () => {
      updateApp(uid, item.id, { deleted: false });
      showStatus("App restored.", "success");
      addLog("Restored an app from trash", null, false);
    }));
    row.appendChild(makeButton("btn btn-danger", "Delete forever", async (event) => {
      const question = "Delete \"" + item.name + "\" and its progress forever?";
      if (!window.confirm(question)) return;
      event.target.disabled = true;
      showStatus("Deleting...", "");
      try {
        const saved = await deleteForever(uid, item.id);
        showStatus(saved ? "Deleted forever." : "Deleted. Waiting to sync.", "success");
      } catch (err) {
        event.target.disabled = false;
        showStatus("Could not delete. " + err.message, "error");
        addLog("Could not delete the app", err, true);
      }
    }));

    card.appendChild(name);
    card.appendChild(row);
    list.appendChild(card);
  }
}

export function closeTrash() {
  if (stopWatching) stopWatching();
  stopWatching = null;
  $("trashModal").classList.add("hidden");
}

export function openTrash(uid) {
  closeTrash();
  showStatus("", "");
  $("trashList").textContent = "";
  $("trashModal").classList.remove("hidden");
  stopWatching = onSnapshot(
    userCollection(uid, "apps"),
    (snapshot) => {
      const apps = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.deleted);
      render(uid, apps);
    },
    (err) => {
      showStatus("Could not load the trash.", "error");
      addLog("Could not load the trash", err, true);
    }
  );
}

function paintTrashView(view) {
  $("trashList").classList.toggle("as-list", view === "list");
  viewSwitch($("trashView"), view, (next) => {
    try {
      localStorage.setItem("hub_trash_view", next);
    } catch {
      // Not remembered, that is all.
    }
    paintTrashView(next);
  });
}
let trashView = "list";
try {
  trashView = localStorage.getItem("hub_trash_view") || "list";
} catch {
  // Keep the list.
}
paintTrashView(trashView);

$("closeTrashBtn").addEventListener("click", closeTrash);
// END OF FILE: trash.js
