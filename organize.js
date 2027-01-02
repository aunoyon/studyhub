// organize.js - the Apps screen: search, folders, shelves, and each app's menu
import { db, doc, onSnapshot, getDocsFromCache, collection } from "./firebase.js";
import { addApp, replaceApp, updateApp, loadHtml } from "./store.js";
import { markReady } from "./offline.js";
import { rebuildValue } from "./kv.js";
import { saveSettings } from "./settings.js";
import { addLog } from "./app.js";
import {
  $, el, button, openSheet, closeSheet, toast, monogram, colorOf, dayText, ago, downloadFile, fileName, shorten
} from "./ui.js";
import { byName, crumbs, goDown, goUpTo, viewSwitch, folderCard } from "./explorer.js";

const RECENT_SHOWN = 4;
const NAME_LENGTH = 80;

let uid = null;
let openViewer = () => {};
let onPercents = () => {};
let percentTimer = 0;
let apps = null; // null = not loaded yet
let loadError = "";
let settings = {};
let path = []; // the open folder, e.g. ["BCS", "BCS/English"]
let replaceId = null;
const watchers = new Map(); // appId -> stop watching its progress
const percents = new Map();
const bars = new Map(); // appId -> progress bars on screen

function fail(message, err) {
  toast(err && err.message ? message + " " + err.message : message, { error: true });
  addLog(message, err, true);
}

// ---------- folders ----------
// An app's "category" is its folder path, like "BCS/English". "" is the top (Home).

const here = () => path[path.length - 1] || "";
const parentOf = (p) => p.split("/").slice(0, -1).join("/");
const leafName = (p) => p.split("/").pop();
const join = (a, b) => [a, b].filter(Boolean).join("/");
const cleanName = (text) => shorten(text.replace(/\//g, "-").trim(), 60);

function folders() {
  const all = new Set();
  const add = (p) => {
    const parts = String(p || "").split("/").filter(Boolean);
    parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join("/")));
  };
  (Array.isArray(settings.categories) ? settings.categories : []).forEach(add);
  (apps || []).forEach((item) => add(item.category));
  return Array.from(all).sort(byName);
}

function saveFolders(list) {
  const categories = Array.from(new Set(list.filter(Boolean)));
  settings = { ...settings, categories };
  saveSettings({ categories });
}

const keepFolder = (p) => { if (p) saveFolders([...folders(), p]); };

function openFolder(target) {
  const parts = target.split("/").filter(Boolean);
  const keys = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  $("hubSearch").value = "";
  goDown(path, keys, (next) => { path = next; render(); });
}

// Renames or moves a folder, with everything inside it (trashed apps too).
async function movePath(from, to) {
  if (!uid || from === to) return;
  const user = uid;
  const remap = (p) => (p === from ? to : p.startsWith(from + "/") ? join(to, p.slice(from.length + 1)) : p);
  try {
    const all = await getDocsFromCache(collection(db, "users", user, "apps"));
    const known = folders();
    all.docs.forEach((item) => {
      const old = item.data().category || "";
      if (remap(old) !== old) updateApp(user, item.id, { category: remap(old) });
    });
    saveFolders(known.map(remap));
    render();
  } catch (err) {
    fail("Could not change the folder.", err);
  }
}

// Every folder as a tappable list, for "Move to folder".
function folderList(current, skip, onPick) {
  const choices = ["", ...folders()].filter((p) => !skip || (p !== skip && !p.startsWith(skip + "/")));
  return choices.map((p) => {
    const node = button("menu-item pick", (p ? leafName(p) : "Home") + (p === current ? " (here now)" : ""), () => onPick(p));
    node.style.paddingLeft = (p ? p.split("/").length : 0) * 1.1 + 0.2 + "rem";
    return node;
  });
}

