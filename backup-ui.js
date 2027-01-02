// backup-ui.js - the Backup card in Settings, and the erase buttons
import { addLog } from "./app.js";
import { $, dayText, downloadFile } from "./ui.js";
import {
  listSnapshots, makeDailySnapshot, restoreSnapshot, eraseDevice, deleteAllData
} from "./backup.js";
import { buildExport, parseBackup, importBackup } from "./transfer.js";
import { openTrash, closeTrash } from "./trash.js";
import { pauseOffline } from "./offline.js";

const BUTTONS = ["restoreBtn", "exportBtn", "importBtn", "trashBtn", "eraseBtn", "freshBtn"];

let uid = null;
let doneFor = ""; // user + date that already has a backup
let daily = null; // today's backup, while it is being made
let busy = false; // a button's job is running

function showStatus(text, type) {
  const box = $("backupStatus");
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

function setBusy(on) {
  busy = on;
  BUTTONS.forEach((id) => { $(id).disabled = on; });
}

// Runs one button's job, with the other buttons turned off.
async function run(message, job) {
  if (!uid || busy) return;
  setBusy(true);
  showStatus(message, "");
  try {
    await daily; // let today's backup finish first
    await job(uid);
  } catch (err) {
    showStatus(err && err.message ? err.message : "Something went wrong.", "error");
    addLog("Backup action failed", err, true);
  } finally {
    setBusy(false);
  }
}

// "2027-01-01", or "2027-01-01-before-restore-153012"
function dateLabel(id) {
  const safety = /^(\d{4}-\d{2}-\d{2})-before-restore-(\d{2})(\d{2})/.exec(id);
  if (safety) return safety[1] + ", " + safety[2] + ":" + safety[3] + " (before a restore)";
  return id === dayText() ? id + " (today)" : id;
}

function fillDates(list, emptyText = "No backups yet") {
  const select = $("snapDate");
  const chosen = select.value;
  select.textContent = "";
  if (list.length === 0) select.appendChild(new Option(emptyText, ""));
  for (const item of list) select.appendChild(new Option(dateLabel(item.id), item.id));
  if (list.some((item) => item.id === chosen)) select.value = chosen;
}

// One backup at the first open each day.
export function dailyBackup() {
  const user = uid;
  const mark = user + "/" + dayText();
  if (!user || busy || daily || doneFor === mark) return;
  const line = $("snapStatus");
  if (!navigator.onLine) {
    line.textContent = "Today's backup: waits for internet.";
    return;
  }
  daily = (async () => {
    try {
      line.textContent = "Today's backup: saving...";
      const result = await makeDailySnapshot(user);
      const list = await listSnapshots(user);
      if (user !== uid) return;
      fillDates(list);
      if (result === "none") {
        line.textContent = "Today's backup: nothing to save yet.";
        return;
      }
      doneFor = mark;
      line.textContent = "Today's backup: saved.";
      if (result === "made") addLog("Saved today's backup", null, false);
    } catch (err) {
      line.textContent = "Today's backup: not saved yet. It will try again.";
      addLog("Could not save today's backup", err, true);
    } finally {
      daily = null;
    }
  })();
}

// Called by hub.js when someone signs in or out.
export function startBackup(userId) {
  uid = userId;
  doneFor = "";
  closeTrash();
  showStatus("", "");
  fillDates([], "Connect to see your backups");
  $("snapStatus").textContent = "";
  dailyBackup();
}

$("restoreBtn").addEventListener("click", () => {
  const id = $("snapDate").value;
  if (!id) return showStatus("There is no backup to restore yet.", "error");
  const question = "Put your apps' progress back to " + dateLabel(id) + "?\n\n" +
    "Your apps stay as they are; only their saved progress changes. A copy of today's progress " +
    "is kept first, so you can undo. Close your study apps on other devices.";
  if (!window.confirm(question)) return;
  run("Restoring...", async (user) => {
    const saved = await restoreSnapshot(user, id);
    showStatus(saved ? "Restored." : "Restored here. Waiting to sync.", "success");
    addLog("Restored a backup", null, false);
    fillDates(await listSnapshots(user));
  });
});

$("exportBtn").addEventListener("click", () => {
  run("Making the file. Please wait...", async (user) => {
    const { text, count, skipped } = await buildExport(user);
    downloadFile("studyhub-backup-" + dayText() + ".json", text, "application/json");
    const left = skipped.length ? " Left out, because the file is missing: " + skipped.join(", ") + "." : "";
    showStatus("File downloaded (" + count + " apps)." + left, left ? "error" : "success");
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
    const question = "Import " + data.apps.length + " apps?\n\n" +
      "An app that is already here is replaced by the one in the file, with its saved progress. " +
      "Nothing else is deleted.";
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
    pauseOffline(true);
    if (!(await eraseDevice())) {
      pauseOffline(false);
      showStatus("Nothing was erased.", "");
    }
  });
});

$("freshBtn").addEventListener("click", () => {
  const typed = window.prompt(
    "This permanently deletes ALL your apps, progress, usage history, settings and backups " +
    "(and any old planner data), on every device. Export everything first. " +
    "Close Study Hub on your other devices.\n\n" +
    "Type DELETE to continue."
  );
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== "DELETE") return showStatus("Nothing was deleted.", "");
  run("Deleting everything. Keep this open...", async (user) => {
    pauseOffline(true);
    try {
      if (!(await deleteAllData(user))) {
        return showStatus("Still deleting. Stay online, then tap Start fresh again.", "error");
      }
      await eraseDevice();
    } finally {
      pauseOffline(false);
    }
  });
});

window.addEventListener("online", dailyBackup);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") dailyBackup();
});
// END OF FILE: backup-ui.js
