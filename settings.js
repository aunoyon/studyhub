// settings.js - theme, text size and the Apps screen choices (users/{uid}/meta/settings)
import { db, doc, setDoc, onSnapshot } from "./firebase.js";
import { addLog } from "./app.js";
import { $ } from "./ui.js";

const phoneIsDark = window.matchMedia("(prefers-color-scheme: dark)");

let uid = null;
let stop = null;
let settings = {};
let loaded = false;

function applyLook() {
  let theme = "auto";
  try {
    theme = localStorage.getItem("hub_theme") || "auto";
  } catch {
    // Keep "auto".
  }
  if (loaded) theme = settings.theme || "auto";
  if (!["auto", "light", "dark"].includes(theme)) theme = "auto";

  const dark = theme === "dark" || (theme === "auto" && phoneIsDark.matches);
  const root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#121829" : "#f4f6fb";
  if (loaded) {
    try {
      localStorage.setItem("hub_theme", theme);
    } catch {
      // Only means a short flash of the other theme next time.
    }
  }
  let wanted = settings.fontSize;
  try {
    if (!loaded) wanted = Number(localStorage.getItem("hub_font"));
    else localStorage.setItem("hub_font", String(wanted || 16));
  } catch {
    // Only means a short jump in text size next time.
  }
  const size = [14, 16, 18, 20].includes(wanted) ? wanted : 16;
  root.style.fontSize = size + "px";
  $("themeSelect").value = theme;
  $("fontSelect").value = String(size);
}

export function saveSettings(fields) {
  if (!uid) return;
  setDoc(doc(db, "users", uid, "meta", "settings"), fields, { merge: true })
    .catch((err) => addLog("Could not save your settings", err, true));
}

export function startSettings(userId, onChange) {
  if (stop) stop();
  stop = null;
  uid = userId;
  settings = {};
  loaded = false;
  applyLook();
  onChange(settings);
  if (!uid) return;
  stop = onSnapshot(
    doc(db, "users", uid, "meta", "settings"),
    (snapshot) => {
      settings = snapshot.data() || {};
      loaded = snapshot.exists();
      applyLook();
      onChange(settings);
    },
    (err) => addLog("Could not load your settings", err, true)
  );
}

phoneIsDark.addEventListener("change", applyLook);
$("themeSelect").addEventListener("change", () => {
  settings = { ...settings, theme: $("themeSelect").value };
  loaded = true;
  applyLook();
  saveSettings({ theme: settings.theme });
});
$("fontSelect").addEventListener("change", () => {
  saveSettings({ fontSize: Number($("fontSelect").value) });
});
// END OF FILE: settings.js
