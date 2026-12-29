// session.js - the focus timer, the study diary, and adding or fixing entries
import { el, button, openSheet, closeSheet, closeLayer, toast, dayText } from "./ui.js";
import {
  getTopics, getEntries, getInfo, getApps, markStudied, addEntry, updateEntry, deleteEntry, addDays
} from "./study-data.js";
import {
  openPage, RATINGS, stageName, select, field, input, area, box, muted, row, btn, ratingButtons, hm, niceDay
} from "./study.js";
import { findTopic, openApp } from "./topic.js";

const KEY = "hub_session";
const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
};
const save = (s) => {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    // The timer then lives only until the page is closed.
  }
};
// Counted from the start time, so a sleeping phone cannot slow it.
const elapsed = (s) => s.acc + (s.running ? Date.now() - s.start : 0);

export const runningSession = load;

export function startSession(id) {
  const t = findTopic(id);
  if (!t) return;
  const old = load();
  if (old && old.topic !== id && !window.confirm("A timer is running for \"" + old.name + "\". Replace it?")) {
    openFocus();
    return;
  }
  if (!old || old.topic !== id) save({ topic: id, name: t.name, start: Date.now(), acc: 0, running: true, target: "" });
  openFocus();
}

export function openFocus() {
  if (!load()) return;
  let review = false;
  const clock = el("p", { class: "timer", role: "timer" });
  const tick = () => {
    const s = load();
    if (!s) return;
    const sec = Math.floor(elapsed(s) / 1000);
    clock.textContent = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
      .map((n) => String(n).padStart(2, "0")).join(":");
  };
  const timer = setInterval(tick, 500);
  const pause = () => {
    const s = load();
    if (s && s.running) save({ ...s, acc: elapsed(s), running: false });
  };

  const page = openPage("Focus", (p) => {
    const s = load();
    if (!s) return muted("No timer is running.");
    tick();
    const head = el("h3", { class: "focus-name", text: s.name });

    if (review) {
      const well = area("", "What went well?", null, 2);
      const fix = area("", "What to fix next time?", null, 2);
      return [head, clock, well, fix, muted("How well do you know it now? Tap one to save."), ratingButtons((r) => {
        const now = load();
        if (!now) return;
        const min = Math.max(1, Math.round(elapsed(now) / 60000));
        const note = [well.value && "Went well: " + well.value, fix.value && "To fix: " + fix.value].filter(Boolean).join(". ");
        const { due } = markStudied(now.topic, r, { min, target: now.target, note });
        save(null);
        closeLayer();
        toast("Saved " + hm(min) + ". Next revision " + niceDay(due) + ".");
      })];
    }

    const target = input("text", s.target, "My target for this session");
    target.addEventListener("input", () => save({ ...load(), target: target.value }));
    const info = getInfo(s.topic);
    const names = new Map(getApps().map((a) => [a.id, a.name]));
    return [
      head, clock, target,
      row(button("btn", s.running ? "Pause" : "Resume", () => {
        if (load().running) pause();
        else save({ ...load(), start: Date.now(), running: true });
        p.draw();
      }), button("btn btn-primary", "Finish", () => {
        pause();
        review = true;
        p.draw();
      })),
      info.key ? box("Key points", el("p", { class: "quote", text: info.key })) : null,
      row(...info.apps.filter((a) => names.has(a)).map((a) => btn("Open " + names.get(a), () => openApp(a)))),
      button("link-btn", "Discard this timer", () => {
        if (!window.confirm("Discard the timer without saving?")) return;
        save(null);
        closeLayer();
      })
    ];
  }, { live: false });
  page.node.classList.add("focus");
  page.onClose = () => clearInterval(timer);
}

// ---------- the diary ----------

const KINDS = [["study", "Studied"], ["revise", "Revised"], ["score", "Test score"], ["mistake", "Mistake"], ["review", "Check-in"]];

export function entryText(e) {
  return [
    KINDS.find(([k]) => k === e.type)?.[1] || "Note",
    e.mark ? "marked " + stageName(e.mark) : "",
    e.type === "score" ? e.score + " of " + e.total : "",
    e.rating ? RATINGS[e.rating - 1] : "",
    e.min ? hm(e.min) : "",
    e.target ? "target: " + e.target : "",
    e.note || ""
  ].filter(Boolean).join(", ");
}

export function editEntry(entry, preset = {}) {
  const e = entry || { type: "study", t: Date.now(), topic: "", min: 30, ...preset };
  const topics = getTopics();
  const kind = select(KINDS, e.type, () => {}, "Kind");
  const topic = select([["", "No topic"], ...topics.map((t) => [t.id, t.subjectName + ": " + t.name])], e.topic || "", () => {}, "Topic");
  const day = input("date", dayText(new Date(e.t)), "Date");
  const min = input("number", e.min || "", "Minutes");
  const note = area(e.note, e.type === "mistake" ? "The mistake, and the right answer" : "Note", null, 3);
  const score = input("number", e.score ?? "", "Marks you got");
  const total = input("number", e.total ?? "", "Out of");

  openSheet(entry ? "Edit entry" : "Add entry", el("div", { class: "sheet-form" },
    field("Kind", kind), field("Topic", topic), field("Date", day), field("Minutes", min),
    e.type === "score" ? el("div", { class: "two" }, field("Marks you got", score), field("Out of", total)) : null,
    note,
    button("btn btn-primary", "Save", () => {
      const clock = new Date(e.t).toTimeString().slice(0, 8);
      const t = day.value ? new Date(day.value + "T" + clock).getTime() : e.t;
      const out = { ...e, type: kind.value, topic: topic.value, t, min: Number(min.value) || 0, note: note.value.trim() };
      if (out.type === "score") Object.assign(out, { score: Number(score.value) || 0, total: Number(total.value) || 0 });
      if (out.type === "mistake" && !out.due) out.due = addDays(dayText(), 1);
      if (entry) updateEntry(out);
      else addEntry(out);
      closeSheet();
    }),
    entry ? button("btn btn-danger", "Delete entry", () => {
      if (!window.confirm("Delete this entry?")) return;
      deleteEntry(entry);
      closeSheet();
    }) : null));
}

export function openDiary() {
  openPage("Study diary", () => {
    const today = dayText();
    const days = new Map();
    for (const e of getEntries(addDays(today, -90), today).reverse()) {
      const day = dayText(new Date(e.t));
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(e);
    }
    const names = new Map(getTopics().map((t) => [t.id, t.name]));
    return [
      row(button("btn btn-primary", "Add entry", () => editEntry(null))),
      days.size ? null : muted("Your diary fills itself when you study. The last 90 days show here."),
      ...[...days].map(([day, list]) => box(
        niceDay(day) + (list.some((e) => e.min) ? ", " + hm(list.reduce((sum, e) => sum + (e.min || 0), 0)) : ""),
        ...list.map((e) => button("menu-item", [names.get(e.topic), entryText(e)].filter(Boolean).join(": "), () => editEntry(e)))))
    ];
  });
}

// One question at the end of the day.
let draft = "";
export function checkInBox() {
  const today = dayText();
  if (new Date().getHours() < 18 || getEntries(today, today).some((e) => e.type === "review")) return null;
  const node = area(draft, "Anything to note about today?", null, 2);
  node.addEventListener("input", () => { draft = node.value; });
  return box("Evening check-in: what did you study today?", node, row(btn("Save check-in", () => {
    if (!node.value.trim()) return toast("Write a few words first.");
    node.blur();
    addEntry({ type: "review", note: node.value.trim() });
    draft = "";
  })));
}
// END OF FILE: session.js
