// study-data.js - everything the study screens save, in users/{uid}/meta/:
//   syllabus     ticks, last, subjects, topics  (same format the tracker always used)
//   topicinfo    { topicId: marks, boxes, key points, dates... }
//   exams        { id: { name, date } }
//   plan         hours, rest days, timetable, tasks
//   log-YYYY-MM  { entries: { id: entry } }  the study diary
//   settings     gaps, stage names, goals...
// Only changed fields are written (merge), and writes are never awaited.
import { db, doc, collection, setDoc, onSnapshot, deleteField } from "./firebase.js";
import { addLog } from "./app.js";
import { SUBJECTS } from "./syllabus-data.js";
import { dayText } from "./ui.js";

let uid = null;
let stop = null;
let docs = {};
let apps = [];
const listeners = new Set();
const read = (name) => docs[name] || {};

function notify() {
  for (const fn of listeners) {
    try {
      fn();
    } catch (err) {
      addLog("A screen could not update", err, true);
    }
  }
}

export function onStudyChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function startStudyData(userId) {
  if (stop) stop();
  stop = null;
  uid = userId;
  docs = {};
  apps = [];
  notify();
  if (!uid) return;
  stop = onSnapshot(collection(db, "users", uid, "meta"), (snap) => {
    docs = Object.fromEntries(snap.docs.map((item) => [item.id, item.data()]));
    notify();
  }, (err) => addLog("Could not load your study data", err, true));
}

export function setApps(list) {
  apps = list;
  notify();
}
export const getApps = () => apps;

// ---------- saving ----------

const isMap = (v) => Boolean(v) && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

