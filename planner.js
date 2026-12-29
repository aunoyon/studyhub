// planner.js - the Plan screen: month, week, day and to-do views, timetable, and the study planner
import { $, el, button, openSheet, closeSheet, toast, dayText } from "./ui.js";
import {
  getPlan, savePlan, removeTasks, getTopics, getExams, getSubjects, getEntries, markStudied, addDays, deleteField
} from "./study-data.js";
import { chips, select, field, input, check, box, muted, row, btn, hm, niceDay, daysBetween, isRest, dueDay, weight, typing } from "./study.js";
import { openTopic } from "./topic.js";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (day) => new Date(day + "T00:00").getDay();
const newId = (n = 0) => "k" + Date.now().toString(36) + n.toString(36) + Math.random().toString(36).slice(2, 5);
const minutes = (time) => (time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) : 0);
const clockText = (min) => String(Math.floor(min / 60) % 24).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");

let view = "month";
let cursor = dayText();
let movedOn = "";

// ---------- tasks ----------

function occurs(t, day) {
  if (!t.repeat) return t.date === day;
  if (!t.date || day < t.date) return false;
  return t.repeat === "daily" || daysBetween(t.date, day) % 7 === 0;
}

const allTasks = (plan = getPlan()) =>
  Object.entries(plan.tasks).filter(([, t]) => t && t.title).map(([id, t]) => ({ id, ...t }));

export function tasksOn(day, plan = getPlan()) {
  return allTasks(plan)
    .filter((t) => occurs(t, day))
    .map((t) => ({ ...t, day, isDone: t.repeat ? Boolean(t.doneOn?.[day]) : Boolean(t.done) }))
    .sort((a, b) => (a.start || "99").localeCompare(b.start || "99") || (a.order || 0) - (b.order || 0));
}

export function setDone(task, done) {
  if (task.repeat) savePlan({ tasks: { [task.id]: { doneOn: { [task.day]: done } } } });
  else savePlan({ tasks: { [task.id]: { done, doneDay: done ? dayText() : "" } } });
  // A finished topic task also counts as studying it, once a day.
  const today = dayText();
  if (done && task.topic && !getEntries(today, today).some((e) => e.topic === task.topic)) {
    markStudied(task.topic, 3, { min: task.min || 0 });
  }
}

export function taskRow(task, extra) {
  const box_ = el("input", { type: "checkbox", "aria-label": "Done: " + task.title, onchange: () => setDone(task, box_.checked) });
  box_.checked = task.isDone;
  const name = button("row-name", undefined, () => editTask(task));
  name.append(
    el("span", { class: "row-title" + (task.isDone ? " struck" : ""), text: task.title }),
    el("small", { text: [task.start, task.min ? hm(task.min) : "", task.repeat ? "repeats " + task.repeat : ""].filter(Boolean).join(", ") }));
  return el("div", { class: "item task" }, box_, name,
    task.topic ? button("link-btn", "Open", () => openTopic(task.topic)) : null, extra || null);
}

// ---------- falling behind ----------

export const missed = (plan = getPlan()) => allTasks(plan).filter((t) => t.auto && !t.done && t.date < dayText());

const capacity = (plan) => Math.max(30, (Number(plan.hoursPerDay) || 4) * 60);

function nextFreeDay(from, plan) {
  let day = from;
  for (let i = 0; i < 60 && isRest(day, plan); i += 1) day = addDays(day, 1);
  return day;
}

// Your own missed tasks move to the next free day. Runs once a day.
export function moveMissed() {
  const plan = getPlan();
  const today = dayText();
  const old = allTasks(plan).filter((t) => !t.auto && !t.repeat && !t.done && t.date && t.date < today);
  if (!old.length || movedOn === today) return;
  movedOn = today;
  const to = nextFreeDay(today, plan);
  savePlan({ tasks: Object.fromEntries(old.map((t) => [t.id, { date: to }])) });
  toast(old.length + (old.length === 1 ? " missed task moved to " : " missed tasks moved to ") + niceDay(to) + ".");
}

// Spreads unfinished planned work again, from today.
export function replan() {
  const plan = getPlan();
  const todo = allTasks(plan).filter((t) => t.auto && !t.done)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.order || 0) - (b.order || 0));
  const patch = {};
  let day = nextFreeDay(dayText(), plan);
  let used = 0;
  for (const t of todo) {
    if (used && used + (t.min || 45) > capacity(plan)) {
      day = nextFreeDay(addDays(day, 1), plan);
      used = 0;
    }
    used += t.min || 45;
    patch[t.id] = { date: day };
  }
  savePlan({ tasks: patch });
  toast("Plan moved. It now ends on " + niceDay(day) + ".");
}

