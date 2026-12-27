// syllabus.js - the BCS syllabus checklist. Ticks are kept in users/{uid}/meta/syllabus.
// Only the one topic you change is written, so a new or offline device cannot wipe the rest.
import { db, doc, setDoc, onSnapshot, deleteField } from "./firebase.js";
import { addLog } from "./app.js";
import { SUBJECTS } from "./syllabus-data.js";

const $ = (id) => document.getElementById(id);
const LEVELS = ["Not started", "Learning", "Revised", "Mastered"];

let uid = null;
let stop = null;
let ticks = {}; // topic id -> 1, 2 or 3 (not listed = not started)
const rows = new Map(); // topic id -> { row, select }
const infos = new Map(); // subject id -> "30 marks · 0%" label

function syllabusRef(user) {
  return doc(db, "users", user, "meta", "syllabus");
}

function level(id) {
  return [1, 2, 3].includes(ticks[id]) ? ticks[id] : 0;
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Draws the list once. Later only the values change, so open subjects stay open.
function build() {
  for (const subject of SUBJECTS) {
    const box = make("details", "syl-subject");
    const head = make("summary", "syl-head");
    const info = make("span", "hub-meta");
    infos.set(subject.id, info);
    head.append(make("span", "hub-name", subject.name), info);
    box.appendChild(head);

    for (const [id, title] of subject.topics) {
      const row = make("label", "syl-row");
      const select = make("select", "input syl-select");
      LEVELS.forEach((name, n) => select.appendChild(new Option(name, String(n))));
      select.addEventListener("change", () => setTopic(id, Number(select.value)));
      rows.set(id, { row, select });
      row.append(make("span", "syl-title", title), select);
      box.appendChild(row);
    }
    $("sylList").appendChild(box);
  }
}

// Each level counts one third, so "Mastered" counts in full. Subjects count by their marks.
function paint() {
  let earned = 0;
  let total = 0;
  let mastered = 0;
  for (const subject of SUBJECTS) {
    let sum = 0;
    for (const [id] of subject.topics) {
      const value = level(id);
      sum += value / 3;
      if (value === 3) mastered += 1;
      const { row, select } = rows.get(id);
      row.dataset.level = String(value);
      select.value = String(value);
      select.disabled = !uid;
    }
    const part = sum / subject.topics.length;
    earned += part * subject.marks;
    total += subject.marks;
    infos.get(subject.id).textContent = subject.marks + " marks · " + Math.round(part * 100) + "%";
  }
  const percent = Math.round((earned / total) * 100);
  $("sylBar").value = percent;
  $("sylSummary").textContent =
    percent + "% done · " + mastered + " of " + rows.size + " topics mastered";
}

function showSync(text, type) {
  const pill = $("sylSync");
  pill.textContent = text;
  pill.className = "sync-pill" + (type ? " " + type : "") + (text ? "" : " hidden");
}

function setTopic(id, value) {
  if (!uid) return;
  ticks = { ...ticks };
  if (value) ticks[id] = value;
  else delete ticks[id];
  paint();
  // Never wait for this: offline it finishes only when internet returns.
  setDoc(syllabusRef(uid), { ticks: { [id]: value || deleteField() } }, { merge: true })
    .catch((err) => {
      addLog("Could not save your syllabus tick", err, true);
      showSync("Sync error", "error");
    });
}

export function startSyllabus(userId) {
  if (stop) stop();
  stop = null;
  uid = userId;
  ticks = {};
  paint();
  showSync("", "");
  $("sylStatus").textContent = "";
  if (!uid) return;
  stop = onSnapshot(
    syllabusRef(uid),
    { includeMetadataChanges: true },
    (snapshot) => {
      ticks = (snapshot.data() && snapshot.data().ticks) || {};
      paint();
      const meta = snapshot.metadata;
      if (meta.hasPendingWrites) showSync("Waiting to sync", "pending");
      else if (meta.fromCache) showSync("On this device", "offline");
      else showSync("Synced", "synced");
      $("sylStatus").textContent = meta.fromCache && !snapshot.exists()
        ? "Your saved ticks will appear when internet returns."
        : "";
    },
    (err) => {
      showSync("Sync error", "error");
      addLog("Could not load your syllabus ticks", err, true);
    }
  );
}

build();
paint();
// END OF FILE: syllabus.js
