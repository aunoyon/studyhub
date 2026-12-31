// syllabus.js - the Study tracker. Everything is in one document, users/{uid}/meta/syllabus:
//   ticks:    { topicId: 1 Reading | 2 Revised | 3 Mastered }  (finer stages are in topicinfo)
//   last:     { topicId: "YYYY-MM-DD" }  the day you last studied it
//   subjects: { id: { n: name, o: order } }  your own subjects
//   topics:   { id: { s: subjectId, n: name, o: order, p: parent folder id, f: 1 if a folder } }
// A built-in BCS id holds only your changes to it (n, p, marks, del).
// Each change writes only its own fields, so one device cannot wipe another's work.
import { db, doc, setDoc, onSnapshot, deleteField } from "./firebase.js";
import { addLog } from "./app.js";
import {
  $, el, button, openSheet, closeSheet, toast, colorOf, dayText, daysSince, ago
} from "./ui.js";
import {
  getInfo, stageNum, setStage, markStudied, getExams, saveSubject,
  allSubjects, builtinTopics, isBuiltinTopic, removeSubject
} from "./study-data.js";
import { stageName, stageNames, dueTopics, starBadge } from "./study.js";
import { openTopic, openFinder, openExams } from "./topic.js";
import { openRevise } from "./revise.js";
import { byName, crumbs, goDown, goUpTo, viewSwitch, folderCard } from "./explorer.js";
import { saveSettings } from "./settings.js";

let uid = null;
let stop = null;
let data = empty();
let view = "bcs"; // the exam on screen: "bcs", "mine" or one of your own
let path = []; // the open folder: [] or [subjectId, folderId, ...]
let settings = {};
let justSet = null; // topic that gets the highlighter swipe

function empty() {
  return { ticks: {}, last: {}, subjects: {}, topics: {} };
}

const level = (id) => stageNum(getInfo(id).done); // 0 to 4

// The exam on screen may have been deleted; then show the first one.
const examNow = () => {
  const exams = getExams();
  return exams.some((e) => e.id === view) ? view : exams[0].id;
};

// ---------- subjects ----------

const byOrder = ([, a], [, b]) => (a.o || 0) - (b.o || 0);

// Everything of your own in a subject: topics and folders.
function ownItems(subjectId) {
  return Object.entries(data.topics)
    .filter(([, t]) => t && t.s === subjectId && typeof t.n === "string")
    .sort(byOrder)
    .map(([id, t]) => ({ id, name: t.n, folder: Boolean(t.f), parent: t.p || "", o: t.o || 0 }));
}

function subjectFrom(subject) {
  const fixed = builtinTopics(subject.id, data);
  const items = [...fixed, ...ownItems(subject.id)];
  const folderIds = new Set(items.filter((t) => t.folder).map((t) => t.id));
  // Anything whose folder is gone shows at the top of the subject.
  items.forEach((t) => { if (!folderIds.has(t.parent)) t.parent = ""; });
  return { ...subject, items, topics: items.filter((t) => !t.folder) };
}

const subjectList = () => allSubjects(data).map(subjectFrom);
const findSubject = (id) => subjectList().find((s) => s.id === id);

const childrenOf = (subject, folderId) => subject.items.filter((t) => t.parent === folderId);

// Every topic (not folder) below a folder.
function leaves(subject, folderId, seen = new Set()) {
  if (seen.has(folderId)) return [];
  seen.add(folderId);
  return childrenOf(subject, folderId).flatMap((t) => (t.folder ? leaves(subject, t.id, seen) : [t]));
}

// How many topics are at each stage: [not started, reading, understood, revised, mastered]
function count(topics) {
  const n = [0, 0, 0, 0, 0];
  topics.forEach((t) => { n[level(t.id)] += 1; });
  return n;
}

// Each stage counts one quarter more; Mastered in full. Topics count by their marks.
function score(topics) {
  let sum = 0;
  let all = 0;
  for (const t of topics) {
    const w = Number(getInfo(t.id).marks) || (t.share ?? 1);
    sum += (w * level(t.id)) / 4;
    all += w;
  }
  return all ? sum / all : 0;
}

