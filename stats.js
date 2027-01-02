// stats.js - sums of the time spent in apps. Pure: no screen and no database.
// "days" is { "2027-01-01": { appId: { s: seconds, n: times opened, last: ms } } }

export const STREAK_MIN = 60; // seconds that make a day count for the streak

const pad = (n) => String(n).padStart(2, "0");

export function dayKey(date = new Date()) {
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

// Noon, so a clock change never jumps over a day.
const dateOf = (day) => new Date(day + "T12:00:00");

export function shiftDay(day, n) {
  const date = dateOf(day);
  date.setDate(date.getDate() + n);
  return dayKey(date);
}

// The last "count" days or months, oldest first, ending with today's.
export const lastDays = (today, count) => Array.from({ length: count }, (_, i) => shiftDay(today, i - count + 1));

export function lastMonths(today, count) {
  const date = dateOf(today.slice(0, 7) + "-01");
  date.setMonth(date.getMonth() - count + 1);
  return Array.from({ length: count }, () => {
    const month = dayKey(date).slice(0, 7);
    date.setMonth(date.getMonth() + 1);
    return month;
  });
}

// Seconds of these apps on one day ("2027-01-01") or in one month ("2027-01").
export function seconds(days, ids, period) {
  const list = period.length === 7 ? Object.keys(days).filter((day) => day.startsWith(period)) : [period];
  let total = 0;
  for (const day of list) {
    for (const id of ids) total += days[day]?.[id]?.s || 0;
  }
  return total;
}

// Totals from the day "from" on ("" = all time).
export function totals(days, ids, from = "") {
  const out = { s: 0, n: 0, last: 0, days: 0 };
  for (const [day, list] of Object.entries(days)) {
    if (day < from) continue;
    let used = false;
    for (const id of ids) {
      const item = list?.[id];
      if (!item) continue;
      used = true;
      out.s += item.s || 0;
      out.n += item.n || 0;
      out.last = Math.max(out.last, item.last || 0);
    }
    if (used) out.days += 1;
  }
  return out;
}

// Days in a row with at least a minute. Today can still be added.
export function streaks(days, ids, today) {
  const active = new Set(Object.keys(days).filter((day) => day <= today && seconds(days, ids, day) >= STREAK_MIN));
  let best = 0;
  for (const day of active) {
    if (active.has(shiftDay(day, -1))) continue; // not the first day of a run
    let run = 1;
    while (active.has(shiftDay(day, run))) run += 1;
    best = Math.max(best, run);
  }
  let current = 0;
  let day = active.has(today) ? today : shiftDay(today, -1);
  while (active.has(day)) {
    current += 1;
    day = shiftDay(day, -1);
  }
  return { current, best };
}

export function timeText(value) {
  const s = Math.round(value);
  if (s < 60) return s + " s";
  const m = Math.round(s / 60);
  if (m < 60) return m + " min";
  return Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
}

function cell(value) {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text; // or a spreadsheet would run it
  return /[",\r\n]/.test(text) ? "\"" + text.replace(/"/g, "\"\"") + "\"" : text;
}

// One line for each app and day. "names" maps appId -> { name, folder }.
export function toCsv(days, names) {
  const rows = [["Date", "App", "Folder", "Minutes", "Seconds", "Times opened"]];
  for (const day of Object.keys(days).sort()) {
    const entries = Object.entries(days[day] || {})
      .filter(([, item]) => item && (item.s > 0 || item.n > 0))
      .map(([id, item]) => ({ info: names.get(id) || { name: "Deleted app", folder: "" }, item }))
      .sort((a, b) => a.info.name.localeCompare(b.info.name));
    for (const { info, item } of entries) {
      rows.push([day, info.name, info.folder, ((item.s || 0) / 60).toFixed(1), item.s || 0, item.n || 0]);
    }
  }
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
// END OF FILE: stats.js
