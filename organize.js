// organize.js - the Apps screen: search, categories, shelves, and each app's menu
import { db, doc, onSnapshot, getDocsFromCache, collection } from "./firebase.js";
import { addApp, replaceApp, updateApp, loadHtml } from "./store.js";
import { rebuildValue } from "./progress.js";
import { saveSettings } from "./settings.js";
import { addLog } from "./app.js";
import { $, el, button, openSheet, closeSheet, toast, monogram, colorOf } from "./ui.js";

const RECENT_SHOWN = 8;
const COLLAPSED = "hub_collapsed";

let uid = null;
let openViewer = () => {};
let apps = null; // null = not loaded yet
let settings = {};
let filter = null; // null = all, "" = no category
let replaceId = null;
const watchers = new Map(); // appId -> stop watching its progress
const percents = new Map();
const bars = new Map(); // appId -> progress bars on screen

function fail(message, err) {
  toast(err && err.message ? message + " " + err.message : message, { error: true });
  addLog(message, err, true);
}

// ---------- categories ----------

function savedCategories() {
  return Array.isArray(settings.categories) ? settings.categories : [];
}

function categories() {
  const names = new Set(savedCategories());
  (apps || []).forEach((item) => { if (item.category) names.add(item.category); });
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function keepCategory(name) {
  if (name && !savedCategories().includes(name)) {
    saveSettings({ categories: Array.from(new Set([...categories(), name])) });
  }
}

// Chips to pick one category, or a box to type a new one.
function categoryPicker(current) {
  let value = current || "";
  const row = el("div", { class: "chips wrap" });
  const fresh = el("input", { class: "input", placeholder: "Or type a new category", "aria-label": "New category" });
  const paint = () => {
    row.replaceChildren(...["", ...categories()].map((name) =>
      button("chip" + (value === name ? " on" : ""), name || "None", () => {
        value = name;
        fresh.value = "";
        paint();
      })));
  };
  paint();
  return { node: el("div", {}, row, fresh), value: () => fresh.value.trim() || value };
}

// Renames (or removes, when "to" is empty) a category in every app, trash too.
async function renameCategory(from, to) {
  if (!uid || from === to) return;
  const user = uid;
  try {
    const all = await getDocsFromCache(collection(db, "users", user, "apps"));
    all.docs
      .filter((item) => item.data().category === from)
      .forEach((item) => updateApp(user, item.id, { category: to }));
    const names = categories().map((name) => (name === from ? to : name)).filter(Boolean);
    saveSettings({ categories: Array.from(new Set(names)) });
    if (filter === from) filter = to || null;
    toast(to ? "Category renamed." : "Category removed.");
    closeSheet();
  } catch (err) {
    fail("Could not change the category.", err);
  }
}

export function openCategorySheet() {
  if (!uid) return;
  const rows = categories().map((name) => {
    const input = el("input", { class: "input", value: name, "aria-label": "Category name" });
    return el("form", {
      class: "cat-row",
      onsubmit: (event) => {
        event.preventDefault();
        if (input.value.trim()) renameCategory(name, input.value.trim());
      }
    }, input,
    el("button", { type: "submit", class: "btn btn-small", text: "Rename" }),
    button("btn btn-small btn-danger", "Remove", () => {
      if (window.confirm("Remove the category \"" + name + "\"? Its apps stay, with no category.")) {
        renameCategory(name, "");
      }
    }));
  });
  const fresh = el("input", { class: "input", placeholder: "New category", "aria-label": "New category" });
  openSheet("Categories",
    rows.length ? rows : el("p", { class: "muted", text: "No categories yet." }),
    el("form", {
      class: "cat-row",
      onsubmit: (event) => {
        event.preventDefault();
        const name = fresh.value.trim();
        if (!name) return;
        keepCategory(name);
        toast("Category added.");
        closeSheet();
      }
    }, fresh, el("button", { type: "submit", class: "btn btn-small btn-primary", text: "Add" })));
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

function tile(item) {
  const open = button("app-open", undefined, () => openViewer(item));
  const bar = el("span", { class: "app-progress hidden" },
    el("span", { class: "track" }, el("span")), el("span"));
  open.append(
    el("span", { class: "app-mark", "aria-hidden": "true", text: monogram(item.name) }),
    el("span", { class: "app-name", text: item.name }),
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
    entry("Change category", () => categorySheet(item)),
    entry("Update the file", () => { chooseReplacement(item.id); closeSheet(); }),
    entry("Download a copy", () => { download(item); closeSheet(); }),
    entry("Move to trash", () => { trash(item); closeSheet(); }, "danger"));
}

function renameSheet(item) {
  const input = el("input", { class: "input", value: item.name, "aria-label": "App name" });
  openSheet("Rename app", el("form", {
    class: "sheet-form",
    onsubmit: (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      updateApp(uid, item.id, { name });
      closeSheet();
    }
  }, input, el("button", { type: "submit", class: "btn btn-primary", text: "Save name" })));
  input.focus();
}

function categorySheet(item) {
  const picker = categoryPicker(item.category);
  openSheet("Change category", picker.node, button("btn btn-primary btn-wide", "Save category", () => {
    const name = picker.value();
    updateApp(uid, item.id, { category: name });
    keepCategory(name);
    closeSheet();
  }));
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

export function openAddSheet() {
  if (!uid) return;
  let chosen = [];
  const list = el("div", { class: "picked" });
  const picker = categoryPicker(filter || "");
  const add = el("button", { type: "submit", class: "btn btn-primary", text: "Add app", disabled: true });
  const files = el("input", {
    type: "file", class: "input", accept: ".html,.htm,text/html", multiple: true,
    "aria-label": "Choose HTML files"
  });

  files.addEventListener("change", async () => {
    const all = Array.from(files.files);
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
  });

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!chosen.length || !uid) return;
    const user = uid;
    const category = picker.value();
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
      keepCategory(category);
      addLog("Added apps: " + done, null, false);
      if (done === chosen.length) toast(done > 1 ? done + " apps added." : "App added.");
    }
    closeSheet();
  };

  openSheet("Add apps", el("form", { class: "sheet-form", onsubmit: onSubmit },
    el("p", { class: "muted", text: "Pick one or many .html files. Each gets its page title as its name." }),
    files, list, el("p", { class: "field-label", text: "Category" }), picker.node, add));
}

