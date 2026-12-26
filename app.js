import {
  signInWithGoogle,
  signOutUser,
  watchAuth,
  watchNotes,
  addNote,
  updateNote,
  deleteNote
} from "./firebase.js";

const loadingView = document.getElementById("loadingView");
const loginView = document.getElementById("loginView");
const homeView = document.getElementById("homeView");

const installBtn = document.getElementById("installBtn");
const signInBtn = document.getElementById("signInBtn");
const signOutBtn = document.getElementById("signOutBtn");
const copyUidBtn = document.getElementById("copyUidBtn");

const authStatus = document.getElementById("authStatus");
const userNameEl = document.getElementById("userName");
const userEmailEl = document.getElementById("userEmail");
const userUidEl = document.getElementById("userUid");
const homeStatus = document.getElementById("homeStatus");

const syncStatusEl = document.getElementById("syncStatus");
const noteForm = document.getElementById("noteForm");
const noteTitleInput = document.getElementById("noteTitle");
const noteTextInput = document.getElementById("noteText");
const saveNoteBtn = document.getElementById("saveNoteBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const noteStatus = document.getElementById("noteStatus");
const notesCountEl = document.getElementById("notesCount");
const notesListEl = document.getElementById("notesList");

const logBtn = document.getElementById("logBtn");
const logBadge = document.getElementById("logBadge");
const logModal = document.getElementById("logModal");
const logOutput = document.getElementById("logOutput");
const closeLogBtn = document.getElementById("closeLogBtn");
const copyLogBtn = document.getElementById("copyLogBtn");
const clearLogBtn = document.getElementById("clearLogBtn");

const logEntries = Array.isArray(window.__hubLogs) ? window.__hubLogs : [];
window.__hubLogs = logEntries;
let errorCount = logEntries.filter((entry) => entry.isError).length;

let currentUser = null;
let unsubscribeNotes = null;
let currentNotes = [];
let editingNoteId = null;
let lastMeta = null;
let hasNotesError = false;
let deferredInstallPrompt = null;

function formatTime() {
  return new Date().toLocaleTimeString();
}

function formatTimestamp(ms) {
  if (!ms) return "";
  const date = new Date(ms);
  try {
    return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return date.toLocaleString();
  }
}

function formatError(err) {
  if (!err) return "";
  if (typeof err === "string") return err;
  const parts = [];
  if (err.code) parts.push(`[${err.code}]`);
  if (err.message) parts.push(err.message);
  else parts.push(String(err));
  return parts.join(" ");
}

function updateLogUI() {
  if (errorCount > 0) {
    logBadge.textContent = String(errorCount);
    logBadge.classList.remove("hidden");
  } else {
    logBadge.textContent = "0";
    logBadge.classList.add("hidden");
  }

  if (logEntries.length === 0) {
    logOutput.textContent = "No messages yet.";
  } else {
    logOutput.textContent = logEntries.map((entry) => entry.text).join("\n\n");
  }
}

export function addLog(message, err = null, isError = Boolean(err)) {
  const detail = formatError(err);
  const label = isError ? "ERROR" : "INFO";
  const line = `[${formatTime()}] ${label}: ${message}${detail ? "\n" + detail : ""}`;
  logEntries.push({ text: line, isError });
  if (isError) errorCount += 1;
  updateLogUI();
}

function setStatus(element, message, type = "") {
  element.textContent = message;
  element.classList.toggle("error", type === "error");
  element.classList.toggle("success", type === "success");
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.style.position = "fixed";
  helper.style.left = "-9999px";
  document.body.appendChild(helper);
  helper.focus();
  helper.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(helper);
  return ok;
}

function showView(viewName) {
  loadingView.classList.toggle("hidden", viewName !== "loading");
  loginView.classList.toggle("hidden", viewName !== "login");
  homeView.classList.toggle("hidden", viewName !== "home");
}

function updateSyncStatus() {
  syncStatusEl.className = "sync-pill";

  if (hasNotesError) {
    syncStatusEl.textContent = "Sync error";
    syncStatusEl.classList.add("error");
    return;
  }

  const hasPending =
    (lastMeta && lastMeta.hasPendingWrites) ||
    currentNotes.some((note) => note.pendingSync);

  if (!navigator.onLine) {
    syncStatusEl.textContent = hasPending ? "Offline (pending sync)" : "Offline";
    syncStatusEl.classList.add("offline");
    return;
  }

  if (hasPending) {
    syncStatusEl.textContent = "Syncing...";
    syncStatusEl.classList.add("pending");
    return;
  }

  if (lastMeta && lastMeta.fromCache) {
    syncStatusEl.textContent = "Loaded from device";
    syncStatusEl.classList.add("offline");
    return;
  }

  if (lastMeta) {
    syncStatusEl.textContent = "Synced";
    syncStatusEl.classList.add("synced");
    return;
  }

  syncStatusEl.textContent = "Connecting...";
}

function resetNoteForm() {
  editingNoteId = null;
  noteForm.reset();
  saveNoteBtn.textContent = "Save note";
  cancelEditBtn.classList.add("hidden");
}

function renderNotes() {
  notesListEl.innerHTML = "";

  if (currentNotes.length === 0) {
    notesCountEl.textContent = "";
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No notes yet. Write your first note above to test saving and syncing.";
    notesListEl.appendChild(empty);
    return;
  }

  notesCountEl.textContent =
    currentNotes.length === 1
      ? "1 note saved"
      : `${currentNotes.length} notes saved`;

  for (const note of currentNotes) {
    const item = document.createElement("article");
    item.className = "note-item";
    if (note.pendingSync) {
      item.classList.add("pending");
    }

    const top = document.createElement("div");
    top.className = "note-top";

    const titleEl = document.createElement("h3");
    titleEl.className = "note-title";
    titleEl.textContent = note.title || "Untitled note";
    top.appendChild(titleEl);

    if (note.pendingSync) {
      const pendingBadge = document.createElement("span");
      pendingBadge.className = "note-pending";
      pendingBadge.textContent = "Pending sync";
      top.appendChild(pendingBadge);
    }

    item.appendChild(top);

    if (note.text) {
      const bodyEl = document.createElement("p");
      bodyEl.className = "note-body";
      bodyEl.textContent = note.text;
      item.appendChild(bodyEl);
    }

    const footer = document.createElement("div");
    footer.className = "note-footer";

    const metaEl = document.createElement("span");
    metaEl.className = "note-meta";
    const isEdited =
      note.updatedAtMs &&
      note.createdAtMs &&
      note.updatedAtMs > note.createdAtMs + 2000;
    const timeText = formatTimestamp(isEdited ? note.updatedAtMs : note.createdAtMs);
    metaEl.textContent = timeText ? `${isEdited ? "Updated" : "Saved"} ${timeText}` : "";
    footer.appendChild(metaEl);

    const actions = document.createElement("div");
    actions.className = "note-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-small";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => {
      editingNoteId = note.id;
      noteTitleInput.value = note.title || "";
      noteTextInput.value = note.text || "";
      saveNoteBtn.textContent = "Update note";
      cancelEditBtn.classList.remove("hidden");
      setStatus(noteStatus, "Editing note. Tap Update note when finished.");
      noteForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
      noteTextInput.focus();
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-small btn-danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => {
      if (!currentUser) return;
      if (!window.confirm("Delete this note?")) return;

      if (editingNoteId === note.id) {
        resetNoteForm();
      }

      setStatus(
        noteStatus,
        navigator.onLine ? "Deleting note..." : "Deleted on this device — will sync when online.",
        navigator.onLine ? "" : "success"
      );

      deleteNote(currentUser.uid, note.id)
        .then(() => {
          setStatus(noteStatus, "Note deleted.", "success");
          addLog("Deleted a note", null, false);
        })
        .catch((err) => {
          addLog("Could not delete note", err, true);
          setStatus(noteStatus, "Could not delete note. Tap Log to see details.", "error");
        });
    });

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    footer.appendChild(actions);
    item.appendChild(footer);

    notesListEl.appendChild(item);
  }
}

function stopNotesListener() {
  if (typeof unsubscribeNotes === "function") {
    unsubscribeNotes();
    unsubscribeNotes = null;
  }
  currentNotes = [];
  lastMeta = null;
  hasNotesError = false;
  resetNoteForm();
  notesCountEl.textContent = "";
  notesListEl.innerHTML = "";
  updateSyncStatus();
}

function startNotesListener(uid) {
  stopNotesListener();
  updateSyncStatus();

  unsubscribeNotes = watchNotes(
    uid,
    (notes, meta) => {
      currentNotes = notes;
      lastMeta = meta;
      hasNotesError = false;
      renderNotes();
      updateSyncStatus();
    },
    (err) => {
      hasNotesError = true;
      updateSyncStatus();
      addLog("Could not load notes from Firestore", err, true);
      if (err && err.code === "permission-denied") {
        setStatus(
          noteStatus,
          "Permission denied. Check that your Firestore Rules use your exact UID.",
          "error"
        );
      } else {
        setStatus(noteStatus, "Could not sync notes. Tap Log to see details.", "error");
      }
    }
  );
}

window.addEventListener("error", (event) => {
  addLog(event.message || "Unexpected page error", event.error, true);
});

window.addEventListener("unhandledrejection", (event) => {
  addLog("Unhandled error", event.reason, true);
});

window.addEventListener("online", () => {
  updateSyncStatus();
  addLog("Internet connection is back online", null, false);
});

window.addEventListener("offline", () => {
  updateSyncStatus();
  addLog("You are offline — notes will save on this device and sync later", null, false);
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  if (installBtn) {
    installBtn.classList.remove("hidden");
  }
  addLog("Study Hub is ready to install on this device", null, false);
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  if (installBtn) {
    installBtn.classList.add("hidden");
  }
  addLog("Study Hub was installed as an app", null, false);
});

if (installBtn) {
  installBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    installBtn.disabled = true;
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome) {
        addLog(`Install prompt choice: ${choice.outcome}`, null, false);
      }
    } catch (err) {
      addLog("Could not open install prompt", err, true);
    } finally {
      deferredInstallPrompt = null;
      installBtn.classList.add("hidden");
      installBtn.disabled = false;
    }
  });
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js", { scope: "./" })
      .then((registration) => {
        addLog("Offline app support enabled", null, false);
        registration.addEventListener("updatefound", () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (
              newWorker.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              addLog("App update downloaded — refresh to use the latest version", null, false);
            }
          });
        });
      })
      .catch((err) => {
        addLog("Could not enable offline app support (service worker)", err, true);
      });
  });
}