function nameSheet(title, value, label, save) {
  const input = el("input", { class: "input", value, maxlength: NAME_LENGTH, "aria-label": "Name", placeholder: "Name" });
  openSheet(title, el("form", {
    class: "sheet-form",
    onsubmit: (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      save(name);
      closeSheet();
    }
  }, input, el("button", { type: "submit", class: "btn btn-primary", text: label })));
  input.focus();
}

function newFolder() {
  if (!uid) return;
  nameSheet("New folder", "", "Create folder", (name) => {
    keepFolder(join(here(), cleanName(name)));
    render();
  });
}

function folderMenu(p) {
  openSheet(leafName(p),
    button("menu-item", "Open", () => closeSheet(() => openFolder(p))),
    button("menu-item", "Rename", () => nameSheet("Rename folder", leafName(p), "Save name",
      (name) => movePath(p, join(parentOf(p), cleanName(name))))),
    button("menu-item", "Move to folder", () => openSheet("Move " + leafName(p),
      folderList(parentOf(p), p, (target) => { movePath(p, join(target, leafName(p))); closeSheet(); }))),
    button("menu-item danger", "Delete folder", () => {
      if (!window.confirm("Delete the folder \"" + leafName(p) + "\"? What is inside moves up one level.")) return;
      movePath(p, parentOf(p));
      closeSheet();
    }));
}

// ---------- progress bars: the app's own key hub_progress = {"done":n,"total":n} ----------

function percentFrom(data) {
  try {
    const { done, total } = JSON.parse(rebuildValue(data));
    if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return undefined;
    return Math.round(Math.min(1, Math.max(0, done / total)) * 100);
  } catch {
    return undefined;
  }
}

export const percentOf = (appId) => percents.get(appId);

export function watchPercents(callback) {
  onPercents = callback;
}

// Many apps report at once after signing in, so the news is passed on once.
function percentsChanged() {
  clearTimeout(percentTimer);
  percentTimer = setTimeout(() => onPercents(), 100);
}

function paintBar(appId) {
  const percent = percents.get(appId);
  for (const bar of bars.get(appId) || []) {
    bar.classList.toggle("hidden", percent === undefined);
    if (percent === undefined) continue;
    bar.style.setProperty("--done", percent + "%");
    bar.lastChild.textContent = percent + "%";
  }
}

function watchBars() {
  const ids = new Set(apps.map((item) => item.id));
  for (const [appId, stop] of watchers) {
    if (ids.has(appId)) continue;
    stop();
    watchers.delete(appId);
    percents.delete(appId);
  }
  for (const appId of ids) {
    if (watchers.has(appId)) continue;
    watchers.set(appId, onSnapshot(
      doc(db, "users", uid, "apps", appId, "kv", "hub_progress"),
      (snapshot) => {
        const percent = snapshot.exists() ? percentFrom(snapshot.data()) : undefined;
        if (percents.get(appId) === percent) return;
        percents.set(appId, percent);
        paintBar(appId);
        percentsChanged();
      },
      (err) => addLog("Could not read the progress bar", err, true)
    ));
  }
}

// ---------- one app: its tile and its menu ----------

function details(item) {
  const size = item.size >= 1048576 ? (item.size / 1048576).toFixed(1) + " MB"
    : Math.max(1, Math.round((item.size || 0) / 1024)) + " KB";
  const opened = (settings.recent || {})[item.id];
  return size + (opened ? ", opened " + ago(dayText(new Date(opened))) : ", not opened yet");
}

function tile(item) {
  const open = button("app-open", undefined, () => openViewer(item));
  const bar = el("span", { class: "app-progress hidden" },
    el("span", { class: "track" }, el("span")), el("span"));
  open.append(
    el("span", { class: "app-mark", "aria-hidden": "true", text: monogram(item.name) }),
    el("span", { class: "app-name", text: item.name }),
    el("span", { class: "app-detail", text: details(item) }),
    bar);
  if (!bars.has(item.id)) bars.set(item.id, []);
  bars.get(item.id).push(bar);
  const more = button("app-more", "⋮", () => appMenu(item), { "aria-label": "Options for " + item.name });
  return el("article", { class: "app", "data-color": colorOf(item.category || item.name) }, open, more);
}

