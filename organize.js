// organize.js - HTML mini-app list: search, categories, folders, rename, pin, reorder, hub_progress bars
import { db, doc, onSnapshot, getDocs, collection } from "./firebase.js";
import { updateApp } from "./store.js";
import { rebuildValue } from "./codec.js";
import { saveSettings } from "./settings.js";
import { addLog } from "./app.js";

const $ = (id) => document.getElementById(id);
const ALL = "all";
const NONE = "none";

let uid = null;
let actions = null;
let apps = null;
let saved = [];
let activeFolderFilter = ""; // optional folder filter from Shelf
let folderOptions = [];
const openMore = new Set();
const watchers = new Map();
const percents = new Map();
const bars = new Map();

function make(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(className, text, onClick) {
  const element = make("button", className, text);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function categories() {
  const names = new Set(saved);
  (apps || []).forEach((item) => { if (item.category) names.add(item.category); });
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function fill(select, pairs, wanted) {
  if (!select) return;
  select.textContent = "";
  pairs.forEach(([value, label]) => select.appendChild(new Option(label, value)));
  select.value = wanted;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

function fillCategories() {
  const pairs = categories().map((name) => ["c:" + name, name]);
  const filter = $("hubFilter");
  if (filter) {
    fill(filter, [[ALL, "All categories"], [NONE, "No category"], ...pairs], filter.value);
  }
  const catSel = $("catSelect");
  if (catSel) {
    fill(catSel, pairs.length ? pairs : [["", "No categories yet"]], catSel.value);
  }
  const dl = $("catList");
  if (dl) {
    dl.textContent = "";
    categories().forEach((name) => dl.appendChild(new Option(name)));
  }
}

function paintBar(appId) {
  const bar = bars.get(appId);
  if (!bar) return;
  const percent = percents.get(appId);
  bar.classList.toggle("hidden", percent === undefined);
  if (percent === undefined) return;
  bar.firstChild.value = percent;
  bar.lastChild.textContent = percent + "%";
}

function readPercent(data) {
  try {
    const { done, total } = JSON.parse(rebuildValue(data));
    if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return undefined;
    return Math.round(Math.min(1, Math.max(0, done / total)) * 100);
  } catch {
    return undefined;
  }
}

function watchBars() {
  if (!apps || !uid) return;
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
      (err) => addLog("Could not read app progress bar", err, true)
    ));
  }
}

function move(index, step) {
  const order = apps.slice();
  [order[index], order[index + step]] = [order[index + step], order[index]];
  order.forEach((item, n) => {
    if (item.order !== n) updateApp(uid, item.id, { order: n });
  });
}

function card(item, canMove) {
  const box = make("div", "hub-item");
  const open = button("hub-open", undefined, () => actions.open(item));
  open.appendChild(make("span", "hub-name", (item.pinned ? "📌 " : "") + item.name));

  const folderName = folderOptions.find((f) => f.id === item.folderId)?.name;
  const metaParts = [item.category || "No category"];
  if (folderName) metaParts.push("📁 " + folderName);
  if (item.size) metaParts.push(formatSize(item.size));
  open.appendChild(make("span", "hub-meta", metaParts.join(" · ")));

  const bar = make("div", "hub-progress hidden");
  const progress = make("progress", "");
  progress.max = 100;
  bar.append(progress, make("span", "hub-meta", ""));
  bars.set(item.id, bar);

  const more = make("details", "hub-more");
  more.open = openMore.has(item.id);
  more.addEventListener("toggle", () => {
    if (more.open) openMore.add(item.id);
    else openMore.delete(item.id);
  });
  more.appendChild(make("summary", "", "Manage"));

  const row = make("div", "form-actions");
  row.appendChild(button("btn btn-small", item.pinned ? "Unpin" : "Pin",
    () => updateApp(uid, item.id, { pinned: !item.pinned })));

  row.appendChild(button("btn btn-small", "Rename", () => {
    const next = window.prompt("Rename study app:", item.name);
    if (next && next.trim() && next.trim() !== item.name) {
      updateApp(uid, item.id, { name: next.trim() });
    }
  }));

  if (canMove) {
    const index = apps.indexOf(item);
    for (const [label, step] of [["Up", -1], ["Down", 1]]) {
      const control = button("btn btn-small", label, () => move(index, step));
      const other = apps[index + step];
      control.disabled = !other || Boolean(other.pinned) !== Boolean(item.pinned);
      row.appendChild(control);
    }
  }
  row.appendChild(button("btn btn-small", "Replace HTML", () => actions.replace(item.id)));
  row.appendChild(button("btn btn-small btn-danger", "Trash", () => actions.trash(item)));

  const catField = make("label", "field");
  const catSelect = make("select", "input");
  fill(catSelect, [["", "No category"], ...categories().map((n) => [n, n])], item.category || "");
  catSelect.addEventListener("change", () => updateApp(uid, item.id, { category: catSelect.value }));
  catField.append(make("span", "field-label", "Category"), catSelect);

  const folderField = make("label", "field");
  const folderSelect = make("select", "input");
  fill(folderSelect, [["", "Unassigned"], ...folderOptions.map((f) => [f.id, f.icon + " " + f.name])], item.folderId || "");
  folderSelect.addEventListener("change", () => updateApp(uid, item.id, { folderId: folderSelect.value }));
  folderField.append(make("span", "field-label", "Folder"), folderSelect);

  more.append(catField, folderField, row);
  box.append(open, bar, more);
  return box;
}

function render() {
  const list = $("hubList");
  if (!list) return;
  list.textContent = "";
  bars.clear();
  if (!apps) return;
  fillCategories();

  const words = ($("hubSearch")?.value || "").trim().toLowerCase();
  const filter = $("hubFilter")?.value || ALL;
  const shown = apps.filter((item) => {
    const matchName = item.name.toLowerCase().includes(words);
    const matchCat = filter === ALL || (filter === NONE ? !item.category : "c:" + item.category === filter);
    const matchFolder = !activeFolderFilter || item.folderId === activeFolderFilter;
    return matchName && matchCat && matchFolder;
  });

  const canMove = !words && filter === ALL && !activeFolderFilter;
  const hint = $("hubHint");
  if (hint) {
    hint.textContent = canMove ? "" : "Clear search/filters to reorder apps up or down.";
  }
  if (shown.length === 0) {
    list.appendChild(make("div", "empty-state",
      apps.length ? "No study apps match this filter." : "No HTML mini-apps yet. Tap + Add app to upload one."));
    return;
  }
  shown.forEach((item) => {
    list.appendChild(card(item, canMove));
    paintBar(item.id);
  });
}

export function getLoadedApps() {
  return apps || [];
}

export function setFolderOptions(folders) {
  folderOptions = Array.isArray(folders) ? folders : [];
  const formFolder = $("hubFolder");
  if (formFolder) {
    fill(formFolder, [["", "No folder"], ...folderOptions.map((f) => [f.id, f.icon + " " + f.name])], formFolder.value);
  }
  if (apps) render();
}

export function setAppFolderFilter(folderId) {
  activeFolderFilter = folderId || "";
  if (apps) render();
}

export function showApps(list) {
  apps = list;
  watchBars();
  render();
}

export function setCategories(list) {
  saved = list;
  if (apps) render();
  else fillCategories();
}

export function startOrganize(userId, handlers) {
  watchers.forEach((stop) => stop());
  watchers.clear();
  percents.clear();
  openMore.clear();
  uid = userId;
  actions = handlers;
  apps = null;
  if ($("hubSearch")) $("hubSearch").value = "";
  if ($("hubFilter")) $("hubFilter").value = ALL;
  if ($("catStatus")) $("catStatus").textContent = "";
  render();
}

function addCategory() {
  const input = $("catName");
  const name = input ? input.value.trim() : "";
  if (!uid || !name) return;
  saveSettings({ categories: Array.from(new Set([...categories(), name])) });
  input.value = "";
  if ($("catStatus")) $("catStatus").textContent = "Category added.";
}

async function renameCategory() {
  const from = ($("catSelect")?.value || "").slice(2);
  const to = ($("catNewName")?.value || "").trim();
  if (!uid || !from || !to || from === to) return;
  const user = uid;
  try {
    const all = await getDocs(collection(db, "users", user, "apps"));
    const names = categories().map((name) => (name === from ? to : name));
    all.docs
      .filter((item) => item.data().category === from)
      .forEach((item) => updateApp(user, item.id, { category: to }));
    saveSettings({ categories: Array.from(new Set(names)) });
    if ($("catNewName")) $("catNewName").value = "";
    if ($("catStatus")) $("catStatus").textContent = "Category renamed.";
  } catch (err) {
    if ($("catStatus")) $("catStatus").textContent = "Could not rename category.";
    addLog("Could not rename category", err, true);
  }
}

export function initOrganizeUI() {
  $("hubSearch")?.addEventListener("input", render);
  $("hubFilter")?.addEventListener("change", render);
  $("catAddBtn")?.addEventListener("click", addCategory);
  $("catRenameBtn")?.addEventListener("click", renameCategory);
}