export function planStatus(plan = getPlan()) {
  const today = dayText();
  const auto = allTasks(plan).filter((t) => t.auto);
  if (!auto.length) return null;
  const behind = missed(plan).length;
  const ahead = auto.filter((t) => t.done && t.date > today).length;
  const from = addDays(today, -13);
  const doneDays = auto.filter((t) => t.done && t.doneDay >= from);
  const first = doneDays.map((t) => t.doneDay).sort()[0];
  const perDay = first ? doneDays.length / (daysBetween(first, today) + 1) : 0;
  const left = auto.filter((t) => !t.done).length;
  return {
    behind, ahead, left,
    text: behind ? behind + " planned tasks behind" : ahead ? ahead + " tasks ahead" : "On track",
    finish: left && perDay ? addDays(today, Math.ceil(left / perDay)) : ""
  };
}

// ---------- add or edit a task ----------

function calendarLink(t) {
  const start = new Date(t.date + "T" + (t.start || "09:00"));
  const end = new Date(start.getTime() + (t.min || 60) * 60000);
  const stamp = (d) => dayText(d).replace(/-/g, "") + "T" + d.toTimeString().slice(0, 5).replace(":", "") + "00";
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(t.title)
    + "&dates=" + stamp(start) + "/" + stamp(end);
}

export function editTask(task, preset = {}) {
  const t = task || { title: "", date: dayText(), start: "", min: 45, topic: "", repeat: "", ...preset };
  const title = input("text", t.title, "What to do");
  const day = input("date", t.date, "Date");
  const start = input("time", t.start, "Start time");
  const min = input("number", t.min || "", "Minutes");
  const topic = select([["", "No topic"], ...getTopics().map((x) => [x.id, x.subjectName + ": " + x.name])], t.topic || "",
    (v) => { if (v && !title.value) title.value = getTopics().find((x) => x.id === v).name; }, "Topic");
  const repeat = select([["", "Does not repeat"], ["daily", "Every day"], ["weekly", "Every week"]], t.repeat || "", () => {}, "Repeat");
  const values = () => ({
    title: title.value.trim().slice(0, 200), date: day.value, start: start.value,
    min: Number(min.value) || 0, topic: topic.value, repeat: repeat.value
  });
  openSheet(task ? "Edit task" : "Add task", el("div", { class: "sheet-form" },
    title, field("Topic (optional)", topic),
    el("div", { class: "two" }, field("Date", day), field("Start (optional)", start)),
    el("div", { class: "two" }, field("Minutes", min), field("Repeat", repeat)),
    button("btn btn-primary", "Save task", () => {
      const v = values();
      if (!v.title) return toast("Write what to do first.");
      // Editing a planned task makes it yours, so re-planning leaves it alone.
      savePlan({ tasks: { [task ? task.id : newId()]: { ...v, auto: false, done: Boolean(t.done), order: t.order || Date.now() } } });
      closeSheet();
    }),
    button("btn", "Add to Google Calendar", () => {
      const v = values();
      if (!v.title || !v.date) return toast("Give the task a name and a date first.");
      window.open(calendarLink(v), "_blank", "noopener");
    }),
    task ? button("btn btn-danger", "Delete task", () => {
      if (!window.confirm("Delete this task" + (task.repeat ? " and all its repeats" : "") + "?")) return;
      removeTasks([task.id]);
      closeSheet();
    }) : null));
}

// ---------- timetable, busy times, rest days, goals ----------

