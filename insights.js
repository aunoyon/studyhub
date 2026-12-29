// insights.js - the Progress screen: charts, readiness, weak areas, badges, reports
// Charts use one colour, start at zero, and show a value when you tap a bar.
import { $, el, button, toast, dayText } from "./ui.js";
import {
  getTopics, getSubjects, getExams, getSettings, getEntries, getPlan, savePlan, addDays
} from "./study-data.js";
import { saveSettings } from "./settings.js";
import {
  box, muted, row, btn, chips, area, input, field, hm, niceDay, daysBetween, streak, minutesByDay, progressOf,
  examProgress, meterBar, openPage, typing, dueDay
} from "./study.js";
import { topicRow } from "./topic.js";
import { planStatus } from "./planner.js";
import { neglected } from "./today.js";

let shown = ""; // which exam, "" = all
let unit = "day"; // hours chart

const sum = (list) => list.reduce((a, b) => a + b, 0);
const percent = (part) => Math.round(part * 100) + "%";
const weekStart = (day) => addDays(day, -new Date(day + "T00:00").getDay());
const monthStart = (back) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - back);
  return dayText(d);
};

// ---------- charts ----------

function bars(points, long, short) {
  const max = Math.max(1, ...points.map((p) => p[1]));
  const note = el("p", { class: "muted chart-note", "aria-live": "polite", text: "Tap a bar to see its value." });
  const chart = el("div", { class: "chart" }, ...points.map(([label, value, name]) => {
    const bar = el("span", { class: "bar" });
    bar.style.height = (value / max) * 100 + "%";
    const col = button("col", undefined, () => { note.textContent = name + ": " + long(value); },
      { "aria-label": name + ": " + long(value), title: name + ": " + long(value) });
    col.append(
      el("small", { class: "val", text: value && (points.length <= 8 || value === max) ? short(value) : "" }),
      el("span", { class: "plot" }, bar),
      el("small", { class: "axis", text: label }));
    return col;
  }));
  return el("div", {}, chart, note);
}

const across = (label, part, value) => el("div", { class: "across" },
  el("span", { text: label }), meterBar(part), el("small", { text: value }));

function heat(byDay) {
  const today = dayText();
  const note = el("p", { class: "muted chart-note", "aria-live": "polite", text: "Darker means more study. Tap a day." });
  const grid = el("div", { class: "heat", onclick: (e) => { if (e.target.title) note.textContent = e.target.title; } });
  for (let day = addDays(weekStart(today), -77); day <= today; day = addDays(day, 1)) {
    const m = byDay[day];
    const level = m === undefined ? 0 : m >= 240 ? 4 : m >= 120 ? 3 : m >= 30 ? 2 : 1;
    grid.append(el("span", { class: "h" + level, title: niceDay(day) + ": " + (m === undefined ? "no study" : hm(m)) }));
  }
  return el("div", {}, grid, note);
}

function hoursChart(byDay) {
  const today = dayText();
  const total = (from, to) => sum(Object.entries(byDay).filter(([d]) => d >= from && d <= to).map(([, m]) => m));
  let points;
  if (unit === "day") {
    points = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13))
      .map((d) => [String(Number(d.slice(8))), byDay[d] || 0, niceDay(d)]);
  } else if (unit === "week") {
    points = Array.from({ length: 8 }, (_, i) => addDays(weekStart(today), (i - 7) * 7))
      .map((d) => [String(Number(d.slice(8))) + "/" + Number(d.slice(5, 7)), total(d, addDays(d, 6)), "Week of " + niceDay(d)]);
  } else {
    points = Array.from({ length: 6 }, (_, i) => monthStart(5 - i)).map((d) => {
      const name = new Date(d + "T00:00").toLocaleDateString("en-GB", { month: "short" });
      return [name, total(d, d.slice(0, 8) + "31"), name];
    });
  }
  return bars(points, hm, (m) => (m / 60).toFixed(1) + "h");
}

// ---------- numbers ----------

export function readiness(exam) {
  const today = dayText();
  const topics = getTopics(exam).filter((t) => !t.info.skip);
  if (!topics.length) return 0;
  const covered = examProgress(exam);
  const fresh = topics.filter((t) => t.stage && dueDay(t) >= today).length / topics.length;
  const ids = new Set(topics.map((t) => t.id));
  const scores = getEntries(addDays(today, -60), today)
    .filter((e) => e.type === "score" && e.total > 0 && ids.has(e.topic))
    .map((e) => Math.min(1, e.score / e.total));
  const test = scores.length ? sum(scores) / scores.length : covered;
  return 0.6 * covered + 0.25 * fresh + 0.15 * test;
}

