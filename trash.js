// trash.js - Universal Trash: restore or permanently delete Mini-Apps & Study Notes
import { db, doc, deleteDoc, onSnapshot, patchNote, deleteNote } from "./firebase.js";
import { updateApp } from "./store.js";
import { addLog } from "./app.js";
import { userCollection, readServer, send, waitSaved } from "./backup-data.js";

const $ = (id) => document.getElementById(id);
let stopApps = null;
let stopNotes = null;
let trashedApps = [];
let trashedNotes = [];

function showStatus(text, type) {
  const box = $("trashStatus");
  if (!box) return;
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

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

function render(uid) {
  const list = $("trashList");
  if (!list) return;
  list.textContent = "";

  if (trashedApps.length === 0 && trashedNotes.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Trash is empty.";
    list.appendChild(empty);
    return;
  }

  for (const item of trashedApps) {
    const card = document.createElement("div");
    card.className = "hub-item";
    const name = document.createElement("span");
    name.className = "hub-name";
    name.textContent = "[Mini-App] " + item.name;

    const row = document.createElement("div");
    row.className = "form-actions trash-actions";
    row.appendChild(makeButton("btn btn-small", "Restore", () => {
      updateApp(uid, item.id, { deleted: false });
      showStatus("App restored.", "success");
      addLog("Restored an app from trash", null, false);
    }));
    row.appendChild(makeButton("btn btn-small btn-danger", "Delete forever", async (event) => {
      if (!window.confirm('Delete "' + item.name + '" and all its progress forever?')) return;
      event.target.disabled = true;
      showStatus("Deleting...", "");
      try {
        const saved = await deleteForever(uid, item.id);
        showStatus(saved ? "Deleted forever." : "Deleted. Waiting to sync.", "success");
      } catch (err) {
        event.target.disabled = false;
        showStatus("Could not delete. " + err.message, "error");
        addLog("Could not delete app", err, true);
      }
    }));

    card.append(name, row);
    list.appendChild(card);
  }

  for (const note of trashedNotes) {
    const card = document.createElement("div");
    card.className = "hub-item";
    const name = document.createElement("span");
    name.className = "hub-name";
    name.textContent = "[Note] " + (note.title || "Untitled note");

    const row = document.createElement("div");
    row.className = "form-actions trash-actions";
    row.appendChild(makeButton("btn btn-small", "Restore", () => {
      patchNote(uid, note.id, { deleted: false })
        .then(() => showStatus("Note restored.", "success"))
        .catch((err) => addLog("Could not restore note", err, true));
    }));
    row.appendChild(makeButton("btn btn-small btn-danger", "Delete forever", () => {
      if (!window.confirm("Permanently delete this note?")) return;
      deleteNote(uid, note.id)
        .then(() => showStatus("Note deleted forever.", "success"))
        .catch((err) => addLog("Could not delete note", err, true));
    }));

    card.append(name, row);
    list.appendChild(card);
  }
}

export function closeTrash() {
  if (stopApps) stopApps();
  if (stopNotes) stopNotes();
  stopApps = null;
  stopNotes = null;
  trashedApps = [];
  trashedNotes = [];
  const modal = $("trashModal");
  if (modal) modal.classList.add("hidden");
}

export function openTrash(uid) {
  closeTrash();
  showStatus("", "");
  const list = $("trashList");
  if (list) list.textContent = "";
  const modal = $("trashModal");
  if (modal) modal.classList.remove("hidden");

  stopApps = onSnapshot(
    userCollection(uid, "apps"),
    (snapshot) => {
      trashedApps = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.deleted);
      render(uid);
    },
    (err) => {
      showStatus("Could not load trashed apps.", "error");
      addLog("Could not load trashed apps", err, true);
    }
  );

  stopNotes = onSnapshot(
    userCollection(uid, "notes"),
    (snapshot) => {
      trashedNotes = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.deleted);
      render(uid);
    },
    (err) => addLog("Could not load trashed notes", err, true)
  );
}

document.addEventListener("DOMContentLoaded", () => {
  const btn = $("closeTrashBtn");
  if (btn) btn.addEventListener("click", closeTrash);
  const modal = $("trashModal");
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeTrash();
    });
  }
});
