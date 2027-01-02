// usage.js - times the apps, and shows the Progress screen
// Saved in users/{uid}/meta/usage-YYYY-MM as { days: { date: { appId: {s, n, last} } } }
import { db, doc, collection, setDoc, onSnapshot, getDocsFromCache, increment } from "./firebase.js";
import { addLog } from "./app.js";
import { $, el, button, openSheet, closeSheet, toast, downloadFile } from "./ui.js";
import {
  dayKey, shiftDay, lastDays, lastMonths, seconds, totals, streaks, timeText, toCsv
} from "./stats.js";

const TICK = 30000;
const IDLE_MS = 5 * 60000; // after this long without a touch, the clock waits

let uid = null;
let stop = null;
let live = null; // the app being timed
let days = {};
let apps = [];
let range = 7; // days shown by the totals; 0 = all time
let chartBy = "days"; // "days" or "months"
let openApp = () => {};
let percentOf = () => undefined;

// ---------- the clock ----------

function record(user, appId, secs, opened) {
  const day = dayKey();
  const data = { s: increment(secs), n: increment(opened), last: Date.now() };
  setDoc(doc(db, "users", user, "meta", "usage-" + day.slice(0, 7)), { days: { [day]: { [appId]: data } } }, { merge: true })
    .catch((err) => addLog("Could not save app usage", err, true));
}

// Counts only while the app is on screen. A long gap (sleep) counts as one tick.
function count() {
  if (!live || live.from === null) return;
  const now = Date.now();
  const until = Math.min(now, live.from + TICK * 1.5, live.active + IDLE_MS);
  const secs = Math.round((until - live.from) / 1000);
  live.from = now;
  if (secs > 0) record(live.uid, live.appId, secs, 0);
}

export function startUsage(user, appId) {
  stopUsage();
  record(user, appId, 0, 1);
  const now = Date.now();
  live = { uid: user, appId, from: document.hidden ? null : now, active: now, timer: setInterval(count, TICK) };
}

// A touch, typing, scrolling or sound inside the app.
export function noteActivity() {
  if (!live) return;
  if (Date.now() - live.active > IDLE_MS) count(); // first close the quiet stretch
  live.active = Date.now();
}

// Signed out: there is no account left to write to.
export function dropUsage() {
  if (live) clearInterval(live.timer);
  live = null;
}

export function stopUsage() {
  if (!live) return;
  count();
  clearInterval(live.timer);
  live = null;
}

const resume = () => {
  if (live && !document.hidden) live.from = live.active = Date.now();
};
const pause = () => {
  count();
  if (live) live.from = null;
};
document.addEventListener("visibilitychange", () => (document.hidden ? pause() : resume()));
window.addEventListener("pagehide", pause);
window.addEventListener("pageshow", resume);

// ---------- the screen ----------

const RANGES = [[1, "Today"], [7, "7 days"], [30, "30 days"], [0, "All time"]];
const fromDay = (n) => (n ? shiftDay(dayKey(), 1 - n) : "");
const opens = (n) => n + (n === 1 ? " time" : " times");
const dayCount = (n) => n + (n === 1 ? " day" : " days");
// Every app that has ever been timed, deleted ones too: that time was studied.
const everyId = () => Array.from(new Set(Object.values(days).flatMap((list) => Object.keys(list || {}))));

function choose(choices, chosen, label, onPick) {
  return el("div", { class: "switch", role: "group", "aria-label": label }, ...choices.map(([value, text]) =>
    button(value === chosen ? "on" : "", text, () => onPick(value), { "aria-pressed": String(value === chosen) })));
}

function tile(label, value, note) {
  return el("div", { class: "stat" },
    el("span", { class: "stat-label", text: label }),
    el("b", { class: "stat-value", text: value }),
    note ? el("span", { class: "stat-note", text: note }) : null);
}

function tiles(ids) {
  const sum = totals(days, ids, fromDay(range));
  const run = streaks(days, ids, dayKey());
  return el("div", { class: "stats" },
    tile("Time", timeText(sum.s)),
    tile("Opened", opens(sum.n)),
    tile("Days used", String(sum.days)),
    tile("\uD83D\uDD25 Streak", dayCount(run.current), "Best: " + dayCount(run.best)));
}

const asDate = (key) => new Date(key.length === 7 ? key + "-01T12:00:00" : key + "T12:00:00");
const longName = (key) => asDate(key).toLocaleDateString(undefined, key.length === 7
  ? { month: "long", year: "numeric" }
  : { weekday: "short", day: "numeric", month: "short" });
const shortName = (key) => (key.length === 7
  ? asDate(key).toLocaleDateString(undefined, { month: "short" })
  : String(Number(key.slice(8))));