// ---------- the shelves ----------

function collapsed() {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED)) || []);
  } catch {
    return new Set();
  }
}

function toggleShelf(name) {
  const set = collapsed();
  if (set.has(name)) set.delete(name);
  else set.add(name);
  try {
    localStorage.setItem(COLLAPSED, JSON.stringify([...set]));
  } catch {
    // Not remembered, that is all.
  }
  render();
}

function shelf(title, items, collapsible) {
  const grid = el("div", { class: "grid" });
  const closed = collapsible && collapsed().has(title);
  if (!closed) items.forEach((item) => grid.append(tile(item)));
  if (!title) return grid;
  const head = collapsible
    ? button("shelf-head", undefined, () => toggleShelf(title), { "aria-expanded": String(!closed) })
    : el("h3", { class: "shelf-head" });
  head.append(el("span", { text: title }), el("span", { class: "count", text: items.length }));
  return el("section", { class: "shelf" }, head, closed ? null : grid);
}

function recentStrip() {
  const recent = settings.recent || {};
  const items = apps.filter((item) => recent[item.id])
    .sort((a, b) => recent[b.id] - recent[a.id])
    .slice(0, RECENT_SHOWN);
  if (apps.length < 5 || items.length === 0) return null;
  return el("section", { class: "shelf" },
    el("h3", { class: "shelf-head", text: "Continue" }),
    el("div", { class: "strip" }, ...items.map(tile)));
}

function sorted(list) {
  const recent = settings.recent || {};
  const copy = list.slice(); // already "my order": pinned first, then your order
  if (settings.sort === "az") copy.sort((a, b) => a.name.localeCompare(b.name));
  if (settings.sort === "recent") copy.sort((a, b) => (recent[b.id] || 0) - (recent[a.id] || 0));
  return copy;
}

function renderChips() {
  const box = $("chips");
  const names = categories();
  if (filter && !names.includes(filter)) filter = null;
  box.replaceChildren();
  box.classList.toggle("hidden", !apps || names.length === 0);
  if (!apps) return;
  const chip = (label, value, count) => {
    const node = button("chip" + (filter === value ? " on" : ""), label, () => {
      filter = value;
      render();
    }, { "aria-pressed": String(filter === value) });
    node.append(el("span", { class: "count", text: count }));
    return node;
  };
  box.append(chip("All", null, apps.length),
    ...names.map((name) => chip(name, name, apps.filter((a) => a.category === name).length)));
  const loose = apps.filter((a) => !a.category).length;
  if (loose && names.length) box.append(chip("No category", "", loose));
}

function render() {
  const list = $("hubList");
  list.replaceChildren();
  bars.clear();
  renderChips();
  list.classList.toggle("as-list", settings.view === "list");
  $("viewBtn").textContent = settings.view === "list" ? "Grid view" : "List view";
  $("sortSelect").value = settings.sort || "mine";
  $("viewRow").classList.toggle("hidden", !apps || apps.length < 2);
  if (!apps) {
    if (uid) list.append(el("p", { class: "empty-state", text: "Loading your apps..." }));
    return;
  }
  if (apps.length === 0) {
    list.append(el("div", { class: "empty-state" },
      el("p", { text: "No apps yet. Add your HTML study files. You can pick many at once." }),
      button("btn btn-primary", "Add apps", openAddSheet)));
    return;
  }

  const words = $("hubSearch").value.trim().toLowerCase();
  const shown = sorted(apps).filter((item) =>
    (!words || (item.name + " " + (item.category || "")).toLowerCase().includes(words)) &&
    (filter === null || (item.category || "") === filter));

  if (shown.length === 0) {
    list.append(el("p", { class: "empty-state", text: "No apps match. Try another word, or tap All." }));
  } else if (!words && filter === null && (settings.sort || "mine") === "mine") {
    const strip = recentStrip();
    if (strip) list.append(strip);
    const pinned = shown.filter((a) => a.pinned);
    const rest = shown.filter((a) => !a.pinned);
    if (pinned.length) list.append(shelf("Pinned", pinned, false));
    const groups = categories()
      .map((name) => [name, rest.filter((a) => a.category === name)])
      .filter(([, items]) => items.length);
    const loose = rest.filter((a) => !a.category);
    if (loose.length) groups.push([groups.length ? "No category" : "All apps", loose]);
    if (groups.length === 1 && !pinned.length && !strip) list.append(shelf(null, groups[0][1]));
    else groups.forEach(([name, items]) => list.append(shelf(name, items, true)));
  } else {
    list.append(shelf(null, shown));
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
  filter = null;
  $("hubSearch").value = "";
  render();
}

$("hubSearch").addEventListener("input", render);
$("sortSelect").addEventListener("change", () => {
  settings = { ...settings, sort: $("sortSelect").value };
  saveSettings({ sort: settings.sort });
  render();
});
$("viewBtn").addEventListener("click", () => {
  settings = { ...settings, view: settings.view === "list" ? "grid" : "list" };
  saveSettings({ view: settings.view });
  render();
});
$("hubReplaceFile").addEventListener("change", onReplaceChosen);
// END OF FILE: organize.js
