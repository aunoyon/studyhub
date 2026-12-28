// syllabus.js - the Study tracker. Everything is in one document, users/{uid}/meta/syllabus:
//   ticks:    { topicId: 1 Learning | 2 Revised | 3 Mastered }
//   last:     { topicId: "YYYY-MM-DD" }  the day you last studied it
//   subjects: { id: { n: name, o: order } }  your own subjects
//   topics:   { id: { s: subjectId, n: name, o: order } }  your own topics
// Each change writes only its own fields, so one device cannot wipe another's work.
import { db, doc, setDoc, onSnapshot, deleteField } from "./firebase.js";
import { addLog } from "./app.js";
import { SUBJECTS } from "./syllabus-data.js";
import {
  $, el, button, openSheet, closeSheet, isSheetOpen, openLayer, closeLayer,
  toast, colorOf, dayText, daysSince, ago
} from "./ui.js";

const LEVELS = ["Not started", "Learning", "Revised", "Mastered"];
const REVIEW_AFTER = [0, 2, 7, 21]; // days until a topic at this level is due again
const DUE_SHOWN = 4;

let uid = null;
let stop = null;
let data = empty();
let view = "bcs"; // "bcs" or "mine"
let openId = null; // the subject page on screen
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

function ownTopics(subjectId) {
  return Object.entries(data.topics)
    .filter(([, t]) => t && t.s === subjectId && typeof t.n === "string")
    .sort(byOrder)
    .map(([id, t]) => ({ id, name: t.n, own: true }));
}

function bcsSubjects() {
  return SUBJECTS.map((s) => ({
    id: s.id,
    name: s.name,
    marks: s.marks,
    own: false,
    topics: [...s.topics.map(([id, name]) => ({ id, name, own: false })), ...ownTopics(s.id)]
  }));
}

function mySubjects() {
  return Object.entries(data.subjects)
    .filter(([, s]) => s && typeof s.n === "string")
    .sort(byOrder)
    .map(([id, s]) => ({ id, name: s.n, own: true, topics: ownTopics(id) }));
}

