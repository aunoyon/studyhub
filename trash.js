// trash.js - the Trash window: restore an app, or delete it forever
import { db, doc, deleteDoc, onSnapshot } from "./firebase.js";
import { updateApp } from "./store.js";
import { addLog } from "./app.js";
import { viewSwitch, byName } from "./explorer.js";
import { $, el, button, openLayer, closeLayer } from "./ui.js";
import { userCollection, readServer, writeSet } from "./backup-data.js";

let stopWatching = null;
let open = false;

function showStatus(text, type) {
  const box = $("trashStatus");
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

// Firestore keeps sub-collections, so delete them first, the app last.
async function deleteForever(uid, appId) {
  const chunks = await readServer(userCollection(uid, "apps", appId, "chunks"));
  const keys = await readServer(userCollection(uid, "apps", appId, "kv"));
  const writes = writeSet("Could not delete the app");
  for (const item of [...chunks.docs, ...keys.docs]) writes.add(deleteDoc(item.ref));
  writes.add(deleteDoc(doc(db, "users", uid, "apps", appId)));
  try {
    localStorage.removeItem("hub_loaded_" + uid + "_" + appId);
    localStorage.removeItem("hub_ready_" + uid + "_" + appId);
  } catch {
    // Nothing to tidy up.
  }
  return writes.finish(10000);
}

function card(uid, item) {
  const restore = button("btn", "Restore", () => {
    updateApp(uid, item.id, { deleted: false });
    showStatus("App restored.", "success");
    addLog("Restored an app from trash", null, false);
  });
  const remove = button("btn btn-danger", "Delete forever", async () => {
    if (!window.confirm("Delete \"" + item.name + "\" and its progress forever?")) return;
    remove.disabled = true;
    showStatus("Deleting...", "");
    try {
      const saved = await deleteForever(uid, item.id);
      showStatus(saved ? "Deleted forever." : "Deleted. Waiting to sync.", "success");
    } catch (err) {
      remove.disabled = false;
      showStatus("Could not delete. " + err.message, "error");
      addLog("Could not delete the app", err, true);
    }
  });
  return el("div", { class: "hub-item" },
    el("span", { class: "hub-name", text: item.name || "App" }),
    el("div", { class: "form-actions" }, restore, remove));
}

function render(uid, apps) {
  $("trashList").replaceChildren(...(apps.length
    ? apps.map((item) => card(uid, item))
    : [el("div", { class: "empty-state", text: "The trash is empty." })]));
}

function hide() {
  open = false;
  if (stopWatching) stopWatching();
  stopWatching = null;
  $("trashModal").classList.add("hidden");
}

export function closeTrash() {
  if (open) closeLayer();
}

export function openTrash(uid) {
  if (open) return;
  open = true;
  openLayer(hide); // the phone's Back button closes it
  showStatus("", "");
  $("trashList").replaceChildren(el("div", { class: "empty-state", text: "Loading..." }));
  $("trashModal").classList.remove("hidden");
  stopWatching = onSnapshot(
    userCollection(uid, "apps"),
    (snapshot) => {
      render(uid, snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.deleted)
        .sort((a, b) => byName(String(a.name), String(b.name))));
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
$("trashModal").addEventListener("click", (event) => {
  if (event.target === $("trashModal")) closeTrash();
});
// END OF FILE: trash.js