function finishedBetween(topics, from, to) {
  return topics.filter((t) => t.info.fin && t.info.fin >= from && t.info.fin <= to).length;
}

// First reading at the speed of the last four weeks.
function finishDate(topics) {
  const today = dayText();
  const speed = finishedBetween(topics, addDays(today, -27), today) / 28;
  const left = topics.filter((t) => t.stage < 2 && !t.info.skip).length;
  return left && speed ? addDays(today, Math.ceil(left / speed)) : "";
}

function badges(topics) {
  const out = [];
  for (const exam of getExams()) {
    const p = examProgress(exam.id);
    for (const mark of [25, 50, 75, 100]) if (p * 100 >= mark) out.push(exam.name + " " + mark + "%");
  }
  const days = streak();
  for (const n of [7, 30, 100]) if (days >= n) out.push(n + " day streak");
  const hours = sum(Object.values(minutesByDay())) / 60;
  for (const n of [10, 50, 100, 500]) if (hours >= n) out.push(n + " study hours");
  const rewards = getSettings().rewards || {};
  const earned = getSubjects().filter((s) => {
    const list = topics.filter((t) => t.subjectId === s.id && !t.info.skip);
    return rewards[s.id] && list.length && list.every((t) => t.stage === 4);
  }).map((s) => "Reward earned: " + rewards[s.id] + " (" + s.name + ")");
  return [...out, ...earned];
}

// ---------- the screen ----------