logBtn.addEventListener("click", () => {
  updateLogUI();
  logModal.classList.remove("hidden");
});

closeLogBtn.addEventListener("click", () => {
  logModal.classList.add("hidden");
});

logModal.addEventListener("click", (event) => {
  if (event.target === logModal) {
    logModal.classList.add("hidden");
  }
});

copyLogBtn.addEventListener("click", async () => {
  const ok = await copyText(logOutput.textContent);
  copyLogBtn.textContent = ok ? "Copied!" : "Copy failed";
  setTimeout(() => {
    copyLogBtn.textContent = "Copy";
  }, 1500);
});

clearLogBtn.addEventListener("click", () => {
  logEntries.length = 0;
  errorCount = 0;
  updateLogUI();
});

signInBtn.addEventListener("click", () => {
  signInBtn.disabled = true;
  setStatus(authStatus, "Opening Google sign-in window...");

  signInWithGoogle()
    .then(() => {
      setStatus(authStatus, "");
    })
    .catch((err) => {
      addLog("Google sign-in failed", err, true);
      if (err && err.code === "auth/popup-blocked") {
        setStatus(authStatus, "Your browser blocked the sign-in popup. Please allow popups and try again.", "error");
      } else if (err && err.code === "auth/popup-closed-by-user") {
        setStatus(authStatus, "Sign-in window was closed before finishing. Tap the button to try again.", "error");
      } else if (err && err.code === "auth/unauthorized-domain") {
        setStatus(authStatus, "This website address is not authorized in Firebase yet.", "error");
      } else {
        setStatus(authStatus, "Sign-in did not work. Tap the Log button at the top to see the error.", "error");
      }
    })
    .finally(() => {
      signInBtn.disabled = false;
    });
});

noteForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!currentUser) return;

  const title = noteTitleInput.value.trim();
  const text = noteTextInput.value.trim();

  if (!title && !text) {
    setStatus(noteStatus, "Please write a title or note first.", "error");
    noteTextInput.focus();
    return;
  }

  const isEditing = Boolean(editingNoteId);
  const targetId = editingNoteId;
  const actionPromise = isEditing
    ? updateNote(currentUser.uid, targetId, title, text)
    : addNote(currentUser.uid, title, text);

  // Clear the form right away so saving still feels instant while offline
  resetNoteForm();
  setStatus(
    noteStatus,
    navigator.onLine
      ? isEditing
        ? "Note updated!"
        : "Note saved!"
      : isEditing
        ? "Updated on this device — will sync when online."
        : "Saved on this device — will sync when online.",
    "success"
  );

  actionPromise
    .then(() => {
      addLog(isEditing ? "Updated a note" : "Saved a note", null, false);
    })
    .catch((err) => {
      addLog(isEditing ? "Could not update note" : "Could not save note", err, true);
      if (err && err.code === "permission-denied") {
        setStatus(
          noteStatus,
          "Permission denied. Check that your Firestore Rules use your exact UID.",
          "error"
        );
      } else {
        setStatus(noteStatus, "Could not save note. Tap Log to see details.", "error");
      }
    });
});

