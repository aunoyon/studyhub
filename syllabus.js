// syllabus.js - the Study tracker. Everything is in one document, users/{uid}/meta/syllabus:
//   ticks:    { topicId: 1 Learning | 2 Revised | 3 Mastered }
//   last:     { topicId: "YYYY-MM-DD" }  the day you last studied it
//   subjects: { id: { n: name, o: order } }  your own subjects
//   topics:   { id: { s: subjectId, n: name, o: order, p: parent folder id, f: 1 if a folder } }
// Each change writes only its own fields, so one device cannot wipe another's work.
import { db, doc, setDoc, onSnapshot, deleteField } from "./firebase.js";
import { addLog } from "./app.js";
import { SUBJECTS } from "./syllabus-data.js";
import {
  $, el, button, openSheet, closeSheet, toast, colorOf, dayText, daysSince, ago
} from "./ui.js";
import { byName, crumbs, goDown, goUpTo, viewSwitch, folderCard } from "./explorer.js";
import { saveSettings } from "./settings.js";

const LEVELS = ["Not started", "Learning", "Revised", "Mastered"];
const REVIEW_AFTER = [0, 2, 7, 21]; // days until a topic at this level is due again
const DUE_SHOWN = 4;

let uid = null;
let stop = null;
let data = empty();
let view = "bcs"; // "bcs" or "mine"
let path = []; // the open folder: [] or [subjectId, folderId, ...]
let settings = {};
let showAllDue = false;
let justSet = null; // topic that gets the highlighter swipe

function empty() {
  return { ticks: {}, last: {}, subjects: {}, topics: {} };
}

function level(id) {
  return [1, 2, 3].includes(data.ticks[id]) ? data.ticks[id] : 0;
}

// ---------- subjects ----------

const byOrder = ([, a], [, b]) => (a.o || 0) - (b.o || 0);

// Everything of your own in a subject: topics and folders.
function ownItems(subjectId) {
  return Object.entries(data.topics)
    .filter(([, t]) => t && t.s === subjectId && typeof t.n === "string")
    .sort(byOrder)
    .map(([id, t]) => ({ id, name: t.n, own: true, folder: Boolean(t.f), parent: t.p || "", o: t.o || 0 }));
}

function subjectFrom(id, name, marks, fixed, own, o = 0) {
  const items = [...fixed, ...ownItems(id)];
  const folderIds = new Set(items.filter((t) => t.folder).map((t) => t.id));
  // Anything whose folder is gone shows at the top of the subject.
  items.forEach((t) => { if (!folderIds.has(t.parent)) t.parent = ""; });
  return { id, name, marks, own, o, items, topics: items.filter((t) => !t.folder) };
}

function bcsSubjects() {
  return SUBJECTS.map((s) => subjectFrom(s.id, s.name, s.marks,
    s.topics.map(([id, name], i) => ({ id, name, own: false, folder: false, parent: "", o: i })), false));
}

function mySubjects() {
  return Object.entries(data.subjects)
    .filter(([, s]) => s && typeof s.n === "string")
    .sort(byOrder)
    .map(([id, s]) => subjectFrom(id, s.n, undefined, [], true, s.o));
}

function findSubject(id) {
  return [...mySubjects(), ...bcsSubjects()].find((s) => s.id === id);
}

const childrenOf = (subject, folderId) => subject.items.filter((t) => t.parent === folderId);

// Every topic (not folder) below a folder.
function leaves(subject, folderId, seen = new Set()) {
  if (seen.has(folderId)) return [];
  seen.add(folderId);
  return childrenOf(subject, folderId).flatMap((t) => (t.folder ? leaves(subject, t.id, seen) : [t]));
}

// How many topics are at each level: [not started, learning, revised, mastered]
function count(topics) {
  const n = [0, 0, 0, 0];
  topics.forEach((t) => { n[level(t.id)] += 1; });
  return n;
}

// Learning counts one third, Revised two thirds, Mastered in full.
function score(topics) {
  if (!topics.length) return 0;
  return topics.reduce((sum, t) => sum + level(t.id) / 3, 0) / topics.length;
}

function meter(n) {
  const total = n[0] + n[1] + n[2] + n[3] || 1;
  const label = n[3] + " mastered, " + n[2] + " revised, " + n[1] + " learning, " + n[0] + " not started";
  return el("span", { class: "meter", role: "img", "aria-label": label },
    ...[3, 2, 1].map((l) => {
      const part = el("span", { class: "l" + l });
      part.style.width = (n[l] / total) * 100 + "%";
      return part;
    }));
}

// ---------- saving ----------