// Swaps two apps in your order, then numbers everything 0, 1, 2...
function move(item, other) {
  const order = apps.slice();
  const i = order.findIndex((a) => a.id === item.id);
  const j = order.findIndex((a) => a.id === other.id);
  [order[i], order[j]] = [order[j], order[i]];
  order.forEach((a, n) => { if (a.order !== n) updateApp(uid, a.id, { order: n }); });
}

function appMenu(item) {
  const group = apps.filter((a) => Boolean(a.pinned) === Boolean(item.pinned) &&
    (item.pinned || (a.category || "") === (item.category || "")));
  const at = group.findIndex((a) => a.id === item.id);
  const canMove = (settings.sort || "mine") === "mine" && !$("hubSearch").value.trim();
  const entry = (label, onClick, extra = "") => button("menu-item " + extra, label, onClick);
  openSheet(item.name,
    entry("Open", () => closeSheet(() => openViewer(item))),
    entry(item.pinned ? "Unpin" : "Pin to the top", () => {
      updateApp(uid, item.id, { pinned: !item.pinned });
      closeSheet();
    }),
    canMove && at > 0 ? entry("Move earlier", () => { move(item, group[at - 1]); closeSheet(); }) : null,
    canMove && at < group.length - 1 ? entry("Move later", () => { move(item, group[at + 1]); closeSheet(); }) : null,
    entry("Rename", () => renameSheet(item)),
    entry("Move to folder", () => openSheet("Move " + item.name,
      folderList(item.category || "", null, (target) => {
        updateApp(uid, item.id, { category: target });
        keepFolder(target);
        closeSheet();
      }))),
    entry("Update the file", () => { chooseReplacement(item.id); closeSheet(); }),
    entry("Download a copy", () => { download(item); closeSheet(); }),
    entry("Move to trash", () => { trash(item); closeSheet(); }, "danger"));
}

function renameSheet(item) {
  nameSheet("Rename app", item.name, "Save name", (name) => updateApp(uid, item.id, { name }, { touch: true }));
}

function isHtmlFile(file) {
  return /\.html?$/i.test(file.name) || file.type === "text/html";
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
    toast("Choose a .html file.", { error: true });
    return;
  }
  toast("Updating...");
  try {
    await replaceApp(uid, appId, file);
    toast("App updated.");
    addLog("Replaced an app file", null, false);
  } catch (err) {
    fail("Could not update the app.", err);
  }
}

async function download(item) {
  try {
    downloadFile(fileName(item.name) + ".html", await loadHtml(uid, item.id), "text/html");
  } catch (err) {
    fail("Could not download the app.", err);
  }
}

function trash(item) {
  const user = uid;
  updateApp(user, item.id, { deleted: true });
  addLog("Moved an app to trash", null, false);
  toast("Moved to trash.", { action: "Undo", onAction: () => updateApp(user, item.id, { deleted: false }) });
}

// ---------- adding one or many apps ----------

// The page's <title>, or else the file name.
async function nameFor(file) {
  try {
    const title = new DOMParser().parseFromString(await file.text(), "text/html").title.trim();
    if (title) return shorten(title, NAME_LENGTH);
  } catch {
    // Fall back to the file name.
  }
  return shorten(file.name.replace(/\.html?$/i, "").replace(/[_-]+/g, " ").trim(), NAME_LENGTH) || "New app";
}

