// hub.js - the "My Study Apps" card
import { watchAuth } from "./firebase.js";
import { addLog } from "./app.js";
import { watchApps, addApp, replaceApp, updateApp } from "./store.js";
import { openApp, closeApp } from "./bridge.js";
import { watchSync } from "./progress.js";
import { keepOffline, stopOffline } from "./offline.js";
import { startBackup, dailyBackup } from "./backup-ui.js";

const $ = (id) => document.getElementById(id);

let uid = null;
let stopWatching = null;
let apps = [];
let replaceId = null;
let viewCount = 0; // goes up each time the viewer opens or closes

function showStatus(text, type) {
  const box = $("hubStatus");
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

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function makeButton(className, text, onClick) {
  const button = makeElement("button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

function render() {
  const list = $("hubList");
  list.textContent = "";
  if (apps.length === 0) {
    list.appendChild(makeElement("div", "empty-state", "No apps yet. Tap + Add app."));
    return;
  }
  for (const item of apps) {
    const card = makeElement("div", "hub-item");

    const open = makeButton("hub-open", undefined, () => openViewer(item));
    open.appendChild(makeElement("span", "hub-name", item.name));
    open.appendChild(makeElement("span", "hub-meta", item.category || "No category"));

    const row = makeElement("div", "form-actions");
    row.appendChild(makeButton("btn btn-small", "Replace file", () => chooseReplacement(item.id)));
    row.appendChild(makeButton("btn btn-small btn-danger", "Move to trash", () => trash(item)));

    card.appendChild(open);
    card.appendChild(row);
    list.appendChild(card);
  }
}

function viewerMessage(text, type) {
  const box = $("viewerMessage");
  box.textContent = text;
  box.className = "status-msg viewer-message" + (type ? " " + type : "") + (text ? "" : " hidden");
}

async function openViewer(item) {
  if (!uid) return;
  viewCount += 1;
  const mine = viewCount;
  $("viewerTitle").textContent = item.name;
  $("viewer").classList.remove("hidden");
  // The phone's Back button now closes the app instead of leaving Study Hub.
  history.pushState({ hubViewer: true }, "");
  viewerMessage("Opening...");
  try {
    const shown = await openApp(uid, item.id, $("viewerFrame"));
    if (shown && mine === viewCount) viewerMessage("");
  } catch (err) {
    if (mine !== viewCount) return;
    const reason = err && err.message ? err.message : "Could not open this app.";
    viewerMessage(reason, "error");
    addLog("Could not open the app.", err, true);
  }
}

function hideViewer() {
  viewCount += 1;
  closeApp();
  $("viewer").classList.add("hidden");
}

// Our Back button works like the phone's Back button.
function goBack() {
  if ($("viewerBack").disabled) return;
  $("viewerBack").disabled = true; // a double tap must not go back twice
  history.back();
}

function onPopState() {
  $("viewerBack").disabled = false;
  if (!$("viewer").classList.contains("hidden")) hideViewer();
}

function showSync(status) {
  const badge = $("viewerBadge");
  badge.textContent = status;
  badge.className = "sync-pill " + (status === "Synced" ? "synced" : "pending");
}

function chooseReplacement(appId) {
  replaceId = appId;
  $("hubReplaceFile").value = "";
  $("hubReplaceFile").click();
}

async function onReplaceChosen() {
  const file = $("hubReplaceFile").files[0];
  const appId = replaceId;
  if (!file || !appId || !uid) return;
  if (!isHtmlFile(file)) {
    showStatus("Wrong file type. Choose a .html file.", "error");
    return;
  }
  showStatus("Replacing...", "");
  try {
    await replaceApp(uid, appId, file);
    showStatus("File replaced.", "success");
    addLog("Replaced an app file", null, false);
  } catch (err) {
    fail("Could not replace the file.", err);
  }
}

function trash(item) {
  if (!uid || !window.confirm("Move \"" + item.name + "\" to trash?")) return;
  updateApp(uid, item.id, { deleted: true });
  showStatus("Moved to trash.", "success");
  addLog("Moved an app to trash", null, false);
}

function closeForm() {
  $("hubForm").reset();
  $("hubForm").classList.add("hidden");
}

async function onSubmit(event) {
  event.preventDefault();
  if (!uid) return;
  const user = uid;
  const file = $("hubFile").files[0];
  const name = $("hubName").value.trim();
  const category = $("hubCategory").value.trim();
  if (!file) return showStatus("Choose a .html file first.", "error");
  if (!isHtmlFile(file)) return showStatus("Wrong file type. Choose a .html file.", "error");
  if (!name) return showStatus("Type a name for the app.", "error");

  $("hubSaveBtn").disabled = true;
  showStatus("Adding...", "");
  try {
    const appId = await addApp(user, file, name, category);
    try {
      localStorage.setItem("hub_loaded_" + user + "_" + appId, "1");
    } catch (err) {
      addLog("Could not remember this app on this device", err, true);
    }
    closeForm();
    showStatus("App added.", "success");
    addLog("Added an app", null, false);
  } catch (err) {
    fail("Could not add the app.", err);
  } finally {
    $("hubSaveBtn").disabled = false;
  }
}

$("hubAddBtn").addEventListener("click", () => {
  $("hubForm").classList.remove("hidden");
  showStatus("", "");
});
$("hubCancelBtn").addEventListener("click", () => {
  closeForm();
  showStatus("", "");
});
$("hubForm").addEventListener("submit", onSubmit);
$("hubReplaceFile").addEventListener("change", onReplaceChosen);
$("viewerBack").addEventListener("click", goBack);
window.addEventListener("popstate", onPopState);
watchSync(showSync);

watchAuth((user) => {
  if (stopWatching) stopWatching();
  stopWatching = null;
  uid = user ? user.uid : null;
  apps = [];
  replaceId = null;
  stopOffline();
  hideViewer();
  closeForm();
  showStatus("", "");
  $("hubList").textContent = "";
  startBackup(uid);
  if (!uid) return;
  stopWatching = watchApps(uid, (list) => {
    apps = list;
    render();
    keepOffline(uid, list);
    dailyBackup();
  });
});
// END OF FILE: hub.js