function showSync(text, type) {
  const pill = $("sylSync");
  pill.textContent = text;
  pill.className = "sync-pill" + (type ? " " + type : "") + (text ? "" : " hidden");
}

// Never wait for this: offline it finishes only when internet returns.
function write(patch) {
  if (!uid) return;
  setDoc(doc(db, "users", uid, "meta", "syllabus"), patch, { merge: true })
    .catch((err) => {
      addLog("Could not save your study tracker", err, true);
      showSync("Sync error", "error");
    });
}

function setLevel(id, value) {
  if (!uid) return;
  data = { ...data, ticks: { ...data.ticks }, last: { ...data.last } };
  if (value) {
    data.ticks[id] = value;
    data.last[id] = dayText();
    justSet = id;
    setTimeout(() => { justSet = null; }, 500);
  } else {
    delete data.ticks[id];
    delete data.last[id];
  }
  render();
  write({
    ticks: { [id]: value || deleteField() },
    last: { [id]: value ? dayText() : deleteField() }
  });
}

function studied(id) {
  if (!uid) return;
  data = { ...data, last: { ...data.last, [id]: dayText() } };
  render();
  write({ last: { [id]: dayText() } });
  toast("Marked as studied today.");
}

const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

function newId(letter, n = 0) {
  return letter + Date.now().toString(36) + n.toString(36) + Math.random().toString(36).slice(2, 5);
}

function newTopics(subjectId, names) {
  const start = Date.now();
  const out = {};
  names.forEach((name, i) => { out[newId("t", i)] = { s: subjectId, n: name.slice(0, 200), o: start + i }; });
  return out;
}

function removeTopics(ids) {
  if (!ids.length) return;
  const patch = { topics: {}, ticks: {}, last: {} };
  data = structuredClone(data);
  for (const id of ids) {
    delete data.topics[id];
    delete data.ticks[id];
    delete data.last[id];
    patch.topics[id] = deleteField();
    patch.ticks[id] = deleteField();
    patch.last[id] = deleteField();
  }
  write(patch);
}

// ---------- sheets: add and edit ----------

function form(onSubmit, ...content) {
  return el("form", {
    class: "sheet-form",
    onsubmit: (event) => {
      event.preventDefault();
      onSubmit();
    }
  }, ...content);
}

const submit = (text) => el("button", { type: "submit", class: "btn btn-primary", text });

const openPath = (keys) => goDown(path, keys, (next) => { path = next; render(); });
const parentKey = () => (path.length > 1 ? path[path.length - 1] : "");

function addSubject(name, names) {
  if (!name || !uid) return;
  const id = newId("s");
  const subjects = { [id]: { n: name.slice(0, 100), o: Date.now() } };
  const topics = newTopics(id, names);
  data = { ...data, subjects: { ...data.subjects, ...subjects }, topics: { ...data.topics, ...topics } };
  setView("mine");
  write(names.length ? { subjects, topics } : { subjects });
  addLog("Added a subject", null, false);
  closeSheet(render);
}

export function openAddSubject() {
  if (!uid) return;
  const name = el("input", { class: "input", placeholder: "Subject, e.g. Thermodynamics", "aria-label": "Subject name" });
  const topics = el("textarea", { class: "input", rows: 7, placeholder: "Topics, one per line (you can add more later)", "aria-label": "Topics, one per line" });
  openSheet("New subject",
    form(() => addSubject(name.value.trim(), lines(topics.value)), name, topics, submit("Add subject")));
  name.focus();
}

function saveItems(items) {
  const topics = { ...data.topics };
  for (const [id, value] of Object.entries(items)) topics[id] = { ...topics[id], ...value };
  data = { ...data, topics };
  write({ topics: items });
}

function nameSheet(title, value, label, save) {
  const input = el("input", { class: "input", value, "aria-label": "Name", placeholder: "Name" });
  openSheet(title, form(() => {
    const n = input.value.trim().slice(0, 100);
    if (!n || !uid) return;
    save(n);
    closeSheet(render);
  }, input, submit(label)));
  input.focus();
}

function newFolder() {
  if (!uid) return;
  if (!path.length) {
    openAddSubject();
    return;
  }
  const subjectId = path[0];
  const parent = parentKey();
  nameSheet("New folder", "", "Create folder", (n) => {
    const id = newId("f");
    saveItems({ [id]: { s: subjectId, n, o: Date.now(), f: 1, ...(parent ? { p: parent } : {}) } });
  });
}