export function editRoutine() {
  const plan = getPlan();
  const hours = input("number", plan.hoursPerDay, "Study hours a day", (v) => savePlan({ hoursPerDay: Number(v) || 0 }));
  const week = input("number", plan.goals.week || "", "Weekly goal in hours", (v) => savePlan({ goals: { week: Number(v) || 0 } }));
  const month = input("number", plan.goals.month || "", "Monthly goal in hours", (v) => savePlan({ goals: { month: Number(v) || 0 } }));
  const holiday = input("date", "", "Add a holiday");
  const again = () => closeSheet(() => editRoutine());

  const blocks = (key, label) => {
    const day = select(DAYS.map((d, i) => [String(i), d]), "0", () => {}, "Day");
    const from = input("time", "09:00", "From");
    const to = input("time", "10:00", "To");
    const name = input("text", "", key === "busy" ? "e.g. Class" : "e.g. English");
    return box(label,
      ...plan[key].map((b, i) => el("div", { class: "item" },
        el("span", { class: "row-name", text: DAYS[b.dow] + " " + b.start + " to " + b.end + ", " + b.title }),
        button("link-btn", "Remove", () => { savePlan({ [key]: plan[key].filter((_, j) => j !== i) }); again(); }))),
      el("div", { class: "three" }, day, from, to), name,
      row(btn("Add", () => {
        if (!name.value.trim() || to.value <= from.value) return toast("Give a name, and an end after the start.");
        savePlan({ [key]: [...plan[key], { dow: Number(day.value), start: from.value, end: to.value, title: name.value.trim() }] });
        again();
      })));
  };

  const subjectHours = getSubjects().filter((s) => getTopics(s.exam).some((t) => t.subjectId === s.id));
  openSheet("Timetable, rest days and goals", el("div", { class: "sheet-form" },
    field("Study hours a day", hours),
    el("div", { class: "two" }, field("Weekly goal (hours)", week), field("Monthly goal (hours)", month)),
    el("p", { class: "field-label", text: "Rest days (they do not break your streak)" }),
    el("div", { class: "checks" }, ...DAYS.map((d, i) => check(d, plan.restDays.includes(i),
      (on) => savePlan({ restDays: on ? [...getPlan().restDays, i] : getPlan().restDays.filter((x) => x !== i) })))),
    box("Holidays",
      ...plan.holidays.filter((d) => d >= dayText()).sort().map((d) => el("div", { class: "item" },
        el("span", { class: "row-name", text: niceDay(d) }),
        button("link-btn", "Remove", () => { savePlan({ holidays: plan.holidays.filter((x) => x !== d) }); again(); }))),
      holiday, row(btn("Add holiday", () => {
        if (holiday.value) { savePlan({ holidays: [...plan.holidays, holiday.value] }); again(); }
      }))),
    blocks("timetable", "Weekly study timetable"),
    blocks("busy", "Busy times (class, work)"),
    el("details", { class: "box" }, el("summary", { text: "Hours per subject in a week" }),
      muted("Leave empty for no limit."),
      ...subjectHours.map((s) => field(s.name, input("number", plan.subjectHours[s.id] || "", "Hours a week",
        (v) => savePlan({ subjectHours: { [s.id]: Number(v) || deleteField() } })))))));
}

// ---------- making a study plan ----------

// Your own estimate, else by difficulty. Weak topics and subjects worth 30+ marks get more.
const estimate = (t) => Math.round((Number(t.info.est) || (t.info.diff === 3 ? 60 : t.info.diff === 1 ? 30 : 45))
  * (t.info.weak ? 1.3 : 1) * (t.subject.marks >= 30 ? 1.25 : 1));

// Takes subjects in turn, most important first.
function mix(list) {
  const groups = new Map();
  for (const t of list.sort((a, b) => weight(b) - weight(a))) groups.set(t.subjectId, [...(groups.get(t.subjectId) || []), t]);
  const out = [];
  while (out.length < list.length) for (const g of groups.values()) if (g.length) out.push(g.shift());
  return out;
}