// "ready" holds files that were dropped, pasted or shared into the app.
export function openAddSheet(ready) {
  if (!uid) return;
  let chosen = [];
  let picks = 0; // only the newest choice of files counts
  let busy = false;
  const list = el("div", { class: "picked" });
  const picker = el("select", { class: "input", "aria-label": "Folder" },
    ...["", ...folders()].map((p) => el("option", { value: p, text: p ? p.split("/").join(" / ") : "Home" })));
  picker.value = here();
  const add = el("button", { type: "submit", class: "btn btn-primary", text: "Add app", disabled: true });
  const files = el("input", {
    type: "file", class: "input", accept: ".html,.htm,text/html", multiple: true,
    "aria-label": "Choose HTML files"
  });

  const choose = async (all) => {
    picks += 1;
    const turn = picks;
    add.disabled = true;
    const good = all.filter(isHtmlFile);
    const next = await Promise.all(good.map(async (file) => ({
      file,
      input: el("input", { class: "input", value: await nameFor(file), maxlength: NAME_LENGTH, "aria-label": "Name for " + file.name })
    })));
    if (turn !== picks) return;
    chosen = next;
    list.replaceChildren(...chosen.map((item) => item.input));
    if (good.length < all.length) {
      list.append(el("p", { class: "status-msg error", text: "Files that are not .html were left out." }));
    }
    add.disabled = chosen.length === 0;
    add.textContent = chosen.length > 1 ? "Add " + chosen.length + " apps" : "Add app";
  };
  files.addEventListener("change", () => choose(Array.from(files.files)));

  const onSubmit = async (event) => {
    event.preventDefault();
    if (busy || !chosen.length || !uid) return;
    busy = true;
    const user = uid;
    const category = picker.value;
    add.disabled = true;
    files.disabled = true;
    let done = 0;
    for (const [n, item] of chosen.entries()) {
      if (user !== uid) break; // signed out meanwhile
      add.textContent = "Adding " + (n + 1) + " of " + chosen.length + "...";
      try {
        const { id, ver } = await addApp(user, item.file, item.input.value.trim() || item.file.name, category);
        done += 1;
        markReady(user, id, ver);
      } catch (err) {
        fail("Could not add " + item.file.name + ".", err);
      }
    }
    if (done) {
      keepFolder(category);
      addLog("Added apps: " + done, null, false);
      if (done === chosen.length) toast(done > 1 ? done + " apps added." : "App added.");
    }
    if (form.isConnected) closeSheet(); // not if another sheet took its place
  };

  const form = el("form", { class: "sheet-form", onsubmit: onSubmit },
    el("p", { class: "muted", text: "Pick one or many .html files. Each gets its page title as its name." }),
    files, list, el("p", { class: "field-label", text: "Folder" }), picker, add);
  openSheet("Add apps", form);
  if (Array.isArray(ready)) choose(ready);
}

// ---------- the screen ----------

function shelf(title, nodes) {
  if (!nodes.length) return null;
  return el("section", { class: "shelf" },
    title ? el("h3", { class: "shelf-head", text: title }) : null,
    el("div", { class: "grid" }, ...nodes));
}

const inside = (item, p) => !p || item.category === p || String(item.category || "").startsWith(p + "/");

function sorted(list) {
  const recent = settings.recent || {};
  const copy = list.slice(); // already "my order": pinned first, then your order
  if (settings.sort === "az") copy.sort((a, b) => byName(a.name, b.name));
  if (settings.sort === "date") copy.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  if (settings.sort === "recent") copy.sort((a, b) => (recent[b.id] || 0) - (recent[a.id] || 0));
  return copy;
}

function sortedFolders(list) {
  const recent = settings.recent || {};
  const newest = (p, value) => Math.max(0, ...apps.filter((a) => inside(a, p)).map(value));
  const value = settings.sort === "date" ? (a) => a.updatedAtMs || 0
    : settings.sort === "recent" ? (a) => recent[a.id] || 0 : null;
  return value ? list.slice().sort((a, b) => newest(b, value) - newest(a, value)) : list;
}

function folderNode(p, showWhere) {
  const subs = folders().filter((other) => parentOf(other) === p).length;
  const count = apps.filter((a) => inside(a, p)).length;
  const meta = [subs ? subs + (subs > 1 ? " folders" : " folder") : "", count + (count === 1 ? " app" : " apps")]
    .filter(Boolean).join(", ");
  return folderCard({
    name: leafName(p),
    meta,
    detail: showWhere && parentOf(p) ? "in " + parentOf(p).split("/").join(" / ") : "",
    color: colorOf(p),
    onOpen: () => openFolder(p),
    onMenu: () => folderMenu(p)
  });
}