function addTopicsSheet() {
  if (!uid || !path.length) return;
  const subjectId = path[0];
  const parent = parentKey();
  const box = el("textarea", { class: "input", rows: 8, placeholder: "One topic per line", "aria-label": "Topics, one per line" });
  openSheet("Add topics", form(() => {
    const names = lines(box.value);
    if (!names.length || !uid) return;
    const topics = newTopics(subjectId, names);
    if (parent) Object.values(topics).forEach((t) => { t.p = parent; });
    saveItems(topics);
    closeSheet(render);
  }, box, submit("Add topics")));
  box.focus();
}

function moveSheet(subject, item) {
  const rows = [];
  const walk = (folderId, depth) => {
    for (const t of childrenOf(subject, folderId)) {
      if (!t.folder || t.id === item.id) continue;
      rows.push([t.id, t.name, depth]);
      if (depth < 20) walk(t.id, depth + 1);
    }
  };
  walk("", 1);
  openSheet("Move " + item.name, [["", subject.name, 0], ...rows].map(([id, name, depth]) => {
    const node = button("menu-item pick", name + (id === item.parent ? " (here now)" : ""), () => {
      saveItems({ [item.id]: { p: id } });
      closeSheet(render);
    });
    node.style.paddingLeft = depth * 1.1 + 0.2 + "rem";
    return node;
  }));
}

function itemMenu(subject, item) {
  const word = item.folder ? "folder" : "topic";
  openSheet(item.name,
    item.folder ? button("menu-item", "Open", () => closeSheet(() => openPath([...path, item.id]))) : null,
    button("menu-item", "Rename", () => nameSheet("Rename " + word, item.name, "Save name",
      (n) => saveItems({ [item.id]: { n } }))),
    button("menu-item", "Move to folder", () => moveSheet(subject, item)),
    button("menu-item danger", "Delete " + word, () => {
      const inside = item.folder ? " and everything inside it" : "";
      if (!window.confirm("Delete \"" + item.name + "\"" + inside + "?")) return;
      const below = (id) => childrenOf(subject, id).flatMap((t) => [t.id, ...(t.folder ? below(t.id) : [])]);
      removeTopics([item.id, ...(item.folder ? below(item.id) : [])]);
      closeSheet(render);
    }));
}

function subjectMenu(subject) {
  openSheet(subject.name,
    button("menu-item", "Open", () => closeSheet(() => openPath([subject.id]))),
    button("menu-item", "Rename", () => nameSheet("Rename subject", subject.name, "Save name", (n) => {
      data = { ...data, subjects: { ...data.subjects, [subject.id]: { ...data.subjects[subject.id], n } } };
      write({ subjects: { [subject.id]: { n } } });
    })),
    button("menu-item danger", "Delete subject", () => {
      if (!window.confirm("Delete \"" + subject.name + "\" and everything inside it?")) return;
      removeTopics(subject.items.map((t) => t.id));
      data = structuredClone(data);
      delete data.subjects[subject.id];
      write({ subjects: { [subject.id]: deleteField() } });
      closeSheet(render);
    }));
}

// ---------- folders and topics on screen ----------

const lastOf = (topics) => topics.map((t) => data.last[t.id]).filter(Boolean).sort().pop() || "";

function sortItems(list, lastDay) {
  const sort = settings.trackSort || "mine";
  const copy = list.slice();
  if (sort === "az") copy.sort((a, b) => byName(a.name, b.name));
  if (sort === "date") copy.sort((a, b) => b.o - a.o);
  if (sort === "recent") copy.sort((a, b) => lastDay(b).localeCompare(lastDay(a)));
  return copy;
}

function folderNode({ name, topics, marks, color, onOpen, onMenu }) {
  const n = count(topics);
  const last = lastOf(topics);
  return folderCard({
    name,
    meta: n[3] + " of " + topics.length + " mastered",
    detail: [marks ? marks + " marks" : "", last ? "studied " + ago(last) : ""].filter(Boolean).join(", "),
    color, onOpen, onMenu,
    extra: meter(n)
  });
}

