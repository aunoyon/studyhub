// backup-ui.js - the buttons in the "Backup and trash" card
import { addLog } from "./app.js";
import {
  today, listSnapshots, makeDailySnapshot, restoreSnapshot, eraseDevice, deleteAllData
} from "./backup.js";
import { buildExport, parseBackup, importBackup } from "./transfer.js";
import { openTrash, closeTrash } from "./trash.js";

const $ = (id) => document.getElementById(id);
const BUTTONS = ["restoreBtn", "exportBtn", "importBtn", "trashBtn", "eraseBtn", "freshBtn"];

let uid = null;
let doneFor = ""; // user + date that already has a backup
let running = false;

function showStatus(text, type) {
  const box = $("backupStatus");
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

function setBusy(busy) {
  BUTTONS.forEach((id) => { $(id).disabled = busy; });
}

// Runs one button's job, with the other buttons turned off.
async function run(message, job) {
  if (!uid) return;
  setBusy(true);
  showStatus(message, "");
  try {
    await job(uid);
  } catch (err) {
    showStatus(err && err.message ? err.message : "Something went wrong.", "error");
    addLog("Backup action failed", err, true);
  } finally {
    setBusy(false);
  }
}

function fillDates(list) {
  const select = $("snapDate");
  const chosen = select.value;
  select.textContent = "";
  if (list.length === 0) select.appendChild(new Option("No backups yet", ""));
  for (const item of list) {
    const label = item.date === today() ? item.date + " (today)" : item.date;
    select.appendChild(new Option(label, item.date));
  }
  if (list.some((item) => item.date === chosen)) select.value = chosen;
}

// One backup at the first open each day.
export async function dailyBackup() {
  const user = uid;
  const mark = user + "/" + today();
  if (!user || running || doneFor === mark) return;
  running = true;
  const label = $("snapStatus");
  try {
    label.textContent = "Today's backup: saving...";
    const result = await makeDailySnapshot(user);
    const list = await listSnapshots(user);
    if (user !== uid) return;
    fillDates(list);
    if (result === "none") {
      label.textContent = "Today's backup: nothing to save yet.";
      return;
    }
    doneFor = mark;
    label.textContent = "Today's backup: saved.";
    if (result === "made") addLog("Saved today's backup", null, false);
  } catch (err) {
    label.textContent = "Today's backup: not saved yet. It needs internet.";
    addLog("Could not save today's backup", err, true);
  } finally {
    running = false;
  }
}

// Called by hub.js when someone signs in or out.
export function startBackup(userId) {
  uid = userId;
  doneFor = "";
  closeTrash();
  showStatus("", "");
  fillDates([]);
  $("snapStatus").textContent = "";
  dailyBackup();
}

$("restoreBtn").addEventListener("click", () => {
  const date = $("snapDate").value;
  if (!date) return showStatus("There is no backup to restore yet.", "error");
  const question = "Put app progress, study marks, plan and diary back to the backup of " + date + "? " +
    "Newer changes will be lost. Close your study apps on other devices first.";
  if (!window.confirm(question)) return;
  run("Restoring...", async (user) => {
    const saved = await restoreSnapshot(user, date);
    showStatus(saved ? "Restored." : "Restored here. Waiting to sync.", "success");
    addLog("Restored a backup", null, false);
  });
});

$("exportBtn").addEventListener("click", () => {
  run("Making the file. Please wait...", async (user) => {
    const { text, count } = await buildExport(user);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    link.download = "studyhub-backup-" + today() + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    showStatus("File downloaded (" + count + " apps).", "success");
    addLog("Exported everything", null, false);
  });
});

$("importBtn").addEventListener("click", () => {
  $("importFile").value = "";
  $("importFile").click();
});

$("importFile").addEventListener("change", () => {
  const file = $("importFile").files[0];
  if (!file) return;
  run("Checking the file...", async (user) => {
    const data = parseBackup(await file.text());
    const question = "Import " + data.apps.length + " apps? Apps and progress with " +
      "the same name inside will be replaced by the file. Nothing else is deleted.";
    if (!window.confirm(question)) return showStatus("Import cancelled.", "");
    showStatus("Importing. Please wait...", "");
    const saved = await importBackup(user, data);
    showStatus(saved ? "Import finished." : "Imported here. Waiting to sync.", "success");
    addLog("Imported a backup file", null, false);
  });
});

$("trashBtn").addEventListener("click", () => {
  if (uid) openTrash(uid);
});

$("eraseBtn").addEventListener("click", () => {
  const question = "Sign out and erase all Study Hub data from THIS device?";
  if (!window.confirm(question)) return;
  run("Erasing...", async () => {
    if (!(await eraseDevice())) showStatus("Nothing was erased.", "");
  });
});

$("freshBtn").addEventListener("click", () => {
  const typed = window.prompt(
    "This permanently deletes ALL your apps, progress, marks, plan, diary, settings and backups, " +
    "on every device. Export everything first. Close Study Hub on your other devices.\n\n" +
    "Type DELETE to continue."
  );
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== "DELETE") return showStatus("Nothing was deleted.", "");
  run("Deleting everything. Keep this open...", async (user) => {
    if (!(await deleteAllData(user))) {
      return showStatus("Still deleting. Stay online, then tap Start fresh again.", "error");
    }
    await eraseDevice();
  });
});

window.addEventListener("online", dailyBackup);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") dailyBackup();
});
// END OF FILE: backup-ui.js