cancelEditBtn.addEventListener("click", () => {
  resetNoteForm();
  setStatus(noteStatus, "");
});

copyUidBtn.addEventListener("click", async () => {
  const uid = userUidEl.textContent.trim();
  if (!uid) return;
  const ok = await copyText(uid);
  setStatus(
    homeStatus,
    ok ? "UID copied!" : "Could not copy automatically. Select and copy your UID above.",
    ok ? "success" : "error"
  );
});

signOutBtn.addEventListener("click", () => {
  signOutBtn.disabled = true;
  setStatus(homeStatus, "Signing out...");
  signOutUser()
    .then(() => {
      setStatus(homeStatus, "");
    })
    .catch((err) => {
      addLog("Sign-out failed", err, true);
      setStatus(homeStatus, "Could not sign out. Tap Log to see details.", "error");
    })
    .finally(() => {
      signOutBtn.disabled = false;
    });
});

updateLogUI();
showView("loading");

watchAuth((user) => {
  if (user) {
    const isSameUser = currentUser && currentUser.uid === user.uid;
    currentUser = user;
    userNameEl.textContent = user.displayName || "Google User";
    userEmailEl.textContent = user.email || "";
    userUidEl.textContent = user.uid;
    setStatus(authStatus, "");
    setStatus(homeStatus, "");
    showView("home");
    if (!isSameUser || !unsubscribeNotes) {
      addLog(`Signed in as ${user.displayName || user.email || user.uid}`, null, false);
      startNotesListener(user.uid);
    }
  } else {
    currentUser = null;
    stopNotesListener();
    setStatus(noteStatus, "");
    userNameEl.textContent = "";
    userEmailEl.textContent = "";
    userUidEl.textContent = "";
    showView("login");
  }
});
