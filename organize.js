// organize.js - the app list: search, categories, pin, order, progress bars
import { db, doc, onSnapshot, getDocsFromCache, collection } from "./firebase.js";
import { updateApp } from "./store.js";
import { rebuildValue } from "./progress.js";
import { saveSettings } from "./settings.js";
import { addLog } from "./app.js";

const $ = (id) => document.getElementById(id);
const ALL = "all";
const NONE = "none";

let uid = null;
let actions = null; // { open, replace, trash } from hub.js
let apps = null; // null = not loaded yet
let saved = []; // categories from settings
const openMore = new Set();
const watchers = new Map(); // appId -> stop watching its progress
const percents = new Map();
const bars = new Map(); // appId -> the bar on screen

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

function categories() {
  const names = new Set(saved);
  (apps || []).forEach((item) => { if (item.category) names.add(item.category); });
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function fill(select, pairs, wanted) {
  select.textContent = "";
  pairs.forEach(([value, label]) => select.appendChild(new Option(label, value)));
  select.value = wanted;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

// Category values get "c:" so a category called "all" still works.
function fillCategories() {
  const pairs = categories().map((name) => ["c:" + name, name]);
  fill($("hubFilter"), [[ALL, "All categories"], [NONE, "No category"], ...pairs], $("hubFilter").value);
  fill($("catSelect"), pairs.length ? pairs : [["", "No categories yet"]], $("catSelect").value);
  $("catList").textContent = "";
  categories().forEach((name) => $("catList").appendChild(new Option(name)));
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

// The app's own key hub_progress = {"done":n,"total":n}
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

// Swaps two neighbours, then numbers everything 0, 1, 2...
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
  open.appendChild(make("span", "hub-meta", item.category || "No category"));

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
  more.appendChild(make("summary", "", "More"));

  const row = make("div", "form-actions");
  row.appendChild(button("btn", item.pinned ? "Unpin" : "Pin",
    () => updateApp(uid, item.id, { pinned: !item.pinned })));
  if (canMove) {
    const index = apps.indexOf(item);
    for (const [label, step] of [["Move up", -1], ["Move down", 1]]) {
      const control = button("btn", label, () => move(index, step));
      const other = apps[index + step];
      control.disabled = !other || other.pinned !== item.pinned;
      row.appendChild(control);
    }
  }
  row.appendChild(button("btn", "Replace file", () => actions.replace(item.id)));
  row.appendChild(button("btn btn-danger", "Move to trash", () => actions.trash(item)));

  const label = make("label", "field");
  const select = make("select", "input");
  fill(select, [["", "No category"], ...categories().map((name) => [name, name])], item.category || "");
  select.addEventListener("change", () => updateApp(uid, item.id, { category: select.value }));
  label.append(make("span", "field-label", "Category"), select);

  more.append(label, row);
  box.append(open, bar, more);
  return box;
}

function render() {
  const list = $("hubList");
  list.textContent = "";
  bars.clear();
  if (!apps) return;
  fillCategories();
  const words = $("hubSearch").value.trim().toLowerCase();
  const filter = $("hubFilter").value;
  const shown = apps.filter((item) =>
    item.name.toLowerCase().includes(words) &&
    (filter === ALL || (filter === NONE ? !item.category : "c:" + item.category === filter)));
  const canMove = !words && filter === ALL;
  $("hubHint").textContent = canMove ? "" : "To move apps up or down, clear search and show all categories.";
  if (shown.length === 0) {
    list.appendChild(make("div", "empty-state",
      apps.length ? "No apps match." : "No apps yet. Tap + Add app."));
    return;
  }
  shown.forEach((item) => {
    list.appendChild(card(item, canMove));
    paintBar(item.id);
  });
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
  $("hubSearch").value = "";
  $("hubFilter").value = ALL;
  $("catStatus").textContent = "";
  render();
}

function addCategory() {
  const name = $("catName").value.trim();
  if (!uid || !name) return;
  saveSettings({ categories: Array.from(new Set([...categories(), name])) });
  $("catName").value = "";
  $("catStatus").textContent = "Category added.";
}

// Renames it in the list and in every app that has it (trash too).
async function renameCategory() {
  const from = $("catSelect").value.slice(2);
  const to = $("catNewName").value.trim();
  if (!uid || !from || !to || from === to) return;
  const user = uid;
  try {
    const all = await getDocsFromCache(collection(db, "users", user, "apps"));
    const names = categories().map((name) => (name === from ? to : name));
    all.docs
      .filter((item) => item.data().category === from)
      .forEach((item) => updateApp(user, item.id, { category: to }));
    saveSettings({ categories: Array.from(new Set(names)) });
    $("catNewName").value = "";
    $("catStatus").textContent = "Category renamed.";
  } catch (err) {
    $("catStatus").textContent = "Could not rename.";
    addLog("Could not rename the category", err, true);
  }
}

$("hubSearch").addEventListener("input", render);
$("hubFilter").addEventListener("change", render);
$("catAddBtn").addEventListener("click", addCategory);
$("catRenameBtn").addEventListener("click", renameCategory);
// END OF FILE: organize.js