export function buildPlan({ exams, length, mustOnly, buffer }, plan = getPlan()) {
  const today = dayText();
  const dates = getExams().filter((e) => exams.includes(e.id) && e.date > today).map((e) => e.date).sort();
  const end = length ? addDays(today, length - 1) : dates.length ? addDays(dates[0], -1) : addDays(today, 59);
  let days = [];
  for (let day = today; day <= end && days.length < 400; day = addDays(day, 1)) if (!isRest(day, plan)) days.push(day);
  if (buffer) days = days.filter((_, i) => i % 7 !== 6); // every 7th study day is left free

  const topics = exams.flatMap((id) => getTopics(id))
    .filter((t) => !t.info.skip && (!mustOnly || t.info.pri === 1 || t.info.weak || t.info.mem));
  const first = Math.max(1, Math.round(days.length * 0.6));
  const second = Math.max(first, Math.round(days.length * 0.9));
  const tasks = [];
  const cap = capacity(plan);

  // Fills the days with a queue of topics; returns how many did not fit.
  const fill = (queue, someDays, label, part) => {
    const used = {};
    const week = {};
    let left = queue.map((t) => ({ t, min: Math.max(15, Math.round(estimate(t) * part)) }));
    for (const day of someDays) {
      const weekKey = Math.floor(daysBetween(today, day) / 7);
      left = left.filter(({ t, min }) => {
        const limit = Number(plan.subjectHours[t.subjectId]) * 60;
        const key = weekKey + t.subjectId;
        if ((used[day] || 0) + min > cap && used[day]) return true;
        if (limit && (week[key] || 0) + min > limit) return true;
        used[day] = (used[day] || 0) + min;
        week[key] = (week[key] || 0) + min;
        tasks.push({ title: label + t.name, date: day, min, topic: t.id });
        return false;
      });
    }
    return left.length;
  };

  const unread = mix(topics.filter((t) => t.stage < 2));
  const missedOut = fill(unread, days.slice(0, first), "", 1);
  fill(mix([...topics]), days.slice(first, second), "Revise: ", 0.5);
  for (const day of days.slice(second)) {
    exams.forEach((id, i) => {
      if (i === days.indexOf(day) % exams.length) {
        tasks.push({ title: "Mock test: " + getExams().find((e) => e.id === id).name, date: day, min: Math.min(cap, 120), topic: "" });
      }
    });
  }
  const phases = [
    { name: "First reading", from: days[0] || today, to: days[first - 1] || today },
    { name: "Revision", from: days[first] || "", to: days[second - 1] || "" },
    { name: "Mock tests", from: days[second] || "", to: days[days.length - 1] || "" }
  ].filter((p) => p.from);
  return { tasks, phases, missedOut, days: days.length };
}

function makePlan() {
  const choice = { exams: [], length: 0, mustOnly: false, buffer: true };
  const exams = getExams().filter((e) => getTopics(e.id).length);
  choice.exams = exams.slice(0, 1).map((e) => e.id);
  const lengthRow = el("div", {});
  const drawLength = () => lengthRow.replaceChildren(chips([[0, "Up to exam date"], [30, "30 days"], [60, "60 days"], [90, "90 days"]],
    choice.length, (v) => { choice.length = v; drawLength(); }));
  drawLength();
  const hours = input("number", getPlan().hoursPerDay, "Study hours a day");

  openSheet("Make a study plan", el("div", { class: "sheet-form" },
    el("p", { class: "field-label", text: "Which exams?" }),
    el("div", { class: "checks" }, ...exams.map((e) => check(e.name, choice.exams.includes(e.id), (on) => {
      choice.exams = on ? [...choice.exams, e.id] : choice.exams.filter((x) => x !== e.id);
    }))),
    el("p", { class: "field-label", text: "How long?" }), lengthRow,
    field("Study hours a day", hours),
    check("Only must, weak and memorise topics (short plan)", false, (v) => { choice.mustOnly = v; }),
    check("Keep one free day a week to catch up", true, (v) => { choice.buffer = v; }),
    muted("This replaces the unfinished part of the last plan. Your own tasks stay."),
    button("btn btn-primary", "Make the plan", () => {
      if (!choice.exams.length) return toast("Choose at least one exam.");
      const perDay = Number(hours.value) || 4;
      const result = buildPlan(choice, { ...getPlan(), hoursPerDay: perDay });
      const old = allTasks().filter((t) => t.auto && !t.done).map((t) => t.id);
      if (old.length) removeTasks(old);
      savePlan({
        hoursPerDay: perDay, phases: result.phases,
        tasks: Object.fromEntries(result.tasks.map((t, i) => [newId(i), { ...t, auto: true, done: false, order: i }]))
      });
      cursor = dayText();
      view = "week";
      closeSheet(() => {
        renderPlan();
        openSheet("Your plan is ready",
          el("p", { text: result.tasks.length + " tasks over " + result.days + " study days." }),
          result.missedOut
            ? el("p", { class: "status-msg error", text: "It will not fit: " + result.missedOut + " new topics are left out. Add hours, pick a longer plan, or make the short plan." })
            : muted("Everything fits."),
          ...result.phases.map((p) => muted(p.name + ": " + niceDay(p.from) + " to " + niceDay(p.to))));
      });
    })));
}

// ---------- the views ----------

