// settings.js - dark mode, text size and the category list (meta/settings)
import { db, doc, setDoc, onSnapshot } from "./firebase.js";
import { addLog } from "./app.js";

const $ = (id) => document.getElementById(id);
const DARK = {
  "--bg": "#0f141b", "--surface": "#18202b", "--surface-alt": "#222c3a",
  "--text": "#e6edf5", "--muted": "#a7b4c5", "--border": "#354254",
  "--primary": "#2f6fe4", "--primary-hover": "#2559bd",
  "--success": "#6ee7a8", "--success-bg": "#10291d", "--success-border": "#1f5c3d",
  "--warn": "#fbbf66", "--warn-bg": "#2e2210", "--warn-border": "#6b4a17",
  "--danger": "#ff9d94", "--danger-bg": "#331a18", "--danger-border": "#7a322c"
};

let uid = null;
let stop = null;
let settings = {};

function applyLook() {
  const root = document.documentElement;
  const dark = settings.theme === "dark";
  for (const [name, value] of Object.entries(DARK)) {
    if (dark) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  root.style.colorScheme = dark ? "dark" : "light";
  root.classList.toggle("dark", dark);
  const size = [14, 16, 18, 20].includes(settings.fontSize) ? settings.fontSize : 16;
  root.style.setProperty("--font-size", size + "px");
  $("themeBtn").textContent = dark ? "Turn dark mode off" : "Turn dark mode on";
  $("fontSelect").value = String(size);
}

export function saveSettings(fields) {
  if (!uid) return;
  setDoc(doc(db, "users", uid, "meta", "settings"), fields, { merge: true })
    .catch((err) => addLog("Could not save your settings", err, true));
}

export function startSettings(userId, onCategories) {
  if (stop) stop();
  stop = null;
  uid = userId;
  settings = {};
  applyLook();
  onCategories([]);
  if (!uid) return;
  stop = onSnapshot(
    doc(db, "users", uid, "meta", "settings"),
    (snapshot) => {
      settings = snapshot.data() || {};
      applyLook();
      onCategories(Array.isArray(settings.categories) ? settings.categories : []);
    },
    (err) => addLog("Could not load your settings", err, true)
  );
}

$("themeBtn").addEventListener("click", () => {
  saveSettings({ theme: settings.theme === "dark" ? "light" : "dark" });
});
$("fontSelect").addEventListener("change", () => {
  saveSettings({ fontSize: Number($("fontSelect").value) });
});
// END OF FILE: settings.js
