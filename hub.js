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
import { startSyllabus, showTracker, addHere, setTrackerSettings } from "./syllabus.js";
import { $, openLayer, closeLayer, closeAllLayers, closeTo } from "./ui.js";
import { startStudyData, setApps, onStudyChange } from "./study-data.js";
import { renderToday } from "./today.js";
import { renderPlan } from "./planner.js";
import { renderProgress } from "./insights.js";
import { takeShared } from "./extras.js";

const TITLES = {
  today: "Today", apps: "Apps", tracker: "Syllabus", plan: "Plan", progress: "Progress", settings: "Settings"
};
const DRAW = { today: renderToday, tracker: showTracker, plan: renderPlan, progress: renderProgress };

let uid = null;
let stopWatching = null;
let viewCount = 0; // goes up each time the viewer opens or closes
let tab = "today";
let appList = [];

function setTab(name) {
  tab = TITLES[name] ? name : "today";
  for (const key of Object.keys(TITLES)) {
    $("tab-" + key).classList.toggle("hidden", key !== tab);
    $("nav-" + key).classList.toggle("on", key === tab);
    if (key === tab) $("nav-" + key).setAttribute("aria-current", "page");
    else $("nav-" + key).removeAttribute("aria-current");
  }
  $("pageTitle").textContent = uid ? TITLES[tab] : "Study Hub";
  document.body.dataset.tab = tab;
  $("fab").classList.toggle("hidden", tab !== "apps" && tab !== "tracker");
  $("fab").textContent = tab === "tracker" ? "+ New subject" : "+ Add apps";
  try {
    sessionStorage.setItem("hub_tab", tab);
  } catch {
    // A reload opens on Today.
  }
  drawTab();
  window.scrollTo(0, 0);
}

function drawTab() {
  if (uid && DRAW[tab]) DRAW[tab]();
}

// A fresh start opens on Today; a reload stays where you were.
function savedTab() {
  try {
    return sessionStorage.getItem("hub_tab") || "today";
  } catch {
    return "today";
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
  saveSettings({ recent: { [item.id]: Date.now() } }); // for "Continue"
  try {
    const shown = await openApp(uid, item.id, $("viewerFrame"));
    if (shown && mine === viewCount) viewerMessage("");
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
$("fab").addEventListener("click", () => (tab === "tracker" ? addHere() : openAddSheet()));
for (const key of Object.keys(TITLES)) $("nav-" + key).addEventListener("click", () => {
  closeTo(0); // folders start at the top again
  setTab(key);
});
$("showLogBtn").addEventListener("click", () => $("logBtn").click());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") drawTab(); // it may be a new day
});
onStudyChange(drawTab);
window.addEventListener("hub:open-app", (event) => {
  const item = appList.find((a) => a.id === event.detail);
  if (item) openViewer(item);
});
watchSync(showSync);

watchAuth((user) => {
  if (stopWatching) stopWatching();
  stopWatching = null;
  uid = user ? user.uid : null;
  document.body.classList.toggle("signed-in", Boolean(uid));
  closeAllLayers();
  stopOffline();
  hideViewer();
  startLibrary(uid, { open: openViewer });
  appList = [];
  startStudyData(uid);
  startSettings(uid, (value) => {
    setLibrarySettings(value);
    setTrackerSettings(value);
  });
  startSyllabus(uid);
  startBackup(uid);
  setTab(savedTab());
  if (!uid) return;
  let shared = false;
  stopWatching = watchApps(uid, (list) => {
    appList = list;
    setApps(list);
    showApps(list);
    if (!shared) {
      shared = true;
      takeShared().catch((err) => addLog("Could not read the shared file", err, true));
    }
    keepOffline(uid, list);
    dailyBackup();
  });
});
// END OF FILE: hub.js
