// explorer.js - the File Explorer parts shared by the Apps and Tracker screens
import { el, button, openLayer, closeTo } from "./ui.js";

export const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });

// "Where you are": path is a list of keys from the top folder down.
export function crumbs(box, rootName, names, onJump) {
  box.classList.toggle("hidden", names.length === 0);
  const all = [rootName, ...names];
  box.replaceChildren(...all.map((name, i) => (i === all.length - 1
    ? el("span", { class: "crumb here", "aria-current": "page", text: name })
    : button("crumb", name, () => onJump(i)))));
  box.scrollLeft = box.scrollWidth;
}

// Opens a deeper folder. Each level is one step for the phone's Back button.
export function goDown(path, keys, set) {
  for (let i = path.length; i < keys.length; i += 1) {
    const before = keys.slice(0, i);
    openLayer(() => set(before));
  }
  set(keys.slice());
}

export const goUpTo = (depth) => closeTo(depth);

export function viewSwitch(box, view, onChange) {
  box.replaceChildren(...[["grid", "Cards"], ["list", "List"]].map(([value, label]) =>
    button(view === value ? "on" : "", label, () => onChange(value), { "aria-pressed": String(view === value) })));
}

export function folderCard({ name, meta, detail, color, onOpen, onMenu, extra }) {
  const open = button("app-open", undefined, onOpen);
  open.append(
    el("span", { class: "folder-icon", "aria-hidden": "true" }),
    el("span", { class: "app-name", text: name }),
    el("span", { class: "app-detail", text: [meta, detail].filter(Boolean).join(", ") }),
    extra || "");
  return el("article", { class: "app folder", "data-color": color }, open,
    onMenu ? button("app-more", "⋮", onMenu, { "aria-label": "Options for folder " + name }) : null);
}