export function renderProgress() {
  const root = $("tab-progress");
  if (typing(root)) return;
  const today = dayText();
  const all = getTopics();
  const exams = getExams().filter((e) => all.some((t) => t.exam === e.id));
  if (!exams.some((e) => e.id === shown)) shown = "";
  const topics = shown ? all.filter((t) => t.exam === shown) : all;
  const ids = new Map(topics.map((t) => [t.id, t]));
  const entries = getEntries().filter((e) => !shown || ids.has(e.topic));
  const byDay = {};
  for (const e of entries) {
    const d = dayText(new Date(e.t));
    byDay[d] = (byDay[d] || 0) + (Number(e.min) || 0);
  }
  const started = topics.filter((t) => t.stage > 0).length;
  const finish = finishDate(topics);
  const plan = planStatus();

  const examCards = (shown ? exams.filter((e) => e.id === shown) : exams).map((e) => {
    const p = examProgress(e.id);
    const left = e.date >= today && e.date ? daysBetween(today, e.date) + " days left" : "";
    return box(e.name,
      across("Covered, by marks", p, percent(p)),
      across("Readiness", readiness(e.id), percent(readiness(e.id))),
      left ? muted(left) : null);
  });

  const subjects = getSubjects(shown || undefined)
    .map((s) => ({ s, list: topics.filter((t) => t.subjectId === s.id) }))
    .filter((x) => x.list.length)
    .map((x) => ({ ...x, p: progressOf(x.list) }))
    .sort((a, b) => b.p - a.p);

  const monthAgo = addDays(today, -29);
  const perSubject = new Map();
  for (const e of entries) {
    const t = ids.get(e.topic) || all.find((x) => x.id === e.topic);
    if (t && e.min && dayText(new Date(e.t)) >= monthAgo) perSubject.set(t.subjectName, (perSubject.get(t.subjectName) || 0) + e.min);
  }
  const busiest = Math.max(1, ...perSubject.values());

  const weeks = Array.from({ length: 8 }, (_, i) => addDays(weekStart(today), (i - 7) * 7))
    .map((d) => [Number(d.slice(8)) + "/" + Number(d.slice(5, 7)), finishedBetween(topics, d, addDays(d, 6)), "Week of " + niceDay(d)]);

  const thisWeek = weekStart(today);
  const lastWeek = addDays(thisWeek, -7);
  const weekSums = (from) => {
    const to = addDays(from, 6);
    const list = entries.filter((e) => {
      const d = dayText(new Date(e.t));
      return d >= from && d <= to;
    });
    return [hm(sum(list.map((e) => e.min || 0))), list.filter((e) => e.type === "revise").length, finishedBetween(topics, from, to)];
  };
  const [now, before] = [weekSums(thisWeek), weekSums(lastWeek)];

  const times = { "Morning": 0, "Afternoon": 0, "Evening": 0, "Night": 0 };
  for (const e of entries) {
    const h = new Date(e.t).getHours();
    times[h >= 5 && h < 12 ? "Morning" : h >= 12 && h < 17 ? "Afternoon" : h >= 17 && h < 21 ? "Evening" : "Night"] += e.min || 0;
  }
  const best = Object.entries(times).sort((a, b) => b[1] - a[1])[0];

  const lowScores = new Set(entries.filter((e) => e.type === "score" && e.total && e.score / e.total < 0.5).map((e) => e.topic));
  const weak = topics.filter((t) => !t.info.skip && (t.info.weak || (t.stage && t.info.rating <= 2) || lowScores.has(t.id)));
  const fading = topics.map((t) => ({ ...t, due: dueDay(t) })).filter((t) => t.due && t.due < addDays(today, -7))
    .sort((a, b) => a.due.localeCompare(b.due));
  const lazy = neglected().filter((s) => !shown || s.exam === shown);
  const got = badges(all);

  root.replaceChildren(...[
    exams.length > 1 ? chips([["", "All"], ...exams.map((e) => [e.id, e.name])], shown, (v) => { shown = v; renderProgress(); }) : null,
    el("div", { class: "counts" },
      el("div", { class: "count" }, el("b", { text: started + "/" + topics.length }), el("small", { text: "topics started" })),
      el("div", { class: "count" }, el("b", { text: streak() }), el("small", { text: "day streak" })),
      el("div", { class: "count" }, el("b", { text: (sum(Object.values(byDay)) / 60).toFixed(0) }), el("small", { text: "hours in all" }))),
    plan ? el("p", { class: "note", text: "Plan: " + plan.text + "." + (plan.finish ? " Ends around " + niceDay(plan.finish) + " at your speed." : "") }) : null,
    finish ? el("p", { class: "note", text: "At your speed of the last four weeks, the first reading finishes around " + niceDay(finish) + "." }) : null,
    ...examCards,
    muted("Readiness is a rough guide: 60% topics covered, 25% covered topics not overdue, 15% test scores of the last 60 days."),
    box("Study hours", chips([["day", "Days"], ["week", "Weeks"], ["month", "Months"]], unit, (v) => { unit = v; renderProgress(); }), hoursChart(byDay)),
    box("This week and last week",
      el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "" }), el("th", { text: "This" }), el("th", { text: "Last" }))),
        el("tbody", {}, ...["Time", "Revisions", "Topics finished"].map((label, i) =>
          el("tr", {}, el("th", { text: label }), el("td", { text: now[i] }), el("td", { text: before[i] })))))),
    box("Study days, last 12 weeks", heat(byDay)),
    box("Topics finished each week", bars(weeks, (n) => n + " topics", String)),
    box("Time by subject, last 30 days",
      perSubject.size ? null : muted("Use the timer or add minutes in the diary to see this."),
      ...[...perSubject].sort((a, b) => b[1] - a[1]).map(([name, m]) => across(name, m / busiest, hm(m)))),
    box("Subjects, strongest to weakest", ...subjects.map((x) => across(x.s.name, x.p, percent(x.p)))),
    best[1] ? el("p", { class: "note", text: "You study most in the " + best[0].toLowerCase() + " (" + hm(best[1]) + " in all)." }) : null,
    weak.length ? box("Weak areas (" + weak.length + ")", ...weak.slice(0, 10).map((t) => topicRow(t))) : null,
    fading.length ? box("You may be forgetting (" + fading.length + ")", ...fading.slice(0, 8).map((t) => topicRow(t))) : null,
    lazy.length ? box("Neglected for 10 days or more", muted(lazy.map((s) => s.name).join(", "))) : null,
    box("Badges and rewards",
      got.length ? el("div", { class: "chips" }, ...got.map((text) => el("span", { class: "badge-chip", text })))
        : muted("Your first badge comes at 25% of an exam or a 7 day streak.")),
    row(btn("Weekly report", () => openReport("week"), "btn-primary"), btn("Monthly report", () => openReport("month")),
      btn("Share as picture", sharePicture))
  ].filter(Boolean));
}

// ---------- reports ----------

