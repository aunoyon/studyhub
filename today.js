// today.js - the first screen: your goal, streak, exams, and what to do now
import { $, el, button, openSheet, closeSheet, dayText } from "./ui.js";
import { getTopics, getSubjects, getExams, getPlan, getSettings, getEntries, addDays } from "./study-data.js";
import { saveSettings } from "./settings.js";
import {
  box, muted, row, btn, chips, area, hm, daysBetween, streak, minutesByDay, dueTopics, ratingButtons, typing, weight, isRest
} from "./study.js";
import { topicRow, rate, openFinder, openExams, openTopic } from "./topic.js";
import { startSession, openDiary, openFocus, runningSession, checkInBox } from "./session.js";
import { openRevise, surprise, lateText } from "./revise.js";
import { tasksOn, taskRow, moveMissed, missed, replan } from "./planner.js";

let spare = 0; // "I have ... minutes"

const NS = "http://www.w3.org/2000/svg";
function ring(part, label) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 80 80");
  svg.setAttribute("class", "ring");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  for (const [name, share] of [["ring-back", 1], ["ring-fill", Math.min(1, part)]]) {
    if (!share) continue; // nothing studied yet: no dot
    const c = document.createElementNS(NS, "circle");
    for (const [k, v] of Object.entries({ cx: 40, cy: 40, r: 33, class: name })) c.setAttribute(k, v);
    c.setAttribute("stroke-dasharray", share * 207.35 + " 207.35");
    svg.append(c);
  }
  return svg;
}

const startRow = (t, note) => topicRow(t,
  note ? el("small", { class: "late", text: note }) : null,
  btn("Start", () => startSession(t.id)));

function editWhy(current) {
  const text = area(current, "I study because...", null, 3);
  openSheet("Why I study", el("div", { class: "sheet-form" }, text,
    button("btn btn-primary", "Save", () => {
      saveSettings({ why: text.value.trim().slice(0, 300) });
      closeSheet();
    })));
}

// A tiny job for a day with no energy.
function fiveMinutes() {
  const topics = getTopics().filter((t) => !t.info.skip);
  const jobs = [
    ...topics.filter((t) => t.info.key).map((t) => ["Read your key points: " + t.name, t.id]),
    ...topics.filter((t) => t.info.doubt).map((t) => ["Try to solve a doubt: " + t.info.doubt, t.id]),
    ...topics.filter((t) => t.stage === 0).slice(0, 5).map((t) => ["Just open and skim: " + t.name, t.id])
  ];
  if (!jobs.length) return;
  const [text, id] = jobs[Math.floor(Math.random() * jobs.length)];
  openSheet("Only five minutes", el("p", { text }), row(
    button("btn btn-primary", "Do it", () => closeSheet(() => openTopic(id))),
    button("btn", "Another one", fiveMinutes)));
}

// Due revisions first, then new topics, as many as fit.
function fits(min, due) {
  const fresh = getTopics().filter((t) => t.stage === 0 && !t.info.skip).sort((a, b) => weight(b) - weight(a));
  const out = [];
  let left = min;
  for (const [list, part, label] of [[due, 0.4, "revise"], [fresh, 1, "new"]]) {
    for (const t of list) {
      const need = Math.max(5, Math.round((Number(t.info.est) || 40) * part));
      if (need > left || out.length >= 4) continue;
      out.push([t, label + ", " + need + " min"]);
      left -= need;
    }
  }
  return out;
}

// Subjects you began but have not touched for 10 days.
export function neglected() {
  const limit = addDays(dayText(), -10);
  const topics = getTopics();
  return getSubjects().filter((s) => {
    const list = topics.filter((t) => t.subjectId === s.id && !t.info.skip);
    const last = list.map((t) => t.last).filter(Boolean).sort().pop();
    return last && last < limit && list.some((t) => t.stage < 4);
  });
}

function nowNext(tasks) {
  const now = new Date();
  const at = now.getHours() * 60 + now.getMinutes();
  const timed = tasks.filter((t) => t.start && !t.isDone).map((t) => {
    const from = Number(t.start.slice(0, 2)) * 60 + Number(t.start.slice(3, 5));
    return { ...t, from, to: from + (t.min || 45) };
  });
  const current = timed.find((t) => t.from <= at && at < t.to);
  const next = timed.find((t) => t.from > at);
  if (!current && !next) return null;
  return el("p", { class: "note" }, [
    current ? "Now: " + current.title + ". " : "",
    next ? "Next at " + next.start + ": " + next.title + "." : ""
  ].join(""));
}

