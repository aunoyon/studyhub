// hub.js - HTML mini-app viewer, upload, replace, trash, and sync integration
import { watchAuth } from "./firebase.js";
import { addLog } from "./app.js";
import { watchApps, addApp, replaceApp, updateApp } from "./store.js";
import { openApp, closeApp } from "./bridge.js";
import { watchSync } from "./progress.js";
import { keepOffline, stopOffline } from "./offline.js";
import { startBackup, dailyBackup, initBackupUI } from "./backup-ui.js";
import { startOrganize, showApps, setCategories, initOrganizeUI } from "./organize.js";
import { startSettings, initSettingsUI } from "./settings.js";

const $ = (id) => document.getElementById(id);

let uid = null;
let stopWatching = null;
let replaceId = null;
let viewCount = 0;
let pushedViewerHistory = false;

function showStatus(text, type) {
  const box = $("hubStatus");
  if (!box) return;
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

function fail(message, err) {
  showStatus(err && err.message ? message + " " + err.message : message, "error");
  addLog(message, err, true);
}

function isHtmlFile(file) {
  return /\.html?$/i.test(file.name) || file.type === "text/html";
}

function viewerMessage(text, type) {
  const box = $("viewerMessage");
  if (!box) return;
  box.textContent = text;
  box.className = "status-msg viewer-message" + (type ? " " + type : "") + (text ? "" : " hidden");
}

export async function openViewer(item) {
  if (!uid) return;
  viewCount += 1;
  const mine = viewCount;
  $("viewerTitle").textContent = item.name;
  $("viewer").classList.remove("hidden");
  pushedViewerHistory = true;
  history.pushState({ hubViewer: true }, "");
  viewerMessage("Opening app...");
  try {
    const shown = await openApp(uid, item.id, $("viewerFrame"));
    if (shown && mine === viewCount) viewerMessage("");
  } catch (err) {
    if (mine !== viewCount) return;
    const reason = err && err.message ? err.message : "Could not open this app.";
    viewerMessage(reason, "error");
    addLog("Could not open study app", err, true);
  }
}

function hideViewer() {
  viewCount += 1;
  closeApp();
  const viewer = $("viewer");
  if (viewer) viewer.classList.add("hidden");
  pushedViewerHistory = false;
}

function goBack() {
  const btn = $("viewerBack");
  if (!btn || btn.disabled) return;
  if (pushedViewerHistory) {
    btn.disabled = true;
    history.back();
  } else {
    hideViewer();
  }
}

function onPopState() {
  const btn = $("viewerBack");
  if (btn) btn.disabled = false;
  if ($("viewer") && !$("viewer").classList.contains("hidden")) hideViewer();
}

function showSync(status) {
  const badge = $("viewerBadge");
  if (!badge) return;
  badge.textContent = status;
  badge.className = "sync-pill " + (status === "Synced" ? "synced" : "pending");
}

function chooseReplacement(appId) {
  replaceId = appId;
  const input = $("hubReplaceFile");
  if (!input) return;
  input.value = "";
  input.click();
}

async function onReplaceChosen() {
  const file = $("hubReplaceFile")?.files[0];
  const appId = replaceId;
  if (!file || !appId || !uid) return;
  if (!isHtmlFile(file)) {
    showStatus("Wrong file type. Choose a .html file.", "error");
    return;
  }
  showStatus("Replacing file...", "");
  try {
    await replaceApp(uid, appId, file);
    showStatus("App file replaced.", "success");
    addLog("Replaced an app file", null, false);
  } catch (err) {
    fail("Could not replace the file.", err);
  }
}

function trash(item) {
  if (!uid || !window.confirm('Move "' + item.name + '" to trash?')) return;
  updateApp(uid, item.id, { deleted: true });
  showStatus("Moved to trash.", "success");
  addLog("Moved an app to trash", null, false);
}

function closeForm() {
  const form = $("hubForm");
  if (!form) return;
  form.reset();
  form.classList.add("hidden");
}

async function onSubmit(event) {
  event.preventDefault();
  if (!uid) return;
  const user = uid;
  const file = $("hubFile")?.files[0];
  const name = ($("hubName")?.value || "").trim();
  const category = ($("hubCategory")?.value || "").trim();
  const folderId = ($("hubFolder")?.value || "").trim();
  if (!file) return showStatus("Choose a .html file first.", "error");
  if (!isHtmlFile(file)) return showStatus("Wrong file type. Choose a .html file.", "error");
  if (!name) return showStatus("Type a name for the app.", "error");

  $("hubSaveBtn").disabled = true;
  showStatus("Uploading & compressing...", "");
  try {
    const appId = await addApp(user, file, name, category, folderId);
    try {
      localStorage.setItem("hub_loaded_" + user + "_" + appId, "1");
    } catch (err) {
      addLog("Could not remember this app on this device", err, true);
    }
    closeForm();
    showStatus("Study app added!", "success");
    addLog("Added study app: " + name, null, false);
  } catch (err) {
    fail("Could not add the app.", err);
  } finally {
    $("hubSaveBtn").disabled = false;
  }
}

export function initHub() {
  initSettingsUI();
  initOrganizeUI();
  initBackupUI();

  $("hubAddBtn")?.addEventListener("click", () => {
    $("hubForm")?.classList.remove("hidden");
    showStatus("", "");
  });
  $("hubCancelBtn")?.addEventListener("click", () => {
    closeForm();
    showStatus("", "");
  });
  $("hubForm")?.addEventListener("submit", onSubmit);
  $("hubReplaceFile")?.addEventListener("change", onReplaceChosen);
  $("viewerBack")?.addEventListener("click", goBack);
  window.addEventListener("popstate", onPopState);
  watchSync(showSync);

  watchAuth((user) => {
    if (stopWatching) stopWatching();
    stopWatching = null;
    uid = user ? user.uid : null;
    replaceId = null;
    stopOffline();
    hideViewer();
    closeForm();
    showStatus("", "");
    startOrganize(uid, { open: openViewer, replace: chooseReplacement, trash });
    startSettings(uid, setCategories);
    startBackup(uid);
    if (!uid) return;
    stopWatching = watchApps(uid, (list) => {
      showApps(list);
      keepOffline(uid, list);
      dailyBackup();
    });
  });
}