function topicNode(subject, topic, asList) {
  const l = level(topic.id);
  const day = data.last[topic.id];
  const name = el("span", { class: "topic-name l" + l + (justSet === topic.id ? " swipe" : ""), text: topic.name });
  let levels;
  if (asList) {
    levels = el("div", { class: "levels", role: "group", "aria-label": "Level for " + topic.name },
      ...[1, 2, 3].map((v) => button("level l" + v + (l === v ? " on" : ""), LEVELS[v],
        () => setLevel(topic.id, l === v ? 0 : v), { "aria-pressed": String(l === v) })));
  } else {
    levels = el("select", { class: "input level-pick", "aria-label": "Level for " + topic.name,
      onchange: (event) => setLevel(topic.id, Number(event.target.value)) },
    ...LEVELS.map((text, v) => el("option", { value: v, text })));
    levels.value = String(l);
  }
  let when = "Not started";
  if (l) when = day ? "Studied " + ago(day) : "No study date yet";
  return el("div", { class: "topic" },
    el("p", { class: "topic-head" }, name), levels,
    el("div", { class: "topic-info" },
      el("span", { class: "topic-day", text: when }),
      l && day !== dayText() ? button("link-btn", "I studied it today", () => studied(topic.id)) : null),
    topic.own ? button("app-more", "\u22ee", () => itemMenu(subject, topic), { "aria-label": "Options for " + topic.name }) : null);
}

// ---------- the overview ----------

function renderDue() {
  const due = [];
  for (const subject of [...mySubjects(), ...bcsSubjects()]) {
    for (const topic of subject.topics) {
      const l = level(topic.id);
      if (!l) continue;
      const day = data.last[topic.id];
      const waited = day ? daysSince(day) : REVIEW_AFTER[l];
      if (waited >= REVIEW_AFTER[l]) due.push({ subject, topic, day, late: waited / REVIEW_AFTER[l] });
    }
  }
  due.sort((a, b) => b.late - a.late);

  const box = $("dueBox");
  box.replaceChildren();
  box.classList.toggle("hidden", due.length === 0);
  if (!due.length) return;
  box.append(el("h3", { text: "Revise today (" + due.length + ")" }));
  for (const { subject, topic, day } of showAllDue ? due : due.slice(0, DUE_SHOWN)) {
    const open = button("due-name", undefined, () => {
      const keys = [];
      let at = subject.items.find((t) => t.id === topic.id);
      while (at && at.parent && keys.length < 30) {
        keys.unshift(at.parent);
        at = subject.items.find((t) => t.id === at.parent);
      }
      setView(subject.own ? "mine" : "bcs");
      openPath([subject.id, ...keys]);
    });
    open.append(
      el("span", { text: topic.name }),
      el("small", { text: subject.name + (day ? ", studied " + ago(day) : "") }));
    box.append(el("div", { class: "due-row" }, open,
      button("btn btn-small", "Done", () => studied(topic.id), { "aria-label": "Studied " + topic.name + " today" })));
  }
  if (due.length > DUE_SHOWN) {
    box.append(button("link-btn", showAllDue ? "Show fewer" : "Show all " + due.length, () => {
      showAllDue = !showAllDue;
      renderDue();
    }));
  }
}