function findSubject(id) {
  return [...mySubjects(), ...bcsSubjects()].find((s) => s.id === id);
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

function addSubject(name, names) {
  if (!name || !uid) return;
  const id = newId("s");
  const subjects = { [id]: { n: name.slice(0, 100), o: Date.now() } };
  const topics = newTopics(id, names);
  data = { ...data, subjects: { ...data.subjects, ...subjects }, topics: { ...data.topics, ...topics } };
  setView("mine");
  write(names.length ? { subjects, topics } : { subjects });
  addLog("Added a subject", null, false);
  closeSheet(() => {
    render();
    openSubject(id);
  });
}

export function openAddSubject() {
  if (!uid) return;
  const name = el("input", { class: "input", placeholder: "Subject, e.g. Thermodynamics", "aria-label": "Subject name" });
  const topics = el("textarea", { class: "input", rows: 7, placeholder: "Topics, one per line (you can add more later)", "aria-label": "Topics, one per line" });
  openSheet("Add subject",
    form(() => addSubject(name.value.trim(), lines(topics.value)), name, topics, submit("Add subject")));
  name.focus();
}

function addTopicsSheet(subjectId) {
  const box = el("textarea", { class: "input", rows: 8, placeholder: "One topic per line", "aria-label": "Topics, one per line" });
  openSheet("Add topics", form(() => {
    const names = lines(box.value);
    if (!names.length || !uid) return;
    const topics = newTopics(subjectId, names);
    data = { ...data, topics: { ...data.topics, ...topics } };
    write({ topics });
    closeSheet(render);
  }, box, submit("Add topics")));
  box.focus();
}

function editTopicSheet(topic) {
  const input = el("input", { class: "input", value: topic.name, "aria-label": "Topic name" });
  openSheet("Edit topic",
    form(() => {
      const n = input.value.trim();
      if (!n || !uid) return;
      data = { ...data, topics: { ...data.topics, [topic.id]: { ...data.topics[topic.id], n } } };
      write({ topics: { [topic.id]: { n } } });
      closeSheet(render);
    }, input, submit("Save topic")),
    button("menu-item danger", "Delete this topic", () => {
      if (!window.confirm("Delete \"" + topic.name + "\"?")) return;
      removeTopics([topic.id]);
      closeSheet(render);
    }));
}

function subjectMenu() {
  const subject = findSubject(openId);
  if (!subject || !subject.own) return;
  const input = el("input", { class: "input", value: subject.name, "aria-label": "Subject name" });
  openSheet("Edit subject",
    form(() => {
      const n = input.value.trim();
      if (!n || !uid) return;
      data = { ...data, subjects: { ...data.subjects, [subject.id]: { ...data.subjects[subject.id], n } } };
      write({ subjects: { [subject.id]: { n } } });
      closeSheet(render);
    }, input, submit("Save name")),
    button("menu-item danger", "Delete subject and its topics", () => {
      if (!window.confirm("Delete \"" + subject.name + "\" and all its topics?")) return;
      removeTopics(subject.topics.map((t) => t.id));
      data = structuredClone(data);
      delete data.subjects[subject.id];
      write({ subjects: { [subject.id]: deleteField() } });
      closeSheet(() => closeLayer(render));
    }));
}

// ---------- the subject page ----------

function topicRow(topic) {
  const l = level(topic.id);
  const day = data.last[topic.id];
  const name = el("span", { class: "topic-name l" + l + (justSet === topic.id ? " swipe" : ""), text: topic.name });
  const levels = el("div", { class: "levels", role: "group", "aria-label": "Level for " + topic.name },
    ...[1, 2, 3].map((v) => button("level l" + v + (l === v ? " on" : ""), LEVELS[v],
      () => setLevel(topic.id, l === v ? 0 : v), { "aria-pressed": String(l === v) })));
  let when = "Not started";
  if (l) when = day ? "Studied " + ago(day) : "No study date yet";
  return el("li", { class: "topic" }, el("p", {}, name), levels,
    el("div", { class: "topic-info" },
      el("span", { class: "topic-day", text: when }),
      l && day !== dayText() ? button("link-btn", "I studied it today", () => studied(topic.id)) : null,
      topic.own ? button("link-btn", "Edit", () => editTopicSheet(topic)) : null));
}

function renderSubject() {
  const subject = findSubject(openId);
  if (!subject) {
    if (!isSheetOpen()) closeLayer(); // deleted on another device
    return;
  }
  const n = count(subject.topics);
  $("subjectTitle").textContent = subject.name;
  $("subjectMenu").classList.toggle("hidden", !subject.own);
  $("subjectBody").replaceChildren(
    el("p", {
      class: "muted",
      text: n[3] + " of " + subject.topics.length + " mastered" + (subject.marks ? " (" + subject.marks + " marks)" : "")
    }),
    meter(n),
    subject.topics.length
      ? el("ul", { class: "topics" }, ...subject.topics.map(topicRow))
      : el("p", { class: "empty-state", text: "No topics yet. Add them below, one per line." }),
    button("btn btn-wide", "+ Add topics", () => addTopicsSheet(subject.id)));
}

function openSubject(id) {
  if (!findSubject(id)) return;
  const wasOpen = openId !== null;
  openId = id;
  renderSubject();
  if (wasOpen) return;
  $("subjectView").classList.remove("hidden");
  $("subjectView").scrollTop = 0;
  openLayer(() => {
    openId = null;
    $("subjectView").classList.add("hidden");
  });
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
    const open = button("due-name", undefined, () => openSubject(subject.id));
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
  $("segBcs").classList.toggle("on", view === "bcs");
  $("segMine").classList.toggle("on", view === "mine");
  $("segBcs").setAttribute("aria-pressed", String(view === "bcs"));
  $("segMine").setAttribute("aria-pressed", String(view === "mine"));

  const subjects = view === "mine" ? mySubjects() : bcsSubjects();
  // The floating button only makes sense next to your own subjects (an empty list has its own button).
  document.body.classList.toggle("no-add-subject", view === "bcs" || !subjects.length);
  const topics = subjects.flatMap((s) => s.topics);
  const n = count(topics);
  $("sylTop").classList.toggle("hidden", topics.length === 0);
  if (topics.length) {
    const percent = view === "bcs"
      ? subjects.reduce((sum, s) => sum + score(s.topics) * s.marks, 0) /
        subjects.reduce((sum, s) => sum + s.marks, 0)
      : score(topics);
    const today = topics.filter((t) => data.last[t.id] === dayText()).length;
    $("sylSummary").replaceChildren(
      el("span", { class: "mark", text: (topics.length - n[0]) + " of " + topics.length }),
      " topics started");
    $("sylDetail").textContent = Math.round(percent * 100) + "% ready" +
      (view === "bcs" ? " by marks" : "") + (today ? ", " + today + " studied today" : "");
    $("sylBar").replaceChildren(meter(n));
  }
  renderDue();

  const list = $("sylList");
  list.replaceChildren();
  if (!subjects.length) {
    list.append(el("div", { class: "empty-state" },
      el("p", { text: "Add your own subjects, like Mechanical or Arabic, and list their topics." }),
      button("btn btn-primary", "Add subject", openAddSubject)));
  }
  for (const subject of subjects) {
    const sn = count(subject.topics);
    const lastDay = subject.topics.map((t) => data.last[t.id]).filter(Boolean).sort().pop();
    const row = button("subject", undefined, () => openSubject(subject.id), { "data-color": colorOf(subject.id) });
    let side = subject.marks ? subject.marks + " marks" : "";
    if (!side && lastDay) side = "studied " + ago(lastDay);
    row.append(
      el("span", { class: "subject-name", text: subject.name }),
      el("span", { class: "subject-meta" },
        el("span", { text: sn[3] + " of " + subject.topics.length + " mastered" }),
        el("span", { text: side })),
      meter(sn));
    list.append(row);
  }

  if (openId) renderSubject();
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
  openId = null;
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
$("subjectBack").addEventListener("click", () => closeLayer());
$("subjectMenu").addEventListener("click", subjectMenu);
// END OF FILE: syllabus.js