function meter(n) {
  const total = n.reduce((a, b) => a + b, 0) || 1;
  const label = [4, 3, 2, 1, 0].map((l) => n[l] + " " + stageName(l).toLowerCase()).join(", ");
  return el("span", { class: "meter", role: "img", "aria-label": label },
    ...[4, 3, 2, 1].map((l) => {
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
  if (value) {
    justSet = id;
    setTimeout(() => { justSet = null; }, 500);
  }
  setStage(id, value);
}

function studied(id) {
  if (!uid) return;
  markStudied(id, 3);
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

// A built-in topic is only hidden (its marks stay); your own are removed for good.
function removeTopics(ids) {
  if (!ids.length) return;
  const patch = { topics: {}, ticks: {}, last: {} };
  data = structuredClone(data);
  for (const id of ids) {
    if (isBuiltinTopic(id)) {
      data.topics[id] = { ...data.topics[id], del: 1 };
      patch.topics[id] = { del: 1 };
      continue;
    }
    delete data.topics[id];
    delete data.ticks[id];
    delete data.last[id];
    patch.topics[id] = deleteField();
    patch.ticks[id] = deleteField();
    patch.last[id] = deleteField();
  }
  // An empty map in a merge write would wipe the saved one.
  for (const key of Object.keys(patch)) if (!Object.keys(patch[key]).length) delete patch[key];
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
  const exam = examNow();
  const subjects = { [id]: { n: name.slice(0, 100), o: Date.now(), ...(exam === "mine" ? {} : { e: exam }) } };
  const topics = newTopics(id, names);
  data = { ...data, subjects: { ...data.subjects, ...subjects }, topics: { ...data.topics, ...topics } };
  setView(exam);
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

function changeSubject(id, patch) {
  data = { ...data, subjects: { ...data.subjects, [id]: { ...data.subjects[id], ...patch } } };
  write({ subjects: { [id]: patch } });
}

function marksSheet(subject) {
  const input = el("input", { class: "input", type: "number", min: "0", value: subject.marks || "", placeholder: "Marks", "aria-label": "Marks" });
  openSheet("Marks of " + subject.name, form(() => {
    if (!uid) return;
    changeSubject(subject.id, { marks: Math.max(0, Number(input.value) || 0) });
    closeSheet(render);
  }, input, submit("Save marks")));
  input.focus();
}

function subjectMenu(subject) {
  const others = getExams().filter((e) => e.id !== subject.exam);
  openSheet(subject.name,
    button("menu-item", "Open", () => closeSheet(() => openPath([subject.id]))),
    button("menu-item", "Rename", () => nameSheet("Rename subject", subject.name, "Save name",
      (n) => changeSubject(subject.id, { n }))),
    button("menu-item", "Change marks", () => marksSheet(subject)),
    others.length ? button("menu-item", "Move to another exam", () => openSheet("Move " + subject.name,
      others.map((e) => button("menu-item", e.name, () => {
        saveSubject(subject.id, { exam: e.id });
        closeSheet(render);
      })))) : null,
    button("menu-item danger", "Delete subject", () => {
      if (!window.confirm("Delete \"" + subject.name + "\" and everything inside it?")) return;
      removeSubject(subject.id);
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

function folderNode({ name, topics, marks, color, onOpen, onMenu, look, showStars }) {
  const best = Math.max(-1, ...topics.map((t) => t.stars ?? -1));
  const n = count(topics);
  const last = lastOf(topics);
  const card = folderCard({
    name,
    meta: n[4] + " of " + topics.length + " mastered",
    detail: [marks ? marks + " marks" : "", showStars && best >= 0 ? "up to " + best + "\u2605" : "", last ? "studied " + ago(last) : ""].filter(Boolean).join(", "),
    color, onOpen, onMenu,
    extra: meter(n)
  });
  // Your own colour and icon for a subject.
  const own = (look && data.subjects[look]) || {};
  if (own.color) card.style.setProperty("--spine", own.color);
  if (own.icon) card.querySelector(".folder-icon").textContent = own.icon;
  return card;
}

function topicNode(subject, topic, asList) {
  const info = getInfo(topic.id);
  const l = level(topic.id);
  const day = data.last[topic.id];
  const name = button("topic-open", undefined, () => openTopic(topic.id));
  name.append(el("span", { class: "topic-name l" + l + (justSet === topic.id ? " swipe" : ""), text: topic.name }));
  const marks = [info.weak ? "weak" : "", info.doubt ? "doubt" : "", info.skip ? "skipped" : ""].filter(Boolean);
  let levels;
  if (asList) {
    levels = el("div", { class: "levels", role: "group", "aria-label": "Stage of " + topic.name },
      ...[1, 2, 3, 4].map((v) => button("level l" + v + (l === v ? " on" : ""), stageName(v),
        () => setLevel(topic.id, l === v ? 0 : v), { "aria-pressed": String(l === v) })));
  } else {
    levels = el("select", { class: "input level-pick", "aria-label": "Stage of " + topic.name,
      onchange: (event) => {
        event.target.blur();
        setLevel(topic.id, Number(event.target.value));
      } },
    ...stageNames().map((text, v) => el("option", { value: v, text })));
    levels.value = String(l);
  }
  let when = "Not started";
  if (l) when = day ? "Studied " + ago(day) : "No study date yet";
  const card = el("div", { class: "topic" },
    el("p", { class: "topic-head" }, name, starBadge(topic),
      marks.length ? el("span", { class: "flags", text: marks.join(", ") }) : null), levels,
    el("div", { class: "topic-info" },
      el("span", { class: "topic-day", text: when }),
      l && day !== dayText() ? button("link-btn", "I studied it today", () => studied(topic.id)) : null),
    button("app-more", "\u22ee", () => itemMenu(subject, topic), { "aria-label": "Options for " + topic.name }));
  if (info.hl) card.style.borderLeft = "5px solid " + info.hl;
  return card;
}

// ---------- the overview ----------

function renderDue() {
  const due = dueTopics().length;
  const box = $("dueBox");
  box.classList.toggle("hidden", !due);
  box.replaceChildren(...(due ? [el("div", { class: "item" },
    el("span", { class: "row-name", text: due + (due === 1 ? " topic is" : " topics are") + " due for revision" }),
    button("btn btn-small btn-primary", "Revise", openRevise))] : []));
}

function render() {
  let subject = path.length ? findSubject(path[0]) : null;
  const folder = subject && path.length > 1 ? subject.items.find((t) => t.id === path[path.length - 1]) : null;
  // Deleted on another device: go back up.
  if (path.length && (!subject || (path.length > 1 && !folder))) goUpTo(subject ? 1 : 0);

  const exam = examNow();
  const examName = (e) => (e.id === "bcs" && e.name === "BCS" ? "BCS syllabus" : e.name);
  $("segRow").replaceChildren(...getExams().map((e) => button(e.id === exam ? "on" : "", examName(e),
    () => { setView(e.id); render(); }, { "aria-pressed": String(e.id === exam) })));
  $("segRow").classList.toggle("hidden", Boolean(subject));
  $("sylLegend").replaceChildren(...[1, 2, 3, 4].map((v) => el("span", {}, el("i", { class: "l" + v }), stageName(v))));

  const look = settings.trackView === "grid" ? "grid" : "list";
  viewSwitch($("trackView"), look, (value) => {
    settings = { ...settings, trackView: value };
    saveSettings({ trackView: value });
    render();
  });
  $("trackSort").value = settings.trackSort || "mine";
  const names = path.map((id, i) => (i === 0 ? subject && subject.name
    : subject && (subject.items.find((t) => t.id === id) || {}).name) || "");
  crumbs($("trackCrumbs"), examName(getExams().find((e) => e.id === exam)), names, goUpTo);

  const subjects = subjectList().filter((s) => s.exam === exam);
  $("trackFolderBtn").textContent = subject ? "New folder" : "New subject";

  // The summary at the top counts whatever is on screen.
  const topics = subject ? leaves(subject, folder ? folder.id : "") : subjects.flatMap((s) => s.topics);
  const n = count(topics);
  $("sylTop").classList.toggle("hidden", topics.length === 0);
  if (topics.length) {
    const filled = subjects.filter((s) => s.topics.length);
    const byMarks = !subject && filled.some((s) => s.marks);
    const percent = byMarks
      ? filled.reduce((sum, s) => sum + score(s.topics) * (s.marks || 1), 0) /
        filled.reduce((sum, s) => sum + (s.marks || 1), 0)
      : score(topics);
    const today = topics.filter((t) => data.last[t.id] === dayText()).length;
    $("sylSummary").replaceChildren(
      el("span", { class: "mark", text: (topics.length - n[0]) + " of " + topics.length }),
      " topics started");
    $("sylDetail").textContent = Math.round(percent * 100) + "% ready" +
      (byMarks ? " by marks" : "") + (today ? ", " + today + " studied today" : "");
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
        showStars: true,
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
      look: s.id,
      onOpen: () => openPath([s.id]),
      onMenu: () => subjectMenu(s)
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
  document.body.classList.toggle("no-add-subject", !hasItems);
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
  try {
    view = localStorage.getItem("hub_track") || "bcs";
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

$("findBtn").addEventListener("click", () => openFinder());
$("doubtBtn").addEventListener("click", () => openFinder("doubt"));
$("reviseBtn").addEventListener("click", openRevise);
$("examListBtn").addEventListener("click", openExams);
$("trackSort").addEventListener("change", () => {
  settings = { ...settings, trackSort: $("trackSort").value };
  saveSettings({ trackSort: settings.trackSort });
  render();
});
$("trackFolderBtn").addEventListener("click", newFolder);
// END OF FILE: syllabus.js
