// hub.js - the "My Study Apps" card
import { watchAuth } from "./firebase.js";
import { addLog } from "./app.js";
import { watchApps, addApp, replaceApp, updateApp, loadHtml } from "./store.js";

const $ = (id) => document.getElementById(id);

let uid = null;
let stopWatching = null;
let apps = [];
let replaceId = null;
const itemMessages = new Map(); // appId -> text shown under that app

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

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " bytes";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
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

    const open = makeButton("hub-open", undefined, () => openItem(item.id));
    open.appendChild(makeElement("span", "hub-name", item.name));
    open.appendChild(makeElement("span", "hub-meta", item.category || "No category"));
    const message = itemMessages.get(item.id);
    if (message) open.appendChild(makeElement("span", "hub-meta", message));

    const row = makeElement("div", "form-actions");
    row.appendChild(makeButton("btn btn-small", "Replace file", () => chooseReplacement(item.id)));
    row.appendChild(makeButton("btn btn-small btn-danger", "Move to trash", () => trash(item)));

    card.appendChild(open);
    card.appendChild(row);
    list.appendChild(card);
  }
}

// Until Phase 2, tapping an app only shows its size.
async function openItem(appId) {
  const user = uid;
  itemMessages.set(appId, "Loading...");
  render();
  try {
    const html = await loadHtml(user, appId);
    if (user !== uid) return;
    itemMessages.set(appId, "Size: " + formatSize(new Blob([html]).size));
    showStatus("", "");
  } catch (err) {
    if (user !== uid) return;
    itemMessages.delete(appId);
    fail("Could not load this app.", err);
  }
  render();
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
    itemMessages.delete(appId);
    render();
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

watchAuth((user) => {
  if (stopWatching) stopWatching();
  stopWatching = null;
  uid = user ? user.uid : null;
  apps = [];
  replaceId = null;
  itemMessages.clear();
  closeForm();
  showStatus("", "");
  $("hubList").textContent = "";
  if (!uid) return;
  stopWatching = watchApps(uid, (list) => {
    apps = list;
    render();
  });
});
// END OF FILE: hub.js
