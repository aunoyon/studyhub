// backup-ui.js - Daily backup controls, Full Vault Export, Verified Import, Trash, Erase
import { addLog } from "./app.js";
import {
  today, listSnapshots, makeDailySnapshot, restoreSnapshot, eraseDevice
} from "./backup.js";
import { buildExport, parseBackup, summarizeBackup, importBackup } from "./transfer.js";
import { openTrash, closeTrash } from "./trash.js";

const $ = (id) => document.getElementById(id);
const BUTTONS = ["restoreBtn", "exportBtn", "importBtn", "trashBtn", "eraseBtn"];

let uid = null;
let doneFor = "";
let running = false;

function showStatus(text, type) {
  const box = $("backupStatus");
  if (!box) return;
  box.textContent = text;
  box.className = type ? "status-msg " + type : "status-msg";
}

function setBusy(busy) {
  BUTTONS.forEach((id) => {
    const el = $(id);
    if (el) el.disabled = busy;
  });
}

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
  if (!select) return;
  const chosen = select.value;
  select.textContent = "";
  if (list.length === 0) select.appendChild(new Option("No backups yet", ""));
  for (const item of list) {
    const label = item.date === today() ? item.date + " (today)" : item.date;
    select.appendChild(new Option(label, item.date));
  }
  if (list.some((item) => item.date === chosen)) select.value = chosen;
}

export function checkMonthlyExportReminder() {
  const box = $("exportReminder");
  if (!box) return;
  const last = Number(localStorage.getItem("studyhub_last_export_ms") || 0);
  const days = last ? Math.floor((Date.now() - last) / 86400000) : 999;
  if (days >= 30) {
    box.textContent = last
      ? "Tip: Last offline JSON export was " + days + " days ago. Download a fresh copy for 3-2-1 safety."
      : "Tip: Export a local JSON backup once a month for 5-year 3-2-1 data safety.";
    box.classList.remove("hidden");
  } else {
    box.classList.add("hidden");
  }
}

export async function dailyBackup() {
  const user = uid;
  const mark = user + "/" + today();
  if (!user || running || doneFor === mark) return;
  running = true;
  const label = $("snapStatus");
  try {
    if (label) label.textContent = "Today's cloud backup: saving...";
    const result = await makeDailySnapshot(user);
    const list = await listSnapshots(user);
    if (user !== uid) return;
    fillDates(list);
    if (result === "none") {
      if (label) label.textContent = "Today's cloud backup: waiting for first study entry.";
      return;
    }
    doneFor = mark;
    if (label) label.textContent = "Today's cloud backup: saved (" + list.length + "/30 days kept).";
    if (result === "made") addLog("Saved today's full cloud snapshot", null, false);
  } catch (err) {
    if (label) label.textContent = "Today's cloud backup: offline (will save when online).";
    addLog("Could not save today's backup", err, true);
  } finally {
    running = false;
  }
}

export function startBackup(userId) {
  uid = userId;
  doneFor = "";
  closeTrash();
  showStatus("", "");
  fillDates([]);
  const label = $("snapStatus");
  if (label) label.textContent = "";
  checkMonthlyExportReminder();
  dailyBackup();
}

export function initBackupUI() {
  const restoreBtn = $("restoreBtn");
  if (restoreBtn) {
    restoreBtn.addEventListener("click", () => {
      const date = $("snapDate")?.value;
      if (!date) return showStatus("There is no backup to restore yet.", "error");
      const question = "Restore study progress & OS data to " + date + "? " +
        "Newer changes will be overwritten. Close StudyHub on other devices first.";
      if (!window.confirm(question)) return;
      run("Restoring...", async (user) => {
        const saved = await restoreSnapshot(user, date);
        showStatus(saved ? "Snapshot restored." : "Restored locally. Waiting to sync.", "success");
        addLog("Restored daily snapshot " + date, null, false);
      });
    });
  }

  const exportBtn = $("exportBtn");
  if (exportBtn) {
    exportBtn.addEventListener("click", () => {
      run("Building full vault backup...", async (user) => {
        const { text, count, notesCount } = await buildExport(user);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        link.download = "studyhub-os-vault-" + today() + ".json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        checkMonthlyExportReminder();
        showStatus("Exported full vault (" + count + " apps, " + notesCount + " notes + BCS OS).", "success");
        addLog("Exported full StudyHub OS vault", null, false);
      });
    });
  }

  const importBtn = $("importBtn");
  const importFile = $("importFile");
  if (importBtn && importFile) {
    importBtn.addEventListener("click", () => {
      importFile.value = "";
      importFile.click();
    });
    importFile.addEventListener("change", () => {
      const file = importFile.files[0];
      if (!file) return;
      run("Verifying backup file...", async (user) => {
        const data = parseBackup(await file.text());
        const summary = summarizeBackup(data);
        const preview =
          "Backup Format v" + summary.version + " verified!\n\n" +
          "Contents to merge/restore:\n" +
          "• Mini-Apps: " + summary.apps + "\n" +
          "• Notes: " + summary.notes + "\n" +
          "• Books: " + summary.books + "\n" +
          "• Mistakes: " + summary.mistakes + "\n" +
          "• Vocab words: " + summary.vocab + "\n\n" +
          "Matching items will be updated. Proceed?";
        if (!window.confirm(preview)) return showStatus("Import cancelled.", "");
        showStatus("Importing vault...", "");
        const saved = await importBackup(user, data);
        showStatus(saved ? "Import completed & synced." : "Imported locally. Waiting to sync.", "success");
        addLog("Imported backup file (v" + summary.version + ")", null, false);
      });
    });
  }

  const trashBtn = $("trashBtn");
  if (trashBtn) {
    trashBtn.addEventListener("click", () => {
      if (uid) openTrash(uid);
    });
  }

  const eraseBtn = $("eraseBtn");
  if (eraseBtn) {
    eraseBtn.addEventListener("click", () => {
      if (!window.confirm("Sign out and erase all cached StudyHub data from THIS device?")) return;
      run("Erasing...", async () => {
        if (!(await eraseDevice())) showStatus("Erase cancelled.", "");
      });
    });
  }
}

window.addEventListener("online", dailyBackup);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") dailyBackup();
});
