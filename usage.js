// usage.js - time spent and opens for each app, in users/{uid}/meta/usage-YYYY-MM
import { db, doc, collection, setDoc, onSnapshot, increment } from "./firebase.js";
import { addLog } from "./app.js";
import { $, el, button, openSheet, dayText } from "./ui.js";

const TICK = 30000;
let uid = null, stop = null, live = null, days = {}, apps = [], range = 7, percentOf = () => undefined;

function record(user, appId, seconds, opened) {
  const day = dayText();
  const data = { s: increment(seconds), n: increment(opened), last: Date.now() };
  setDoc(doc(db, "users", user, "meta", "usage-" + day.slice(0, 7)), { days: { [day]: { [appId]: data } } }, { merge: true })
    .catch((err) => addLog("Could not save app usage", err, true));
}

// Counts only while the app is on screen. The cap ignores time asleep.
function count() {
  if (!live || live.from === null) return;
  const sec = Math.round(Math.min(Date.now() - live.from, TICK * 1.5) / 1000);
  live.from = Date.now();
  if (sec > 0) record(live.uid, live.appId, sec, 0);
}

export function startUsage(user, appId) {
  stopUsage();
  record(user, appId, 0, 1);
  live = { uid: user, appId, from: document.hidden ? null : Date.now(), timer: setInterval(count, TICK) };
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

document.addEventListener("visibilitychange", () => {
  if (!live) return;
  if (document.hidden) {
    count();
    live.from = null;
  } else live.from = Date.now();
});
window.addEventListener("pagehide", () => { count(); if (live) live.from = null; });
window.addEventListener("pageshow", () => { if (live && !document.hidden) live.from = Date.now(); });

const time = (s) => (s < 60 ? Math.round(s) + " s" : s < 3600 ? Math.round(s / 60) + " min"
  : Math.floor(s / 3600) + " h " + Math.floor((s % 3600) / 60) + " min");

function back(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return dayText(d);
}

// Totals for one app (or all listed apps) over the last n days; 0 = all time.
function total(ids, n) {
  const from = n ? back(n - 1) : "";
  const out = { s: 0, n: 0, last: 0, days: 0 };
  for (const [day, list] of Object.entries(days)) {
    if (day < from) continue;
    let used = false;
    for (const id of ids) {
      const x = list[id];
      if (!x) continue;
      used = true;
      out.s += x.s || 0;
      out.n += x.n || 0;
      out.last = Math.max(out.last, x.last || 0);
    }
    if (used) out.days += 1;
  }
  return out;
}

const RANGES = [[1, "Today"], [7, "7 days"], [30, "30 days"], [0, "All time"]];

function detail(app) {
  const all = total([app.id], 0);
  const percent = percentOf(app.id);
  openSheet(app.name,
    ...RANGES.map(([n, label]) => {
      const t = total([app.id], n);
      return el("p", { text: label + ": " + time(t.s) + ", opened " + t.n + (t.n === 1 ? " time" : " times") });
    }),
    el("p", { text: "Days used: " + all.days }),
    el("p", { text: all.last ? "Last used: " + new Date(all.last).toLocaleString() : "Not used yet" }),
    percent === undefined ? null : el("p", { text: "Progress inside the app: " + percent + "%" }));
}

export function renderUsage() {
  const box = $("tab-progress");
  if (!uid) return box.replaceChildren();
  const ids = apps.map((a) => a.id);
  const sum = total(ids, range);
  const week = [6, 5, 4, 3, 2, 1, 0].map((i) => {
    const day = back(i);
    return { day, s: ids.reduce((t, id) => t + (days[day]?.[id]?.s || 0), 0) };
  });
  const top = Math.max(60, ...week.map((d) => d.s));
  const rows = apps.map((app) => ({ app, ...total([app.id], range) })).sort((a, b) => b.s - a.s || b.n - a.n);
  const most = Math.max(1, rows[0]?.s || 0);

  box.replaceChildren(
    el("div", { class: "switch", role: "group", "aria-label": "Period" }, ...RANGES.map(([n, label]) =>
      button(n === range ? "on" : "", label, () => { range = n; renderUsage(); }, { "aria-pressed": String(n === range) }))),
    el("p", { class: "big", text: time(sum.s) }),
    el("p", { class: "muted", text: "Opens: " + sum.n + ". Days used: " + sum.days + "." }),
    el("div", { class: "use-week", "aria-label": "Last 7 days" }, ...week.map((d) => {
      const bar = el("i");
      bar.style.height = (d.s / top) * 100 + "%";
      return el("div", { title: time(d.s), "aria-label": d.day + ": " + time(d.s) }, el("span", {}, bar),
        el("small", { text: new Date(d.day + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }) }));
    })),
    ...(rows.length ? rows.map((r) => {
      const percent = percentOf(r.app.id);
      const meter = el("i");
      meter.style.width = (r.s / most) * 100 + "%";
      const row = button("use-row", undefined, () => detail(r.app));
      row.append(el("b", { text: r.app.name }), el("span", { text: time(r.s) }),
        el("small", { text: "Opens: " + r.n + (percent === undefined ? "" : ". Progress: " + percent + "%") }),
        el("span", { class: "use-meter" }, meter));
      return row;
    }) : [el("p", { class: "muted", text: "Add an app, then open it. Its time shows here." })]));
}

export function setUsageApps(list, getPercent) {
  apps = list;
  percentOf = getPercent;
  if (!$("tab-progress").classList.contains("hidden")) renderUsage();
}

export function watchUsage(user) {
  if (stop) stop();
  stop = null;
  uid = user;
  days = {};
  apps = [];
  if (!uid) return;
  stop = onSnapshot(collection(db, "users", uid, "meta"), (snapshot) => {
    days = {};
    for (const item of snapshot.docs) {
      if (item.id.startsWith("usage-")) Object.assign(days, item.data().days);
    }
    if (!$("tab-progress").classList.contains("hidden")) renderUsage();
  }, (err) => addLog("Could not load app usage", err, true));
}