export function openReport(kind) {
  let back = 0;
  openPage(kind === "week" ? "Weekly report" : "Monthly report", (page) => {
    const today = dayText();
    const start = kind === "week" ? addDays(weekStart(today), -7 * back) : monthStart(back);
    const end = kind === "week" ? addDays(start, 6) : addDays(monthStart(back - 1), -1);
    const entries = getEntries(start, end);
    const topics = getTopics();
    const names = new Map(topics.map((t) => [t.id, t]));
    const studied = [...new Set(entries.map((e) => e.topic).filter((id) => names.has(id)))];
    const scores = entries.filter((e) => e.type === "score");
    const tasks = Object.values(getPlan().tasks).filter((t) => t && !t.repeat && t.date >= start && t.date <= end);
    const key = kind + "_" + start;
    const reviews = getSettings().reviews || {};
    const lines = [
      ["Time studied", hm(sum(entries.map((e) => e.min || 0)))],
      ["Days studied", new Set(entries.map((e) => dayText(new Date(e.t)))).size + " of " + (daysBetween(start, end) + 1)],
      ["Topics studied", studied.length],
      ["Revisions", entries.filter((e) => e.type === "revise").length],
      ["Topics finished", finishedBetween(topics, start, end)],
      ["Planned tasks done", tasks.filter((t) => t.done).length + " of " + tasks.length]
    ];
    return [
      el("div", { class: "nav-row no-print" },
        button("icon-btn", "\u2039", () => { back += 1; page.draw(); }, { "aria-label": "Earlier" }),
        el("h3", { text: niceDay(start) + " to " + niceDay(end) }),
        button("icon-btn", "\u203A", () => { back = Math.max(0, back - 1); page.draw(); }, { "aria-label": "Later" })),
      el("h3", { class: "print-only", text: (kind === "week" ? "Week: " : "Month: ") + niceDay(start) + " to " + niceDay(end) }),
      el("table", {}, el("tbody", {}, ...lines.map(([label, value]) =>
        el("tr", {}, el("th", { text: label }), el("td", { text: value }))))),
      studied.length ? box("Topics", el("p", { text: studied.map((id) => names.get(id).name).join(", ") })) : null,
      scores.length ? box("Test scores", ...scores.map((e) => muted((names.get(e.topic)?.name || "Test") + ": " + e.score + " of " + e.total))) : null,
      box(kind === "week" ? "Review: what went well, what did not, next week's focus" : "Look back: what worked this month?",
        area(reviews[key], "Write here", (v) => saveSettings({ reviews: { [key]: v } }), 6)),
      kind === "week" ? field("Goal for next week (hours)", input("number", getPlan().goals.week || "", "Hours",
        (v) => savePlan({ goals: { week: Number(v) || 0 } }))) : null,
      row(button("btn btn-primary no-print", "Print or save as PDF", () => window.print()))
    ];
  }).node.classList.add("print");
}

// ---------- a picture to share ----------

function sharePicture() {
  const look = getComputedStyle(document.documentElement);
  const color = (name) => look.getPropertyValue(name).trim();
  const canvas = el("canvas", {});
  canvas.width = 1080;
  canvas.height = 1350;
  const g = canvas.getContext("2d");
  const text = (value, x, y, size, ink = "--ink", weight = 400) => {
    g.font = weight + " " + size + "px 'Hind Siliguri', sans-serif";
    g.fillStyle = color(ink);
    g.fillText(String(value), x, y, 920);
  };
  g.fillStyle = color("--paper");
  g.fillRect(0, 0, 1080, 1350);
  text("My study progress", 80, 140, 72, "--ink", 600);
  text(niceDay(dayText()), 80, 200, 36, "--muted");
  const topics = getTopics();
  let y = 320;
  for (const exam of getExams().filter((e) => topics.some((t) => t.exam === e.id)).slice(0, 5)) {
    const p = examProgress(exam.id);
    text(exam.name + "  " + percent(p), 80, y, 46, "--ink", 600);
    g.fillStyle = color("--line");
    g.fillRect(80, y + 24, 920, 34);
    g.fillStyle = color("--brand");
    g.fillRect(80, y + 24, 920 * p, 34);
    y += 150;
  }
  const week = minutesByDay(weekStart(dayText()), dayText());
  text(streak() + " day streak", 80, y + 40, 52, "--brand", 600);
  text(hm(sum(Object.values(week))) + " this week", 80, y + 115, 46);
  text(topics.filter((t) => t.stage > 0).length + " of " + topics.length + " topics started", 80, y + 185, 46);

  canvas.toBlob(async (blob) => {
    if (!blob) return toast("Could not make the picture.", { error: true });
    const file = new File([blob], "study-progress.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch(() => {});
      return;
    }
    el("a", { href: URL.createObjectURL(blob), download: file.name }).click();
    toast("Picture saved to your downloads.");
  }, "image/png");
}
// END OF FILE: insights.js
