// ui.js - small building blocks shared by the screens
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

// ---------- screens on top: the phone's Back button closes the top one ----------

const layers = [];
let after = null; // set while a Back is on its way

export function openLayer(close) {
  layers.push(close);
  history.pushState({ hubLayer: layers.length }, "");
}

export function closeLayer(then) {
  if (layers.length === 0) {
    if (then) then();
    return;
  }
  if (after) return; // a double tap must not go back twice
  after = then || (() => {});
  history.back();
}

// Goes back until only "depth" screens are on top (used by the folder path).
export function closeTo(depth) {
  if (after || layers.length <= depth) return;
  after = () => {};
  history.go(depth - layers.length);
}

export function closeAllLayers() {
  while (layers.length) layers.pop()();
}

window.addEventListener("popstate", (event) => {
  const depth = (event.state && event.state.hubLayer) || 0;
  const then = after;
  after = null;
  do {
    const close = layers.pop();
    if (close) close();
  } while (layers.length > depth);
  if (then) then();
});

// ---------- the sheet that slides up from the bottom ----------

let sheetOpen = false;

export function openSheet(title, ...content) {
  $("sheetTitle").textContent = title;
  $("sheetBody").replaceChildren(...content.flat().filter(Boolean));
  if (sheetOpen) return;
  sheetOpen = true;
  $("sheet").classList.remove("hidden");
  openLayer(() => {
    sheetOpen = false;
    $("sheet").classList.add("hidden");
    $("sheetBody").replaceChildren();
  });
}

export function closeSheet(then) {
  if (sheetOpen) closeLayer(then);
  else if (then) then();
}

export function isSheetOpen() {
  return sheetOpen;
}

$("sheetClose").addEventListener("click", () => closeSheet());
$("sheet").addEventListener("click", (event) => {
  if (event.target === $("sheet")) closeSheet();
});

// ---------- short messages at the bottom ----------

let toastTimer = 0;

export function toast(message, { error = false, action, onAction } = {}) {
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
  toastTimer = setTimeout(() => box.classList.add("hidden"), action || error ? 6000 : 2800);
}

// ---------- marks and dates ----------

// The first letter of a name (a whole Bangla letter or emoji, not half of one).
export function monogram(name) {
  const text = String(name || "").trim();
  if (!text) return "?";
  const first = typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter().segment(text)[Symbol.iterator]().next().value.segment
    : Array.from(text)[0];
  return first.toUpperCase();
}

// Same text, same colour (8 notebook colours in style.css).
export function colorOf(text) {
  let hash = 0;
  for (const letter of String(text || "")) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return hash % 8;
}

export function dayText(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

export function daysSince(day) {
  return Math.round((new Date(dayText() + "T00:00:00") - new Date(day + "T00:00:00")) / 86400000);
}

export function ago(day) {
  const n = daysSince(day);
  if (n <= 0) return "today";
  return n === 1 ? "yesterday" : n + " days ago";
}
// END OF FILE: ui.js