function render() {
  let subject = path.length ? findSubject(path[0]) : null;
  const folder = subject && path.length > 1 ? subject.items.find((t) => t.id === path[path.length - 1]) : null;
  // Deleted on another device: go back up.
  if (path.length && (!subject || (path.length > 1 && !folder))) goUpTo(subject ? 1 : 0);

  $("segBcs").classList.toggle("on", view === "bcs");
  $("segMine").classList.toggle("on", view === "mine");
  $("segBcs").setAttribute("aria-pressed", String(view === "bcs"));
  $("segMine").setAttribute("aria-pressed", String(view === "mine"));
  $("segRow").classList.toggle("hidden", Boolean(subject));

  const look = settings.trackView === "grid" ? "grid" : "list";
  viewSwitch($("trackView"), look, (value) => {
    settings = { ...settings, trackView: value };
    saveSettings({ trackView: value });
    render();
  });
  $("trackSort").value = settings.trackSort || "mine";
  const names = path.map((id, i) => (i === 0 ? subject && subject.name
    : subject && (subject.items.find((t) => t.id === id) || {}).name) || "");
  crumbs($("trackCrumbs"), view === "bcs" ? "BCS syllabus" : "My subjects", names, goUpTo);

  const subjects = view === "mine" ? mySubjects() : bcsSubjects();
  $("trackFolderBtn").classList.toggle("hidden", !subject && view === "bcs");
  $("trackFolderBtn").textContent = subject ? "New folder" : "New subject";

  // The summary at the top counts whatever is on screen.
  const topics = subject ? leaves(subject, folder ? folder.id : "") : subjects.flatMap((s) => s.topics);
  const n = count(topics);
  $("sylTop").classList.toggle("hidden", topics.length === 0);
  if (topics.length) {
    const percent = !subject && view === "bcs"
      ? subjects.reduce((sum, s) => sum + score(s.topics) * s.marks, 0) /
        subjects.reduce((sum, s) => sum + s.marks, 0)
      : score(topics);
    const today = topics.filter((t) => data.last[t.id] === dayText()).length;
    $("sylSummary").replaceChildren(
      el("span", { class: "mark", text: (topics.length - n[0]) + " of " + topics.length }),
      " topics started");
    $("sylDetail").textContent = Math.round(percent * 100) + "% ready" +
      (!subject && view === "bcs" ? " by marks" : "") + (today ? ", " + today + " studied today" : "");
    $("sylBar").replaceChildren(meter(n));
  }
  if (subject) $("dueBox").classList.add("hidden");
  else renderDue();

  const list = $("sylList");
  list.replaceChildren();
  list.classList.toggle("as-list", look === "list");
  let nodes;
  if (subject) {
    const kids = sortItems(childrenOf(subject, folder ? folder.id : ""),
      (t) => (t.folder ? lastOf(leaves(subject, t.id)) : data.last[t.id] || ""));
    nodes = [
      ...kids.filter((t) => t.folder).map((t) => folderNode({
        name: t.name,
        topics: leaves(subject, t.id),
        color: colorOf(t.id),
        onOpen: () => openPath([...path, t.id]),
        onMenu: () => itemMenu(subject, t)
      })),
      ...kids.filter((t) => !t.folder).map((t) => topicNode(subject, t, look === "list"))
    ];
  } else {
    nodes = sortItems(subjects, (s) => lastOf(s.topics)).map((s) => folderNode({
      name: s.name,
      topics: s.topics,
      marks: s.marks,
      color: colorOf(s.id),
      onOpen: () => openPath([s.id]),
      onMenu: s.own ? () => subjectMenu(s) : null
    }));
  }
  if (nodes.length) {
    list.append(el("div", { class: "grid" }, ...nodes));
  } else {
    list.append(el("div", { class: "empty-state" },
      el("p", { text: subject ? "Nothing here yet. Add topics, one per line, or make a folder."
        : "Add your own subjects, like Mechanical or Arabic, and list their topics." }),
      button("btn btn-primary", subject ? "Add topics" : "Add subject", subject ? addTopicsSheet : openAddSubject)));
  }
  paintFab(Boolean(subject), nodes.length > 0);
}

// The floating button: "+ Add topics" inside a folder, "+ New subject" on your own list.
function paintFab(inside, hasItems) {
  document.body.classList.toggle("no-add-subject", !hasItems || (!inside && view === "bcs"));
  if (document.body.dataset.tab === "tracker") $("fab").textContent = inside ? "+ Add topics" : "+ New subject";
}

export function addHere() {
  if (path.length) addTopicsSheet();
  else openAddSubject();
}

export function setTrackerSettings(value) {
  settings = value || {};
  render();
}

function setView(next) {
  view = next;
  try {
    localStorage.setItem("hub_track", next);
  } catch {
    // Not remembered, that is all.
  }
}

// ---------- called by hub.js ----------

export function showTracker() {
  render();
}

export function startSyllabus(userId) {
  if (stop) stop();
  stop = null;
  uid = userId;
  data = empty();
  path = [];
  showAllDue = false;
  try {
    view = localStorage.getItem("hub_track") === "mine" ? "mine" : "bcs";
  } catch {
    view = "bcs";
  }
  showSync("", "");
  $("sylStatus").textContent = "";
  render();
  if (!uid) return;
  stop = onSnapshot(
    doc(db, "users", uid, "meta", "syllabus"),
    { includeMetadataChanges: true },
    (snapshot) => {
      const saved = snapshot.data() || {};
      data = {
        ticks: saved.ticks || {},
        last: saved.last || {},
        subjects: saved.subjects || {},
        topics: saved.topics || {}
      };
      render();
      const meta = snapshot.metadata;
      if (meta.hasPendingWrites) showSync("Waiting to sync", "pending");
      else if (meta.fromCache) showSync("On this device", "offline");
      else showSync("Synced", "synced");
      $("sylStatus").textContent = meta.fromCache && !snapshot.exists()
        ? "Your saved marks will appear when internet returns."
        : "";
    },
    (err) => {
      showSync("Sync error", "error");
      addLog("Could not load your study tracker", err, true);
    }
  );
}

$("segBcs").addEventListener("click", () => { setView("bcs"); render(); });
$("segMine").addEventListener("click", () => { setView("mine"); render(); });
$("trackSort").addEventListener("change", () => {
  settings = { ...settings, trackSort: $("trackSort").value };
  saveSettings({ trackSort: settings.trackSort });
  render();
});
$("trackFolderBtn").addEventListener("click", newFolder);
// END OF FILE: syllabus.js
