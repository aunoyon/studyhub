// ui.js - small building blocks shared by the screens
import { dayKey as dayText } from "./stats.js";

export { dayText };
export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children.flat().filter((child) => child || child === 0));
  return node;
}

export function button(className, text, onclick, props = {}) {
  return el("button", { type: "button", class: className, text, onclick, ...props });
}

export function withTimeout(promise, ms, message = "It took too long. Try again.") {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = el("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const fileName = (text) => String(text).replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").trim() || "app";

// ---------- screens on top: the phone's Back button closes the top one ----------

const layers = []; // what closes each screen on top, bottom first
let unwinding = null; // set while the Back history catches up

const depthNow = () => (history.state && history.state.hubLayer) || 0;

export function openLayer(close) {
  layers.push(close);
  if (!unwinding) history.pushState({ hubLayer: layers.length }, "");
}

// Closes the top screen at once, then steps the history back.
export function closeLayer(then) {
  if (layers.length === 0) {
    if (then) then();
    return;
  }
  layers.pop()();
  unwind(then);
}

// Closes screens until only "depth" are open.
export function closeTo(depth, then) {
  if (layers.length <= depth) {
    if (then) then();
    return;
  }
  while (layers.length > depth) layers.pop()();
  unwind(then);
}

export const closeAllLayers = () => closeTo(0);

function unwind(then) {
  if (unwinding) {
    if (then) unwinding.then.push(then);
    return;
  }
  unwinding = { then: then ? [then] : [], tries: 0, timer: 0 };
  stepBack();
}

// An app with "#page" steps adds its own history entries, so one step back is
// not always enough. Keep stepping until Study Hub's history matches.
function stepBack() {
  const extra = depthNow() - layers.length;
  if (extra <= 0 || unwinding.tries >= 40) {
    const { then } = unwinding;
    unwinding = null;
    for (let depth = depthNow() + 1; depth <= layers.length; depth += 1) {
      history.pushState({ hubLayer: depth }, "");
    }
    then.forEach((run) => run());
    return;
  }
  unwinding.tries += 1;
  if (unwinding.tries === 1) history.go(-extra);
  else history.back();
  unwinding.timer = setTimeout(stepBack, 500);
}

window.addEventListener("popstate", () => {
  if (unwinding) {
    clearTimeout(unwinding.timer);
    stepBack();
    return;
  }
  // The phone's Back button.
  const depth = depthNow();
  while (layers.length > depth) layers.pop()();
});

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || layers.length === 0) return;
  event.preventDefault();
  closeLayer();
});

// After a reload, skip the old steps of screens that no longer exist.
if (depthNow() > 0) unwind();

// ---------- the sheet that slides up from the bottom ----------

let sheetDepth = 0; // 0 = closed

export function openSheet(title, ...content) {
  $("sheetTitle").textContent = title;
  $("sheetBody").replaceChildren(...content.flat().filter(Boolean));
  $("sheet").firstElementChild.scrollTop = 0;
  if (sheetDepth) return;
  $("sheet").classList.remove("hidden");
  openLayer(() => {
    sheetDepth = 0;
    $("sheet").classList.add("hidden");
    $("sheetBody").replaceChildren();
  });
  sheetDepth = layers.length;
}

export function closeSheet(then) {
  if (sheetDepth) closeTo(sheetDepth - 1, then);
  else if (then) then();
}

$("sheetClose").addEventListener("click", () => closeSheet());
$("sheet").addEventListener("click", (event) => {
  if (event.target === $("sheet")) closeSheet();
});

// ---------- short messages at the bottom ----------

let toastTimer = 0;

export function toast(message, { error = false, action, onAction, sticky = false, long = false } = {}) {
  const box = $("toast");
  box.replaceChildren(el("span", { text: message }));
  if (action) {
    box.append(button("toast-action", action, () => {
      box.classList.add("hidden");
      onAction();
    }));
  }
  box.classList.toggle("error", error);
  box.classList.remove("hidden");
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = setTimeout(() => box.classList.add("hidden"), action || error || long ? 6000 : 2800);
}

// ---------- text, marks and dates ----------

// Whole visible letters, so a Bangla letter or an emoji is never cut in half.
const letters = (text) => (typeof Intl.Segmenter === "function"
  ? Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)
  : Array.from(text));

export function shorten(text, max) {
  let out = "";
  for (const letter of letters(text)) {
    if (out.length + letter.length > max) break;
    out += letter;
  }
  return out.trim();
}

// The first letter of a name.
export function monogram(name) {
  const text = String(name || "").trim();
  return text ? letters(text)[0].toUpperCase() : "?";
}

// Same text, same colour (8 notebook colours in style.css).
export function colorOf(text) {
  let hash = 0;
  for (const letter of String(text || "")) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return hash % 8;
}

function daysSince(day) {
  return Math.round((new Date(dayText() + "T00:00:00") - new Date(day + "T00:00:00")) / 86400000);
}

export function ago(day) {
  const n = daysSince(day);
  if (n <= 0) return "today";
  return n === 1 ? "yesterday" : n + " days ago";
}
// END OF FILE: ui.js