// An empty map in a merge write would WIPE the saved one, so it is left out.
function clean(value) {
  if (!isMap(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    const next = clean(item);
    if (next === undefined || (isMap(next) && !Object.keys(next).length)) continue;
    out[key] = next;
  }
  return out;
}

function write(name, patch) {
  if (!uid) return;
  const data = clean(patch);
  if (!Object.keys(data).length) return;
  setDoc(doc(db, "users", uid, "meta", name), data, { merge: true })
    .catch((err) => addLog("Could not save your study data", err, true));
}

// ---------- dates and settings ----------

export function addDays(day, n) {
  const date = new Date(day + "T00:00:00");
  date.setDate(date.getDate() + n);
  return dayText(date);
}

function gaps() {
  const list = [].concat(read("settings").gaps || []).map(Number).filter((n) => n >= 1);
  return list.length ? list : [1, 3, 7, 15, 30];
}

export const getSettings = () => ({ ...read("settings"), gaps: gaps() });

// ---------- stages: 0 Not started, 1 Reading, 2 Understood, 3 Revised, 4 Mastered ----------

export const doneFor = (n) => ({ read: n >= 1, notes: n >= 2, mcq: n >= 2, r1: n >= 3, r2: n >= 4, r3: n >= 4 });
export const stageNum = (d) => (d.r3 ? 4 : d.r1 || d.r2 ? 3 : d.notes || d.mcq ? 2 : d.read ? 1 : 0);
const tickFor = (n) => [0, 1, 1, 2, 3][n]; // the old 3-level marks
const fromTick = (tick) => doneFor([0, 1, 3, 4][tick] || 0);

export function getInfo(id) {
  const raw = read("topicinfo")[id] || {};
  const tick = read("syllabus").ticks?.[id] || 0;
  let done = raw.done || fromTick(tick);
  // A mark changed somewhere else (an old tab, a restore) wins over older boxes.
  if (tickFor(stageNum(done)) !== tick) done = fromTick(tick);
  return { ...raw, done: { ...done }, apps: raw.apps || [] };
}

// ---------- exams, subjects, topics ----------
// The built-in BCS list is in syllabus-data.js. Your changes to it (rename, marks,
// move, delete) are saved under the same id, on top of the built-in one.

const isBcs = (id) => SUBJECTS.some((s) => s.id === id);
// Every built-in item of a subject, in screen order. A broad heading that became a
// chapter folder keeps its id as a topic inside it ("earlier"), for what you had marked.
const flat = (subject) => subject.topics.flatMap(([id, name, x = {}]) => (x.items ? [
  { id, name, folder: true, from: x.old },
  { id: x.old, name, chapter: id, earlier: true },
  ...x.items.map(([child, childName, y]) => ({ id: child, name: childName, chapter: id, ...y }))
] : [{ id, name, ...x }]));
const BUILTIN_TOPICS = SUBJECTS.flatMap((s) => flat(s).map((t) => t.id));
export const isBuiltinTopic = (id) => BUILTIN_TOPICS.includes(id);
const BUILTIN_EXAMS = ["bcs", "mine"];

export function getExams() {
  const saved = read("exams");
  const built = [["bcs", "BCS"], ["mine", "My subjects"]]
    .filter(([id]) => !saved[id]?.del)
    .map(([id, name]) => ({ id, name: saved[id]?.name || name, date: saved[id]?.date || "" }));
  const own = Object.entries(saved)
    .filter(([id, e]) => !BUILTIN_EXAMS.includes(id) && e?.name)
    .map(([id, e]) => ({ id, name: e.name, date: e.date || "" }))
    .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  const all = [...built, ...own];
  return all.length ? all : [{ id: "mine", name: "My subjects", date: "" }];
}

export function saveExam(id, { name, date }) {
  write("exams", { [id || "x" + Date.now().toString(36)]: { name, date } });
}

// moveTo: the exam that takes over its subjects. Without it they are deleted too.
export function deleteExam(id, moveTo) {
  if (getExams().length < 2) return;
  for (const subject of getSubjects(id)) {
    if (moveTo) saveSubject(subject.id, { exam: moveTo });
    else removeSubject(subject.id);
  }
  write("exams", { [id]: BUILTIN_EXAMS.includes(id) ? { del: 1 } : deleteField() });
}

// Every subject. The tracker passes its own copy of the syllabus.
export function allSubjects(syllabus = read("syllabus")) {
  const saved = syllabus.subjects || {};
  const exams = getExams().map((e) => e.id);
  const examFor = (id) => (exams.includes(id) ? id : exams.includes("mine") ? "mine" : exams[0]);
  const look = (s) => ({ color: s.color || "", icon: s.icon || "" });
  const built = SUBJECTS.map((s, o) => {
    const mine = saved[s.id] || {};
    return mine.del ? null : {
      id: s.id, name: mine.n || s.name, marks: Number(mine.marks ?? s.marks) || 0,
      exam: examFor(mine.e || "bcs"), o, ...look(mine)
    };
  }).filter(Boolean);
  const own = Object.entries(saved)
    .filter(([id, s]) => !isBcs(id) && typeof s?.n === "string")
    .sort(([, a], [, b]) => (a.o || 0) - (b.o || 0))
    .map(([id, s]) => ({
      id, name: s.n, marks: Number(s.marks) || 0, exam: examFor(s.e || "mine"), o: s.o || 0, ...look(s)
    }));
  return [...built, ...own];
}

export const getSubjects = (examId) => allSubjects().filter((s) => !examId || s.exam === examId);

export function saveSubject(id, { exam, color, icon, n, marks }) {
  const home = isBcs(id) ? "bcs" : "mine";
  const move = exam === undefined ? undefined : exam === home ? deleteField() : exam;
  write("syllabus", { subjects: { [id]: { e: move, color, icon, n, marks } } });
}

// Deletes a subject and everything you added inside it. A built-in one is only
// hidden, so it can be brought back.
export function removeSubject(id) {
  const patch = { subjects: { [id]: isBcs(id) ? { del: 1 } : deleteField() }, topics: {}, ticks: {}, last: {} };
  for (const [topicId, t] of Object.entries(read("syllabus").topics || {})) {
    if (t?.s !== id) continue;
    patch.topics[topicId] = deleteField();
    patch.ticks[topicId] = deleteField();
    patch.last[topicId] = deleteField();
  }
  write("syllabus", patch);
}

// Have you marked, studied, renamed or moved this one?
function hasHistory(id, syllabus) {
  const edit = syllabus.topics?.[id];
  return Boolean(syllabus.ticks?.[id] || syllabus.last?.[id] || edit?.n || edit?.p !== undefined
    || read("topicinfo")[id] || getEntries().some((e) => e.topic === id));
}

// The topics and chapter folders that came with a built-in subject, with your changes.
export function builtinTopics(subjectId, syllabus = read("syllabus")) {
  const saved = syllabus.topics || {};
  const subject = SUBJECTS.find((s) => s.id === subjectId);
  return (subject ? flat(subject) : [])
    .filter((t) => !saved[t.id]?.del && (!t.earlier || hasHistory(t.id, syllabus)))
    .map((t, o) => ({
      id: t.id,
      name: saved[t.id]?.n || saved[t.from]?.n || (t.earlier ? t.name + " (your earlier marks)" : t.name),
      parent: saved[t.id]?.p ?? t.chapter ?? "",
      folder: Boolean(t.folder), o,
      stars: t.s, share: t.earlier ? 0.1 : t.m, mixed: Boolean(t.mixed)
    }));
}

function builtinEdits() {
  const syllabus = read("syllabus");
  const undo = (saved = {}, ids, keys) => Object.fromEntries(ids.flatMap((id) => {
    const found = keys.filter((key) => saved[id]?.[key] !== undefined);
    return found.length ? [[id, Object.fromEntries(found.map((key) => [key, deleteField()]))]] : [];
  }));
  return {
    subjects: undo(syllabus.subjects, SUBJECTS.map((s) => s.id), ["n", "marks", "e", "del"]),
    topics: undo(syllabus.topics, BUILTIN_TOPICS, ["n", "p", "del"])
  };
}

export function builtinChanged() {
  const edits = builtinEdits();
  return Boolean(Object.keys(edits.subjects).length || Object.keys(edits.topics).length || read("exams").bcs?.del);
}

export function restoreBuiltin() {
  const hidden = read("exams").bcs?.del;
  write("syllabus", builtinEdits());
  if (hidden) write("exams", { bcs: { del: deleteField() } });
}

export function getTopics(examId) {
  const syllabus = read("syllabus");
  const own = Object.entries(syllabus.topics || {})
    .filter(([, t]) => t && !t.f && typeof t.n === "string")
    .sort(([, a], [, b]) => (a.o || 0) - (b.o || 0));
  const out = [];
  for (const subject of getSubjects(examId)) {
    const list = [
      ...builtinTopics(subject.id, syllabus).filter((t) => !t.folder),
      ...own.filter(([, t]) => t.s === subject.id).map(([id, t]) => ({ id, name: t.n }))
    ];
    for (const { id, name, stars, share, mixed } of list) {
      const info = getInfo(id);
      out.push({
        id, name, stars, share, mixed, subject, subjectId: subject.id, subjectName: subject.name, exam: subject.exam,
        info, last: syllabus.last?.[id] || "", stage: stageNum(info.done)
      });
    }
  }
  return out;
}

// ---------- marking ----------

export function updateTopic(id, patch) {
  const out = { ...patch };
  if (patch.done) {
    const before = getInfo(id);
    const done = { ...before.done, ...patch.done };
    const n = stageNum(done);
    out.done = done;
    if (n >= 2 && !before.fin) out.fin = dayText(); // the day it was first finished
    if (n > 0 && !before.due && out.due === undefined) out.due = addDays(dayText(), gaps()[0]);
    write("topicinfo", { [id]: out });
    write("syllabus", { ticks: { [id]: tickFor(n) || deleteField() } });
    return;
  }
  write("topicinfo", { [id]: out });
}

export function setStage(id, n) {
  updateTopic(id, { done: doneFor(n), ...(n ? {} : { due: "" }) });
  write("syllabus", { last: { [id]: n ? dayText() : deleteField() } });
  // One diary line per topic per day, however often you tap.
  const key = "m_" + id + "_" + dayText().replace(/-/g, "");
  if (n) addEntry({ id: key, type: "study", topic: id, mark: n });
}

// rating: 1 Again, 2 Hard, 3 Good, 4 Easy
export function markStudied(id, rating, { min = 0, target = "", note = "" } = {}) {
  const today = dayText();
  const info = getInfo(id);
  const last = read("syllabus").last?.[id] || "";
  const list = gaps();
  const at = (i) => (i < list.length ? list[i]
    : Math.min(180, Math.round(list[list.length - 1] * 1.4 ** (i - list.length + 1))));

  let round = info.round || 0;
  let gap = 1;
  if (rating === 1) {
    round = 0;
  } else {
    gap = rating === 2 ? at(round) * 0.6 : rating === 3 ? at(round) : at(round + 1);
    round += rating === 2 ? 0 : rating === 3 ? 1 : 2;
    if (info.diff === 3 || info.weak) gap *= 0.75; // hard topics come back sooner
    if (stageNum(info.done) === 4) gap *= 1.4; // mastered ones less often
    gap = Math.max(1, Math.round(gap));
  }

  const revision = Boolean(last) && last < today;
  const done = { ...info.done, read: true };
  if (revision && rating > 1) {
    const next = ["r1", "r2", "r3"].find((key) => !done[key]);
    if (next) done[next] = true;
  }
  const due = addDays(today, gap);
  updateTopic(id, {
    done, due, round, rating,
    count: (info.count || 0) + 1,
    first: info.first || last || today
  });
  write("syllabus", { last: { [id]: today } });
  addEntry({ type: revision ? "revise" : "study", topic: id, min, rating, target, note });
  return { due, round };
}

// ---------- the diary ----------

const logName = (t) => "log-" + dayText(new Date(t)).slice(0, 7);

export function addEntry(entry) {
  const id = entry.id || "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const t = entry.t || Date.now();
  write(logName(t), { entries: { [id]: { ...entry, id, t } } });
}

export function updateEntry(entry) {
  const old = getEntries().find((e) => e.id === entry.id);
  if (old && logName(old.t) !== logName(entry.t)) deleteEntry(old);
  write(logName(entry.t), { entries: { [entry.id]: { ...old, ...entry } } });
}

export function deleteEntry(entry) {
  write(logName(entry.t), { entries: { [entry.id]: deleteField() } });
}

export function getEntries(from = "0000", to = "9999") {
  return Object.keys(docs)
    .filter((name) => name.startsWith("log-"))
    .flatMap((name) => Object.values(docs[name].entries || {}))
    .filter((e) => {
      if (!e || !e.t) return false;
      const day = dayText(new Date(e.t));
      return day >= from && day <= to;
    })
    .sort((a, b) => a.t - b.t);
}

// ---------- the plan ----------

export const getPlan = () => ({
  hoursPerDay: 4, restDays: [], holidays: [], busy: [], timetable: [],
  subjectHours: {}, goals: {}, tasks: {}, ...read("plan")
});

export const savePlan = (patch) => write("plan", patch);

export function removeTasks(ids) {
  write("plan", { tasks: Object.fromEntries(ids.map((id) => [id, deleteField()])) });
}
export { deleteField };
// END OF FILE: study-data.js
