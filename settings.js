// settings.js - look, text size and the Apps screen choices (users/{uid}/meta/settings)
import { db, doc, setDoc, onSnapshot } from "./firebase.js";
import { addLog } from "./app.js";
import { $ } from "./ui.js";

const phoneIsDark = window.matchMedia("(prefers-color-scheme: dark)");

let uid = null;
let stop = null;
let settings = {};
let loaded = false;

// "neon" (the default), or the classic look in "light", "dark" or "auto".
// It is kept apart from "theme", so an old theme choice does not hide the new look.
function chosenLook() {
  if (loaded) return settings.look === "classic" ? settings.theme || "auto" : "neon";
  try {
    return localStorage.getItem("hub_look") || "neon";
  } catch {
    return "neon";
  }
}

function applyLook() {
  let look = chosenLook();
  if (!["neon", "auto", "light", "dark"].includes(look)) look = "neon";

  const neon = look === "neon";
  const dark = neon || look === "dark" || (look === "auto" && phoneIsDark.matches);
  const root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  if (neon) root.dataset.neon = "1";
  else delete root.dataset.neon;
  document.querySelector('meta[name="theme-color"]').content = neon ? "#0b0e17" : dark ? "#121829" : "#f4f6fb";
  if (loaded) {
    try {
      localStorage.setItem("hub_look", look);
    } catch {
      // Only means a short flash of the other look next time.
    }
  }
  for (const id of ["paletteSelect", "accentInput", "accentReset"]) $(id).disabled = neon;
  $("neonNote").classList.toggle("hidden", !neon);
  let wanted = settings.fontSize;
  try {
    if (!loaded) wanted = Number(localStorage.getItem("hub_font"));
    else localStorage.setItem("hub_font", String(wanted || 16));
  } catch {
    // Only means a short jump in text size next time.
  }
  const size = [14, 16, 18, 20].includes(wanted) ? wanted : 16;
  root.style.fontSize = size + "px";
  $("themeSelect").value = look;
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
  const value = $("themeSelect").value;
  const fields = value === "neon" ? { look: "neon" } : { look: "classic", theme: value };
  settings = { ...settings, ...fields };
  loaded = true;
  applyLook();
  saveSettings(fields);
});
$("fontSelect").addEventListener("change", () => {
  saveSettings({ fontSize: Number($("fontSelect").value) });
});
// END OF FILE: settings.js
