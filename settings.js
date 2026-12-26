// settings.js - theme (light/dark/paper), typography, bilingual mode, study targets & categories
import { db, doc, setDoc, onSnapshot } from "./firebase.js";
import { addLog } from "./app.js";

const $ = (id) => document.getElementById(id);

let uid = null;
let stop = null;
let settings = {
  theme: "light",
  fontSize: 16,
  lang: "bilingual",
  dailyGoalMins: 360,
  minViableMins: 60,
  revisionDay: 5, // Friday
  targetCycle: "51st BCS",
  categories: []
};
const listeners = new Set();

export function getSettings() {
  return { ...settings };
}

export function onSettingsChange(fn) {
  listeners.add(fn);
  fn(getSettings());
  return () => listeners.delete(fn);
}

function applyLook() {
  const root = document.documentElement;
  const theme = ["light", "dark", "paper"].includes(settings.theme) ? settings.theme : "light";
  root.setAttribute("data-theme", theme);
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme === "dark" ? "dark" : "light";

  const size = [14, 15, 16, 18, 20].includes(Number(settings.fontSize)) ? Number(settings.fontSize) : 16;
  root.style.setProperty("--font-size", size + "px");

  const themeSelect = $("themeSelect");
  if (themeSelect) themeSelect.value = theme;
  const fontSelect = $("fontSelect");
  if (fontSelect) fontSelect.value = String(size);
  const langSelect = $("langSelect");
  if (langSelect) langSelect.value = settings.lang || "bilingual";
  const goalInput = $("dailyGoalInput");
  if (goalInput) goalInput.value = String(Math.round((settings.dailyGoalMins || 360) / 60 * 10) / 10);
  const minInput = $("minViableInput");
  if (minInput) minInput.value = String(settings.minViableMins || 60);
  const revSelect = $("revDaySelect");
  if (revSelect) revSelect.value = String(settings.revisionDay ?? 5);

  const quickThemeBtn = $("quickThemeBtn");
  if (quickThemeBtn) {
    quickThemeBtn.textContent = theme === "dark" ? "☀️" : theme === "paper" ? "🌙" : "📖";
    quickThemeBtn.title = "Switch theme (Light / Paper / Dark)";
  }

  for (const fn of listeners) {
    try { fn(getSettings()); } catch (e) { console.error(e); }
  }
}

export function saveSettings(fields) {
  settings = { ...settings, ...fields };
  applyLook();
  if (!uid) return;
  setDoc(doc(db, "users", uid, "meta", "settings"), fields, { merge: true })
    .catch((err) => addLog("Could not save settings", err, true));
}

export function startSettings(userId, onCategories) {
  if (stop) stop();
  stop = null;
  uid = userId;
  applyLook();
  if (onCategories) onCategories([]);
  if (!uid) return;
  stop = onSnapshot(
    doc(db, "users", uid, "meta", "settings"),
    (snapshot) => {
      const data = snapshot.data() || {};
      settings = {
        theme: data.theme || "light",
        fontSize: data.fontSize || 16,
        lang: data.lang || "bilingual",
        dailyGoalMins: data.dailyGoalMins || 360,
        minViableMins: data.minViableMins || 60,
        revisionDay: data.revisionDay ?? 5,
        targetCycle: data.targetCycle || "51st BCS",
        categories: Array.isArray(data.categories) ? data.categories : []
      };
      applyLook();
      if (onCategories) onCategories(settings.categories);
    },
    (err) => addLog("Could not load settings", err, true)
  );
}

export function initSettingsUI() {
  $("themeSelect")?.addEventListener("change", (e) => saveSettings({ theme: e.target.value }));
  $("quickThemeBtn")?.addEventListener("click", () => {
    const order = ["light", "paper", "dark"];
    const next = order[(order.indexOf(settings.theme || "light") + 1) % order.length];
    saveSettings({ theme: next });
  });
  $("fontSelect")?.addEventListener("change", (e) => saveSettings({ fontSize: Number(e.target.value) }));
  $("langSelect")?.addEventListener("change", (e) => saveSettings({ lang: e.target.value }));
  $("dailyGoalInput")?.addEventListener("change", (e) => {
    const hrs = Math.max(1, Math.min(16, Number(e.target.value) || 6));
    saveSettings({ dailyGoalMins: Math.round(hrs * 60) });
  });
  $("minViableInput")?.addEventListener("change", (e) => {
    const mins = Math.max(15, Math.min(240, Number(e.target.value) || 60));
    saveSettings({ minViableMins: mins });
  });
  $("revDaySelect")?.addEventListener("change", (e) => {
    saveSettings({ revisionDay: Number(e.target.value) });
  });
}