function monthView(root, plan) {
  const first = cursor.slice(0, 8) + "01";
  const start = addDays(first, -weekday(first));
  const exams = new Map(getExams().filter((e) => e.date).map((e) => [e.date, e.name]));
  const due = new Map();
  for (const t of getTopics()) {
    const d = dueDay(t);
    if (d) due.set(d, (due.get(d) || 0) + 1);
  }
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  root.append(el("div", { class: "cal" },
    ...DAYS.map((d) => el("small", { class: "dow", text: d })),
    ...cells.map((day) => {
      const tasks = tasksOn(day, plan);
      const open = button("cell" + (day.slice(0, 7) !== first.slice(0, 7) ? " other" : "") + (day === dayText() ? " today" : "")
        + (isRest(day, plan) ? " rest" : ""), undefined, () => { cursor = day; view = "day"; renderPlan(); },
      { "aria-label": niceDay(day) + ", " + tasks.length + " tasks" });
      open.append(el("small", { text: String(Number(day.slice(8))) }),
        tasks.length ? el("span", { class: "pip tasks", text: tasks.length }) : "",
        due.has(day) ? el("span", { class: "pip due", text: due.get(day) }) : "",
        exams.has(day) ? el("span", { class: "pip exam", text: "Exam" }) : "");
      return open;
    })),
  el("p", { class: "legend" }, el("span", {}, el("i", { class: "tasks" }), "Tasks"), el("span", {}, el("i", { class: "due" }), "Revision due")));
}

// Press and drag the handle to move a task to another day.
function dragHandle(task) {
  const handle = el("span", { class: "drag", "aria-hidden": "true", text: "\u283F" });
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const ghost = el("div", { class: "ghost", text: task.title });
    document.body.append(ghost);
    let over = null;
    const move = (e) => {
      ghost.style.left = e.clientX + "px";
      ghost.style.top = e.clientY + "px";
      over?.classList.remove("over");
      over = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-day]");
      over?.classList.add("over");
      if (e.clientY > window.innerHeight - 110) window.scrollBy(0, 12);
      if (e.clientY < 90) window.scrollBy(0, -12);
    };
    const end = (e) => {
      ghost.remove();
      over?.classList.remove("over");
      handle.removeEventListener("pointermove", move);
      if (e.type === "pointerup" && over && over.dataset.day !== task.day) {
        savePlan({ tasks: { [task.id]: { date: over.dataset.day } } });
      }
    };
    move(event);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  });
  return handle;
}

function weekView(root, plan) {
  const start = addDays(cursor, -weekday(cursor));
  for (let i = 0; i < 7; i += 1) {
    const day = addDays(start, i);
    const tasks = tasksOn(day, plan);
    const node = box(null,
      el("div", { class: "item" },
        button("row-name strong", niceDay(day) + (day === dayText() ? " (today)" : "") + (isRest(day, plan) ? ", rest" : ""),
          () => { cursor = day; view = "day"; renderPlan(); }),
        button("link-btn", "+ Task", () => editTask(null, { date: day }))),
      ...tasks.map((t) => taskRow(t, t.repeat ? null : dragHandle(t))));
    node.dataset.day = day;
    root.append(node);
  }
  root.append(row(btn("Copy last week's tasks here", () => {
    const patch = {};
    for (let i = 0; i < 7; i += 1) {
      for (const t of tasksOn(addDays(start, i - 7), plan)) {
        if (t.repeat || t.auto) continue;
        const { id, day, isDone, done, doneDay, ...rest } = t;
        patch[newId(Object.keys(patch).length)] = { ...rest, date: addDays(start, i), done: false };
      }
    }
    if (!Object.keys(patch).length) return toast("Last week has no tasks of your own.");
    savePlan({ tasks: patch });
    toast(Object.keys(patch).length + " tasks copied.");
  })));
}

function clashes(items) {
  const out = [];
  const sorted = items.filter((x) => x.from < x.to).sort((a, b) => a.from - b.from);
  sorted.forEach((a, i) => sorted.slice(i + 1).forEach((b) => {
    if (b.from < a.to && !(a.kind === "study" && b.kind === "task") && !(a.kind === "task" && b.kind === "study")) {
      out.push(a.title + " and " + b.title);
    }
  }));
  return out;
}