export function renderToday() {
  const root = $("tab-today");
  if (typing(root)) return;
  moveMissed();
  const today = dayText();
  const settings = getSettings();
  const plan = getPlan();
  const byDay = minutesByDay(addDays(today, -40), today);
  const mins = byDay[today] || 0;
  const goal = (Number(plan.hoursPerDay) || 4) * 60;
  const since = (from) => Object.entries(byDay).reduce((sum, [d, m]) => sum + (d >= from ? m : 0), 0);
  const weekStart = addDays(today, -new Date().getDay());
  const run = streak();
  const exams = getExams().filter((e) => e.date && e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const tasks = tasksOn(today, plan);
  const due = dueTopics();
  const running = runningSession();
  const behind = missed(plan).length;
  const fresh = getTopics().filter((t) => t.stage === 0 && !t.info.skip).sort((a, b) => weight(b) - weight(a));
  const lazy = neglected();
  const topics = getTopics();
  const started = topics.filter((t) => t.stage > 0).length;

  root.replaceChildren(...[
    button("why", settings.why || "Write why you study. It will greet you here.", () => editWhy(settings.why || "")),
    exams.length
      ? el("div", { class: "counts" }, ...exams.slice(0, 3).map((e) => el("div", { class: "count" },
        el("b", { text: daysBetween(today, e.date) }), el("small", { text: "days to " + e.name }))))
      : button("link-btn", "Add your exam dates to see a countdown", openExams),
    el("section", { class: "box goal" },
      ring(mins / goal, hm(mins) + " of " + hm(goal) + " today"),
      el("div", {},
        el("p", { class: "big", text: hm(mins) + " of " + hm(goal) }),
        muted(run + (run === 1 ? " day streak" : " days in a row") + (isRest(today, plan) ? ", rest day today" : "")),
        muted([
          plan.goals.week ? "Week: " + hm(since(weekStart)) + " of " + plan.goals.week + " h" : "",
          plan.goals.month ? "Month: " + hm(since(today.slice(0, 8) + "01")) + " of " + plan.goals.month + " h" : "",
          started + " of " + topics.length + " topics started"
        ].filter(Boolean).join(". ")))),
    running ? button("btn btn-primary btn-wide", "Back to your timer: " + running.name, openFocus) : null,
    nowNext(tasks),
    behind ? el("div", { class: "box due" }, el("p", { text: behind + " planned tasks were missed." }), row(btn("Re-plan from today", replan))) : null,
    tasks.length ? box("Today's plan", ...tasks.map((t) => taskRow(t))) : null,
    due.length ? box("Revise now (" + due.length + ")",
      ...due.slice(0, 5).map((t) => el("div", { class: "stack" },
        topicRow(t, el("small", { class: "late", text: lateText(t.due) })),
        ratingButtons((r) => rate(t.id, r)))),
      row(btn(due.length > 5 ? "See all " + due.length : "Open revision", openRevise, "btn-primary"))) : null,
    !tasks.length && fresh.length ? box("Study next", ...fresh.slice(0, 3).map((t) => startRow(t))) : null,
    box("I have some time",
      chips([[15, "15 min"], [30, "30 min"], [60, "1 hour"]], spare, (v) => { spare = spare === v ? 0 : v; renderToday(); }),
      ...(spare ? fits(spare, due).map(([t, note]) => startRow(t, note)) : []),
      row(btn("Just 5 minutes", fiveMinutes), btn("Surprise me", () => surprise()))),
    lazy.length ? el("p", { class: "note", text: "Not touched for 10 days: " + lazy.map((s) => s.name).join(", ") }) : null,
    checkInBox(),
    row(btn("Revise", openRevise), btn("Study diary", openDiary), btn("Find topics", () => openFinder()),
      btn("Doubt list", () => openFinder("doubt")))
  ].filter(Boolean));
}
// END OF FILE: today.js