// Time for the last 14 days or 12 months. Tap a bar to read it.
function chart(ids) {
  const box = el("div", { class: "chart-block" });
  const draw = () => {
    const keys = chartBy === "days" ? lastDays(dayKey(), 14) : lastMonths(dayKey(), 12);
    const values = keys.map((key) => seconds(days, ids, key));
    const top = Math.max(60, ...values);
    const note = el("p", { class: "chart-note", "aria-live": "polite" });
    const select = (i) => {
      note.textContent = longName(keys[i]) + ": " + timeText(values[i]);
      cols.forEach((col, j) => col.classList.toggle("on", j === i));
    };
    const cols = keys.map((key, i) => {
      const bar = el("i", { class: "bar" });
      bar.style.height = (values[i] / top) * 100 + "%";
      if (values[i]) bar.style.minHeight = "2px";
      const col = button("col", undefined, () => select(i), { "aria-label": longName(key) + ": " + timeText(values[i]) });
      col.append(el("span", { class: "plot" }, bar), el("span", { class: "axis", text: shortName(key) }));
      col.addEventListener("pointerenter", () => select(i));
      col.addEventListener("focus", () => select(i));
      return col;
    });
    box.replaceChildren(
      choose([["days", "Daily"], ["months", "Monthly"]], chartBy, "Chart by", (value) => {
        chartBy = value;
        draw();
      }),
      note,
      el("div", { class: "chart" }, el("span", { class: "chart-top", text: timeText(top) }), ...cols));
    select(keys.length - 1);
  };
  draw();
  return box;
}

function appRows() {
  const from = fromDay(range);
  const rows = apps.map((app) => ({ app, ...totals(days, [app.id], from) }))
    .sort((a, b) => b.s - a.s || b.n - a.n || a.app.name.localeCompare(b.app.name));
  if (!rows.length) return el("p", { class: "muted", text: "Add an app, then open it. Its time shows here." });
  const most = Math.max(1, ...rows.map((row) => row.s));
  return el("div", { class: "use-list" }, ...rows.map(({ app, s, n }) => {
    const percent = percentOf(app.id);
    const meter = el("i");
    meter.style.width = (s / most) * 100 + "%";
    const row = button("use-row", undefined, () => appSheet(app));
    row.append(el("b", { text: app.name }), el("span", { text: timeText(s) }),
      el("small", { text: "Opened " + opens(n) + (percent === undefined ? "" : " \u00b7 " + percent + "% done") }),
      el("span", { class: "use-meter" }, meter));
    return row;
  }));
}

// One app's history.
function appSheet(app) {
  const percent = percentOf(app.id);
  const all = totals(days, [app.id]);
  const run = streaks(days, [app.id], dayKey());
  const line = (label, value) => el("tr", {}, el("th", { scope: "row", text: label }),
    el("td", { text: timeText(value.s) }), el("td", { text: "opened " + opens(value.n) }));
  openSheet(app.name,
    el("table", { class: "periods" }, el("tbody", {},
      ...RANGES.map(([n, label]) => line(label, totals(days, [app.id], fromDay(n)))))),
    el("p", { class: "muted", text: "Days used: " + all.days + " \u00b7 Streak: " + dayCount(run.current) + " (best " + dayCount(run.best) + ")" }),
    el("p", { class: "muted", text: all.last ? "Last used: " + new Date(all.last).toLocaleString() : "Not used yet" }),
    percent === undefined ? null : el("p", { class: "muted", text: "Done inside the app: " + percent + "%" }),
    chart([app.id]),
    button("btn btn-primary", "Open app", () => closeSheet(() => openApp(app))));
}

async function exportCsv() {
  try {
    const names = new Map();
    // Trashed apps keep their names in the file.
    const all = await getDocsFromCache(collection(db, "users", uid, "apps"));
    for (const item of all.docs) {
      const data = item.data();
      names.set(item.id, { name: String(data.name || "App"), folder: String(data.category || "") });
    }
    for (const app of apps) names.set(app.id, { name: app.name, folder: app.category || "" });
    // The first mark makes Excel read Bangla correctly.
    downloadFile("studyhub-usage-" + dayKey() + ".csv", "\ufeff" + toCsv(days, names), "text/csv;charset=utf-8");
  } catch (err) {
    toast("Could not make the spreadsheet.", { error: true });
    addLog("Could not export app usage", err, true);
  }
}

export function renderUsage() {
  const box = $("tab-progress");
  if (!uid) return box.replaceChildren();
  const ids = everyId();
  return box.replaceChildren(
    choose(RANGES, range, "Period", (value) => {
      range = value;
      renderUsage();
    }),
    tiles(ids),
    el("section", { class: "group" }, el("h3", { text: "Study time" }), chart(ids)),
    el("section", { class: "group" }, el("h3", { text: "Your apps" }), appRows()),
    el("div", { class: "btn-row export-row" }, button("btn", "Export as spreadsheet", exportCsv)),
    el("p", { class: "footnote", text: "The clock pauses after 5 minutes without a touch. A day counts for your streak after 1 minute." }));
}

const isShown = () => !$("tab-progress").classList.contains("hidden");

export function setUsageApps(list, getPercent) {
  apps = list;
  percentOf = getPercent;
  if (isShown()) renderUsage();
}

export function watchUsage(user, open) {
  if (stop) stop();
  stop = null;
  uid = user;
  openApp = open;
  days = {};
  apps = [];
  if (!uid) return;
  stop = onSnapshot(collection(db, "users", uid, "meta"), (snapshot) => {
    days = {};
    for (const item of snapshot.docs) {
      if (item.id.startsWith("usage-")) Object.assign(days, item.data().days);
    }
    if (isShown()) renderUsage();
  }, (err) => addLog("Could not load app usage", err, true));
}
// END OF FILE: usage.js
