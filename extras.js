// extras.js - colour themes, your own main colour and stage colours,
// and adding .html files by drop, paste or the phone's Share button
import { $, toast } from "./ui.js";
import { getSettings, onStudyChange, deleteField } from "./study-data.js";
import { saveSettings } from "./settings.js";
import { openAddSheet } from "./organize.js";
import { openExams, openStages } from "./topic.js";

const THEMES = [
  ["", "Notebook blue", ""], ["forest", "Forest green", "#1f7a4d"], ["sunset", "Sunset orange", "#b4501b"],
  ["plum", "Plum", "#7a39a5"], ["rose", "Rose", "#b23156"], ["teal", "Teal", "#0c7a6f"], ["graphite", "Graphite", "#475066"]
];
const HEX = /^#[0-9a-f]{6}$/i;
const root = document.documentElement;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (color) => color
  .map((c) => c / 255)
  .map((c) => (c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

// White text must stay readable on the colour, so a pale one is darkened.
function readable(hex) {
  let color = rgb(hex);
  while (luminance(color) > 0.18) color = color.map((c) => Math.round(c * 0.9));
  return "rgb(" + color.join(",") + ")";
}

function paint(accent) {
  if (HEX.test(accent)) {
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-read", readable(accent));
    root.dataset.accent = "1";
  } else {
    delete root.dataset.accent;
  }
}

function applyLooks() {
  const settings = getSettings();
  if (!settings.gaps) return;
  const theme = THEMES.find(([id]) => id === (settings.palette || "")) || THEMES[0];
  const accent = settings.accent || theme[2];
  paint(accent);
  try {
    localStorage.setItem("hub_accent", accent);
  } catch {
    // Only means a short flash of blue next time.
  }
  for (let n = 1; n <= 4; n += 1) {
    const color = settings.stages?.[n]?.c;
    if (HEX.test(color || "")) {
      root.style.setProperty("--s" + n, "color-mix(in srgb, " + color + " 38%, var(--card))");
      root.style.setProperty("--s" + n + "-solid", color);
    } else {
      root.style.removeProperty("--s" + n);
      root.style.removeProperty("--s" + n + "-solid");
    }
  }
  $("paletteSelect").value = settings.palette || "";
  $("accentInput").value = HEX.test(accent) ? accent : "#2f46b0";
}

// ---------- adding files ----------

const isHtml = (file) => /\.html?$/i.test(file.name) || file.type === "text/html";
const signedIn = () => document.body.classList.contains("signed-in");

function addFiles(files) {
  const good = files.filter(isHtml);
  if (good.length) openAddSheet(good);
  else toast("Only .html files can be added.", { error: true });
}

const hasFiles = (event) => signedIn() && [...(event.dataTransfer?.types || [])].includes("Files");

window.addEventListener("dragover", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  document.body.classList.add("dropping");
});
window.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) document.body.classList.remove("dropping");
});
window.addEventListener("drop", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  document.body.classList.remove("dropping");
  addFiles([...event.dataTransfer.files]);
});
document.addEventListener("paste", (event) => {
  if (!signedIn() || event.target.closest?.("input, textarea")) return;
  const files = [...event.clipboardData.files];
  const text = event.clipboardData.getData("text/plain");
  if (!files.length && /^\s*<(!doctype html|html)/i.test(text)) {
    files.push(new File([text], "pasted.html", { type: "text/html" }));
  }
  if (!files.length) return;
  event.preventDefault();
  addFiles(files);
});

// Files shared to the installed app wait here (put there by sw.js).
export async function takeShared() {
  if (!("caches" in window)) return;
  const cache = await caches.open("studyhub-shared");
  const files = [];
  for (const key of await cache.keys()) {
    const saved = await cache.match(key);
    const name = decodeURIComponent(saved.headers.get("x-name") || "shared.html");
    files.push(new File([await saved.blob()], name, { type: saved.headers.get("content-type") || "text/html" }));
    await cache.delete(key);
  }
  if (files.length) addFiles(files);
}

// ---------- start ----------

try {
  paint(localStorage.getItem("hub_accent") || "");
} catch {
  // The usual blue.
}
$("paletteSelect").replaceChildren(...THEMES.map(([id, name]) => new Option(name, id)));
$("paletteSelect").addEventListener("change", () =>
  saveSettings({ palette: $("paletteSelect").value, accent: deleteField() }));
$("accentInput").addEventListener("change", () => saveSettings({ accent: $("accentInput").value }));
$("accentReset").addEventListener("click", () => saveSettings({ palette: "", accent: deleteField() }));
$("examsBtn").addEventListener("click", openExams);
$("stagesBtn").addEventListener("click", openStages);
onStudyChange(applyLooks);
// END OF FILE: extras.js