function dayView(root, plan) {
  const tasks = tasksOn(cursor, plan);
  const blocks = (key, kind) => plan[key].filter((b) => b.dow === weekday(cursor))
    .map((b) => ({ title: b.title, from: minutes(b.start), to: minutes(b.end), kind }));
  const timed = [
    ...blocks("timetable", "study"), ...blocks("busy", "busy"),
    ...tasks.filter((t) => t.start).map((t) => ({ title: t.title, from: minutes(t.start), to: minutes(t.start) + (t.min || 45), kind: "task", task: t }))
  ].sort((a, b) => a.from - b.from);
  const bad = clashes(timed);
  const exam = getExams().find((e) => e.date === cursor);
  root.append(...[
    exam ? el("p", { class: "note", text: "Exam day: " + exam.name }) : null,
    bad.length ? el("p", { class: "status-msg error", text: "Clash: " + bad.join("; ") }) : null,
    box("Any time", ...tasks.filter((t) => !t.start).map((t) => taskRow(t)),
      row(btn("+ Task", () => editTask(null, { date: cursor })))),
    el("div", { class: "hours" }, ...Array.from({ length: 19 }, (_, i) => i + 5).map((h) => {
      const here = timed.filter((x) => Math.floor(Math.min(23, Math.max(5, x.from / 60))) === h);
      return el("div", { class: "hour" },
        button("hour-label", clockText(h * 60), () => editTask(null, { date: cursor, start: clockText(h * 60) }), { "aria-label": "Add a task at " + clockText(h * 60) }),
        el("div", {}, ...here.map((x) => (x.task ? taskRow(x.task)
          : el("p", { class: "block " + x.kind, text: x.title + " (" + clockText(x.from) + " to " + clockText(x.to) + ")" })))));
    }))
  ].filter(Boolean));
}

function todoView(root, plan) {
  const own = allTasks(plan).filter((t) => !t.auto);
  const open = own.filter((t) => t.repeat || !t.done).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const done = own.filter((t) => !t.repeat && t.done).sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 20);
  const line = (t) => {
    const day = t.repeat ? nextOccurrence(t) : t.date;
    return el("div", {}, taskRow({ ...t, day, isDone: t.repeat ? Boolean(t.doneOn?.[day]) : Boolean(t.done) }),
      el("small", { class: "muted", text: day ? niceDay(day) : "No date" }));
  };
  root.append(box("To do", ...open.map(line), open.length ? null : muted("Nothing to do yet."),
    row(btn("+ Task", () => editTask(null)))),
  done.length ? el("details", { class: "box" }, el("summary", { text: "Done" }), ...done.map(line)) : "");
}

function nextOccurrence(t) {
  for (let i = 0; i < 8; i += 1) {
    const day = addDays(dayText(), i);
    if (occurs(t, day)) return day;
  }
  return t.date;
}

export function renderPlan() {
  const root = $("tab-plan");
  if (typing(root)) return;
  const plan = getPlan();
  const status = planStatus(plan);
  const step = (n) => {
    if (view === "month") {
      const d = new Date(cursor.slice(0, 8) + "01T00:00");
      d.setMonth(d.getMonth() + n);
      cursor = dayText(d);
    } else cursor = addDays(cursor, n * (view === "week" ? 7 : 1));
    renderPlan();
  };
  const title = view === "month" ? new Date(cursor + "T00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" })
    : view === "week" ? "Week of " + niceDay(addDays(cursor, -weekday(cursor))) : niceDay(cursor);
  root.replaceChildren(...[
    chips([["month", "Month"], ["week", "Week"], ["day", "Day"], ["todo", "To-do"]], view, (v) => { view = v; renderPlan(); }),
    status ? el("p", { class: "note", text: status.text + (status.finish ? ". At your speed you finish around " + niceDay(status.finish) + "." : ".") }) : null,
    status && status.behind ? row(btn("Re-plan from today", replan, "btn-primary")) : null,
    view === "todo" ? null : el("div", { class: "nav-row" },
      button("icon-btn", "\u2039", () => step(-1), { "aria-label": "Earlier" }),
      el("h3", { text: title }),
      button("icon-btn", "\u203A", () => step(1), { "aria-label": "Later" }),
      button("link-btn", "Today", () => { cursor = dayText(); renderPlan(); }))
  ].filter(Boolean));
  ({ month: monthView, week: weekView, day: dayView, todo: todoView })[view](root, plan);
  root.append(row(btn("+ Add task", () => editTask(null, view === "day" ? { date: cursor } : {})),
    btn("Make a study plan", makePlan, "btn-primary"),
    btn("Timetable, rest days, goals", editRoutine)));
}

export function openMakePlan() {
  makePlan();
}
// END OF FILE: planner.js