function render() {
  const list = $("hubList");
  list.replaceChildren();
  bars.clear();
  const view = settings.view === "list" ? "list" : "grid";
  list.classList.toggle("as-list", view === "list");
  viewSwitch($("appView"), view, (value) => {
    settings = { ...settings, view: value };
    saveSettings({ view: value });
    render();
  });
  $("sortSelect").value = settings.sort || "mine";
  $("viewRow").classList.toggle("hidden", !apps);
  crumbs($("appCrumbs"), "Home", path.map(leafName), goUpTo);
  if (!apps) {
    if (uid) list.append(el("p", { class: "empty-state", text: loadError || "Loading your apps..." }));
    return;
  }

  const all = folders();
  const words = $("hubSearch").value.trim().toLowerCase();
  const cwd = here();
  const parts = [];
  if (words) {
    // Search looks in this folder and everything below it.
    const found = all.filter((p) => (!cwd || p.startsWith(cwd + "/")) && leafName(p).toLowerCase().includes(words));
    const hits = sorted(apps).filter((a) => inside(a, cwd) && a.name.toLowerCase().includes(words));
    parts.push(shelf(null, [...found.map((p) => folderNode(p, true)), ...hits.map(tile)]));
  } else {
    const subs = sortedFolders(all.filter((p) => parentOf(p) === cwd));
    let files = sorted(apps).filter((a) => (a.category || "") === cwd);
    const pinned = cwd ? [] : sorted(apps).filter((a) => a.pinned);
    if (!cwd) files = files.filter((a) => !a.pinned);
    // Pinned apps first, then folders and apps, then the ones you opened last.
    parts.push(shelf("Pinned", pinned.map(tile)));
    parts.push(shelf(pinned.length ? "Folders and apps" : null,
      [...subs.map((p) => folderNode(p)), ...files.map(tile)]));
    if (!cwd && apps.length >= 5) {
      const recent = settings.recent || {};
      const last = apps.filter((a) => recent[a.id]).sort((a, b) => recent[b.id] - recent[a.id]);
      parts.push(shelf("Recently opened", last.slice(0, RECENT_SHOWN).map(tile)));
    }
  }

  list.append(...parts.filter(Boolean));
  if (!list.childElementCount) {
    const text = words ? "Nothing matches that word here."
      : cwd ? "This folder is empty. Add apps here, or move some in from their \u22ee menu."
        : "No apps yet. Add your HTML study files. You can pick many at once.";
    list.append(el("div", { class: "empty-state" }, el("p", { text }),
      words ? null : button("btn btn-primary", "Add apps", openAddSheet)));
  }
  for (const appId of bars.keys()) paintBar(appId);
}

// ---------- called by hub.js ----------

export function showApps(list) {
  apps = list;
  loadError = "";
  watchBars();
  render();
}

export function showAppsError() {
  loadError = "Could not load your apps. Check your internet and reload. The Log button has the details.";
  render();
}

export function setLibrarySettings(value) {
  settings = value || {};
  render();
}

export function startLibrary(userId, handlers) {
  watchers.forEach((stop) => stop());
  watchers.clear();
  percents.clear();
  clearTimeout(percentTimer);
  uid = userId;
  openViewer = handlers.open;
  apps = null;
  loadError = "";
  path = [];
  $("hubSearch").value = "";
  render();
}

$("hubSearch").addEventListener("input", render);
$("sortSelect").addEventListener("change", () => {
  settings = { ...settings, sort: $("sortSelect").value };
  saveSettings({ sort: settings.sort });
  render();
});
$("newFolderBtn").addEventListener("click", newFolder);
$("hubReplaceFile").addEventListener("change", onReplaceChosen);
// END OF FILE: organize.js
