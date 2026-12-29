// organize.js - the Apps screen: search, categories, shelves, and each app's menu
import { db, doc, onSnapshot, getDocsFromCache, collection } from "./firebase.js";
import { addApp, replaceApp, updateApp, loadHtml } from "./store.js";
import { rebuildValue } from "./progress.js";
import { saveSettings } from "./settings.js";
import { addLog } from "./app.js";
import { $, el, button, openSheet, closeSheet, toast, monogram, colorOf, dayText, ago } from "./ui.js";
import { byName, crumbs, goDown, goUpTo, viewSwitch, folderCard } from "./explorer.js";
import { getTopics, getSubjects, onStudyChange } from "./study-data.js";
import { progressOf } from "./study.js";

const RECENT_SHOWN = 8;

let uid = null;
let openViewer = () => {};
let apps = null; // null = not loaded yet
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
const cleanName = (text) => text.replace(/\//g, "-").trim().slice(0, 60);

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
  const input = el("input", { class: "input", value, "aria-label": "Name", placeholder: "Name" });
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

function readPercent(data) {
  try {
    const { done, total } = JSON.parse(rebuildValue(data));
    if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return undefined;
    return Math.round(Math.min(1, Math.max(0, done / total)) * 100);
  } catch {
    return undefined;
  }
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
        percents.set(appId, snapshot.exists() ? readPercent(snapshot.data()) : undefined);
        paintBar(appId);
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
  const group = apps.filter((a) => a.pinned === item.pinned &&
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
  nameSheet("Rename app", item.name, "Save name", (name) => updateApp(uid, item.id, { name }));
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
    const html = await loadHtml(uid, item.id);
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const name = item.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "app";
    const link = el("a", { href: url, download: name + ".html" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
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
    if (title) return title.slice(0, 80);
  } catch {
    // Fall back to the file name.
  }
  return file.name.replace(/\.html?$/i, "").replace(/[_-]+/g, " ").trim() || "New app";
}

// "ready" holds files that were dropped, pasted or shared into the app.
export function openAddSheet(ready) {
  if (!uid) return;
  let chosen = [];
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
    const good = all.filter(isHtmlFile);
    chosen = await Promise.all(good.map(async (file) => ({
      file,
      input: el("input", { class: "input", value: await nameFor(file), "aria-label": "Name for " + file.name })
    })));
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
    if (!chosen.length || !uid) return;
    const user = uid;
    const category = picker.value;
    add.disabled = true;
    let done = 0;
    for (const [n, item] of chosen.entries()) {
      add.textContent = "Adding " + (n + 1) + " of " + chosen.length + "...";
      try {
        const appId = await addApp(user, item.file, item.input.value.trim() || item.file.name, category);
        done += 1;
        try {
          localStorage.setItem("hub_loaded_" + user + "_" + appId, "1");
        } catch (err) {
          addLog("Could not remember this app on this device", err, true);
        }
      } catch (err) {
        fail("Could not add " + item.file.name + ".", err);
      }
    }
    if (done) {
      keepFolder(category);
      addLog("Added apps: " + done, null, false);
      if (done === chosen.length) toast(done > 1 ? done + " apps added." : "App added.");
    }
    closeSheet();
  };

  openSheet("Add apps", el("form", { class: "sheet-form", onsubmit: onSubmit },
    el("p", { class: "muted", text: "Pick one or many .html files. Each gets its page title as its name." }),
    files, list, el("p", { class: "field-label", text: "Folder" }), picker, add));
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

// Folders first (like Explorer), then apps, in the chosen order.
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

// How far you are with the topics this folder is for: topics linked to its apps,
// or else the subject with the same name.
function folderProgress(p) {
  const ids = new Set(apps.filter((a) => inside(a, p)).map((a) => a.id));
  let topics = getTopics().filter((t) => t.info.apps.some((a) => ids.has(a)));
  if (!topics.length) {
    const subject = getSubjects().find((s) => s.name.toLowerCase() === leafName(p).toLowerCase());
    if (subject) topics = getTopics(subject.exam).filter((t) => t.subjectId === subject.id);
  }
  return topics.length ? Math.round(progressOf(topics) * 100) : undefined;
}

function folderBar(p) {
  const percent = folderProgress(p);
  if (percent === undefined) return undefined;
  const bar = el("span", { class: "app-progress" },
    el("span", { class: "track" }, el("span")), el("span", { text: percent + "%" }));
  bar.style.setProperty("--done", percent + "%");
  return bar;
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
    onMenu: () => folderMenu(p),
    extra: folderBar(p)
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
    if (uid) list.append(el("p", { class: "empty-state", text: "Loading your apps..." }));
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
    const home = !cwd && (settings.sort || "mine") === "mine";
    if (home) files = files.filter((a) => !a.pinned);
    // Folders and apps first, like Explorer; shortcuts underneath.
    parts.push(shelf(null, [...subs.map((p) => folderNode(p)), ...files.map(tile)]));
    if (home) {
      parts.push(shelf("Pinned", apps.filter((a) => a.pinned).map(tile)));
      const recent = settings.recent || {};
      const last = apps.filter((a) => recent[a.id]).sort((a, b) => recent[b.id] - recent[a.id]).slice(0, 4);
      if (apps.length >= 5) parts.push(shelf("Recently opened", last.map(tile)));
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
  watchBars();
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
  uid = userId;
  openViewer = handlers.open;
  apps = null;
  path = [];
  $("hubSearch").value = "";
  render();
}

onStudyChange(() => { if (apps) render(); }); // folder progress bars
$("hubSearch").addEventListener("input", render);
$("sortSelect").addEventListener("change", () => {
  settings = { ...settings, sort: $("sortSelect").value };
  saveSettings({ sort: settings.sort });
  render();
});
$("newFolderBtn").addEventListener("click", newFolder);
$("hubReplaceFile").addEventListener("change", onReplaceChosen);
// END OF FILE: organize.js
