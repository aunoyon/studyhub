// hub.js - signs the screens in and out, switches tabs, and runs the app viewer
import { watchAuth } from "./firebase.js";
import { addLog } from "./app.js";
import { watchApps } from "./store.js";
import { openApp, closeApp } from "./bridge.js";
import { watchSync } from "./progress.js";
import { keepOffline, stopOffline } from "./offline.js";
import { startBackup, dailyBackup } from "./backup-ui.js";
import { startLibrary, showApps, setLibrarySettings, openAddSheet } from "./organize.js";
import { startSettings, saveSettings } from "./settings.js";
import { $, openLayer, closeLayer, closeAllLayers, closeTo } from "./ui.js";
import { takeShared, applyLooks } from "./extras.js";
import { startUsage, stopUsage, dropUsage, watchUsage, setUsageApps, renderUsage } from "./usage.js";
import { percentOf } from "./organize.js";

const TITLES = { apps: "Apps", progress: "Progress", settings: "Settings" };

let uid = null;
let stopWatching = null;
let viewCount = 0; // goes up each time the viewer opens or closes
let tab = "apps";

function setTab(name) {
  tab = TITLES[name] ? name : "apps";
  for (const key of Object.keys(TITLES)) {
    $("tab-" + key).classList.toggle("hidden", key !== tab);
    $("nav-" + key).classList.toggle("on", key === tab);
    if (key === tab) $("nav-" + key).setAttribute("aria-current", "page");
    else $("nav-" + key).removeAttribute("aria-current");
  }
  $("pageTitle").textContent = uid ? TITLES[tab] : "Study Hub";
  document.body.dataset.tab = tab;
  $("fab").classList.toggle("hidden", tab !== "apps");
  try {
    sessionStorage.setItem("hub_tab", tab);
  } catch {
    // A reload opens on Apps.
  }
  drawTab();
  window.scrollTo(0, 0);
}

function drawTab() {
  if (uid && tab === "progress") renderUsage();
}

// A fresh start opens on Apps; a reload stays where you were.
function savedTab() {
  try {
    return sessionStorage.getItem("hub_tab") || "apps";
  } catch {
    return "apps";
  }
}

// ---------- the app viewer ----------

function viewerMessage(text, type) {
  const box = $("viewerMessage");
  box.textContent = text;
  box.className = "status-msg viewer-message" + (type ? " " + type : "") + (text ? "" : " hidden");
}

function hideViewer() {
  viewCount += 1;
  stopUsage();
  closeApp();
  $("viewer").classList.add("hidden");
}

async function openViewer(item) {
  if (!uid) return;
  viewCount += 1;
  const mine = viewCount;
  $("viewerTitle").textContent = item.name;
  $("viewer").classList.remove("hidden");
  openLayer(hideViewer); // the phone's Back button closes the app
  viewerMessage("Opening...");
  saveSettings({ recent: { [item.id]: Date.now() } }); // for "Recently opened"
  try {
    const shown = await openApp(uid, item.id, $("viewerFrame"));
    if (shown && mine === viewCount) {
      viewerMessage("");
      startUsage(uid, item.id);
    }
  } catch (err) {
    if (mine !== viewCount) return;
    viewerMessage(err && err.message ? err.message : "Could not open this app.", "error");
    addLog("Could not open the app.", err, true);
  }
}

function showSync(status) {
  const badge = $("viewerBadge");
  badge.textContent = status;
  badge.className = "sync-pill " + (status === "Synced" ? "synced" : "pending");
}

$("viewerBack").addEventListener("click", () => closeLayer());
$("fab").addEventListener("click", () => openAddSheet());
for (const key of Object.keys(TITLES)) $("nav-" + key).addEventListener("click", () => {
  closeTo(0); // folders start at the top again
  setTab(key);
});
$("showLogBtn").addEventListener("click", () => $("logBtn").click());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") drawTab(); // it may be a new day
});
watchSync(showSync);

watchAuth((user) => {
  if (stopWatching) stopWatching();
  stopWatching = null;
  uid = user ? user.uid : null;
  document.body.classList.toggle("signed-in", Boolean(uid));
  if (!user) dropUsage();
  closeAllLayers();
  stopOffline();
  hideViewer();
  startLibrary(uid, { open: openViewer });
  watchUsage(uid);
  startSettings(uid, (value) => {
    setLibrarySettings(value);
    applyLooks(value);
  });
  startBackup(uid);
  setTab(savedTab());
  if (!uid) return;
  let shared = false;
  stopWatching = watchApps(uid, (list) => {
    showApps(list);
    setUsageApps(list, percentOf);
    if (!shared) {
      shared = true;
      takeShared().catch((err) => addLog("Could not read the shared file", err, true));
    }
    keepOffline(uid, list);
    dailyBackup();
  });
});
// END OF FILE: hub.js
