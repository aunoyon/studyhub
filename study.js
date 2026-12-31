// study.js - pieces shared by the study screens: full pages, chips, names and sums
import { el, button, openLayer, closeLayer, dayText, colorOf } from "./ui.js";
import { getTopics, getSubjects, getEntries, getPlan, getSettings, onStudyChange, addDays } from "./study-data.js";

export const RATINGS = ["Again", "Hard", "Good", "Easy"];
const STAGES = ["Not started", "Reading", "Understood", "Revised", "Mastered"];
export const stageName = (n) => getSettings().stages?.[n]?.n || STAGES[n];
export const stageNames = () => STAGES.map((_, n) => stageName(n));

export const daysBetween = (a, b) => Math.round((new Date(b + "T00:00") - new Date(a + "T00:00")) / 86400000);
export const niceDay = (day) => (day
  ? new Date(day + "T00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
  : "");
export function hm(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? h + " h" + (m ? " " + m + " min" : "") : m + " min";
}
export const isRest = (day, plan = getPlan()) =>
  plan.restDays.includes(new Date(day + "T00:00").getDay()) || plan.holidays.includes(day);

// ---------- small building blocks ----------

export const box = (title, ...content) =>
  el("section", { class: "box" }, title ? el("h3", { text: title }) : null, ...content);
export const muted = (text) => el("p", { class: "muted", text });
export const row = (...content) => el("div", { class: "btn-row" }, ...content);
export const field = (label, control) =>
  el("label", { class: "field" }, el("span", { class: "field-label", text: label }), control);
export const btn = (text, onclick, kind = "") => button("btn btn-small " + kind, text, onclick);

export function chips(options, value, onPick) {
  return el("div", { class: "chips", role: "group" }, ...options.map(([v, label]) =>
    button("chip" + (v === value ? " on" : ""), label, () => onPick(v), { "aria-pressed": String(v === value) })));
}

export function select(options, value, onPick, label) {
  const node = el("select", {
    class: "input", "aria-label": label,
    onchange: () => {
      node.blur(); // so the screen can redraw
      onPick(node.value);
    }
  }, ...options.map(([v, text]) => el("option", { value: v, text })));
  node.value = value;
  return node;
}

export function input(type, value, label, onchange) {
  const node = el("input", { class: "input", type, "aria-label": label, placeholder: label });
  node.value = value ?? "";
  if (onchange) node.addEventListener("change", () => onchange(node.value.trim()));
  return node;
}

export function area(value, label, onchange, rows = 3) {
  const node = el("textarea", { class: "input", rows, "aria-label": label, placeholder: label });
  node.value = value || "";
  if (onchange) node.addEventListener("change", () => onchange(node.value));
  return node;
}

export function check(label, checked, onchange) {
  const node = el("input", { type: "checkbox", onchange: () => onchange(node.checked) });
  node.checked = Boolean(checked);
  return el("label", { class: "check" }, node, el("span", { text: label }));
}

export const ratingButtons = (pick) => el("div", { class: "ratings" },
  ...RATINGS.map((name, i) => button("rate r" + (i + 1), name, () => pick(i + 1))));

export function subjectDot(subject) {
  const dot = el("span", { class: "dot", "data-color": colorOf(subject.id), text: subject.icon || "", "aria-hidden": "true" });
  if (subject.color) dot.style.setProperty("--spine", subject.color);
  return dot;
}

export function meterBar(part, color) {
  const bar = el("span");
  bar.style.width = Math.round(part * 100) + "%";
  if (color) bar.style.background = color;
  return el("span", { class: "track" }, bar);
}

// ---------- full pages on top (the phone's Back button closes them) ----------

const pages = [];

export const typing = (node) => {
  const at = document.activeElement;
  return Boolean(at) && node.contains(at) && /^(TEXTAREA|SELECT|INPUT)$/.test(at.tagName) && at.type !== "checkbox";
};

export function openPage(title, draw, { live = true } = {}) {
  const body = el("div", { class: "page-body" });
  const node = el("div", { class: "page", role: "dialog", "aria-label": title },
    el("div", { class: "page-bar" },
      button("icon-btn", "\u2190", () => closeLayer(), { "aria-label": "Back" }),
      el("h2", { text: title })),
    body);
  const page = { node, body, live, onClose: null };
  page.draw = () => {
    const top = body.scrollTop;
    body.replaceChildren(...[draw(page)].flat().filter(Boolean));
    body.scrollTop = top;
  };
  document.body.append(node);
  pages.push(page);
  openLayer(() => {
    node.remove();
    pages.splice(pages.indexOf(page), 1);
    if (page.onClose) page.onClose();
  });
  page.draw();
  return page;
}

onStudyChange(() => pages.forEach((page) => {
  if (page.live && !typing(page.node)) page.draw();
}));

// The priority badge of a starred topic.
export const starBadge = (t) => (t.stars === undefined ? null
  : el("span", { class: "stars s" + t.stars, text: t.stars + "\u2605" }));

// ---------- sums ----------

export function dueDay(topic) {
  if (!topic.stage || topic.info.skip) return "";
  const { gaps } = getSettings();
  return topic.info.due
    || (topic.last ? addDays(topic.last, gaps[Math.min(topic.stage, gaps.length) - 1]) : dayText());
}

// How much a topic matters: its marks, and whether it is weak or a must. A starred
// topic counts double its expected marks, so 9★ and 7★ come before other subjects'
// broad headings.
export const weight = ({ info, subject, share, mixed }) =>
  (Number(info.marks) || (mixed ? 1 : share !== undefined ? share * 2 : subject.marks ? subject.marks / 6 : 1))
  + (info.weak ? 5 : 0) + (info.pri === 1 ? 3 : 0) + (info.diff === 3 ? 1 : 0);

export function dueTopics({ exam = "", weakOnly = false, lastMonth = false } = {}) {
  const today = dayText();
  return getTopics(exam || undefined)
    .map((t) => ({ ...t, due: dueDay(t) }))
    .filter((t) => t.due && t.due <= today && (!weakOnly || t.info.weak || t.info.mem || t.info.pri === 1))
    .sort((a, b) => (lastMonth ? weight(b) - weight(a) : 0) || a.due.localeCompare(b.due) || weight(b) - weight(a));
}

export function progressOf(topics) {
  let sum = 0;
  let all = 0;
  for (const t of topics) {
    if (t.info.skip) continue;
    const w = Number(t.info.marks) || (t.share ?? 1);
    sum += (w * t.stage) / 4;
    all += w;
  }
  return all ? sum / all : 0;
}

export function examProgress(exam) {
  const topics = getTopics(exam);
  let sum = 0;
  let all = 0;
  for (const subject of getSubjects(exam)) {
    const list = topics.filter((t) => t.subjectId === subject.id);
    if (!list.length) continue;
    const w = subject.marks || 1;
    sum += w * progressOf(list);
    all += w;
  }
  return all ? sum / all : 0;
}

export function minutesByDay(from, to) {
  const out = {};
  for (const e of getEntries(from, to)) {
    const day = dayText(new Date(e.t));
    out[day] = (out[day] || 0) + (Number(e.min) || 0);
  }
  return out;
}

// Days in a row with study. Rest days and holidays do not break it.
export function streak() {
  const days = minutesByDay();
  const plan = getPlan();
  let day = dayText();
  if (!(day in days)) day = addDays(day, -1); // today is not over yet
  let n = 0;
  for (let i = 0; i < 2000; i += 1, day = addDays(day, -1)) {
    if (day in days) n += 1;
    else if (!isRest(day, plan)) break;
  }
  return n;
}
// END OF FILE: study.js
