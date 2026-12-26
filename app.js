// app.js - StudyHub OS v2 main controller (Auth, Logs, Tabs, Today, Bookshelf, Syllabus, Cornell Notes, Mistakes/Vocab, Exam Sim)
import {
  signInWithGoogle,
  signOutUser,
  watchAuth,
  watchNotes,
  addNote,
  updateNote,
  patchNote
} from "./firebase.js";
import { initHub } from "./hub.js";
import { setFolderOptions, setAppFolderFilter } from "./organize.js";
import { getSettings, onSettingsChange } from "./settings.js";
import { getStorageStatus, askToKeepData } from "./offline.js";
import {
  makeId,
  todayKey,
  getOSState,
  onOSStateChange,
  startOSState,
  stopOSState,
  mutateWorkspace,
  mutateMistakes,
  mutateVocab,
  nextLeitnerMs
} from "./os-state.js";

const $ = (id) => document.getElementById(id);

// Single-user owner lock (only your Google UID can enter the app UI)
const ALLOWED_UID = "eEbA3QF2DFY4aRmMcWBXyPXQn2j2";

// --- 1. System Log ---
const logs = Array.isArray(window.__hubLogs) ? window.__hubLogs.slice() : [];
let unreadErrors = logs.filter((l) => l.isError).length;

function renderLogs() {
  const out = $("logOutput");
  if (out) {
    out.textContent = logs.length ? logs.map((l) => l.text).join("\n") : "No messages yet.";
    out.scrollTop = out.scrollHeight;
  }
  const badge = $("logBadge");
  if (badge) {
    badge.textContent = String(unreadErrors);
    badge.classList.toggle("hidden", unreadErrors === 0);
  }
}

export function addLog(message, err = null, isError = false) {
  const stamp = new Date().toLocaleTimeString();
  let extra = "";
  if (err) {
    extra = err.code ? ` [${err.code}] ${err.message || ""}` : ` ${err.message || String(err)}`;
  }
  const prefix = isError ? "ERROR: " : "";
  const entry = { text: `[${stamp}] ${prefix}${message}${extra}`, isError: Boolean(isError) };
  logs.push(entry);
  if (logs.length > 250) logs.shift();
  if (isError) {
    unreadErrors += 1;
    console.error(entry.text, err || "");
  }
  renderLogs();
}

window.addEventListener("unhandledrejection", (ev) => {
  addLog("Unhandled promise rejection", ev.reason, true);
});

// --- 2. Bilingual i18n dictionary ---
const I18N = {
  bilingual: {
    appTitle: "StudyHub OS · BCS",
    navToday: "Today · আজ",
    navShelf: "Bookshelf · বই",
    navApps: "Mini-Apps",
    navSyllabus: "Syllabus · সিলেবাস",
    navNotes: "Notes · নোটস",
    navVault: "Mistakes & Vocab",
    navExam: "Exam Sim · পরীক্ষা",
    navSettings: "Vault & Settings",
    statToday: "Today's Study · আজকের পড়া",
    statStreak: "MVD Streak · ধারাবাহিকতা",
    statDue: "Due Reviews · রিভিশন বাকি",
    statSyllabus: "Syllabus Mastery · অগ্রগতি",
    dailyGoalHeading: "Daily Study Goal · দৈনিক লক্ষ্য"
  },
  en: {
    appTitle: "StudyHub OS",
    navToday: "Today",
    navShelf: "Bookshelf",
    navApps: "Mini-Apps",
    navSyllabus: "BCS Syllabus",
    navNotes: "Recall Notes",
    navVault: "Mistakes & Vocab",
    navExam: "Exam Sim",
    navSettings: "Vault & Settings",
    statToday: "Today's Study",
    statStreak: "MVD Streak",
    statDue: "Due Reviews",
    statSyllabus: "Syllabus Mastery",
    dailyGoalHeading: "Daily Study Goal"
  },
  bn: {
    appTitle: "স্টাডিহাব ওএস · বিসিএস",
    navToday: "আজকের ড্যাশবোর্ড",
    navShelf: "বুকশেলফ ও ফোল্ডার",
    navApps: "মিনি-অ্যাপস",
    navSyllabus: "বিসিএস সিলেবাস",
    navNotes: "অ্যাক্টিভ রিকল নোটস",
    navVault: "ভুল খাতা ও ভোকাব",
    navExam: "পরীক্ষা সিমুলেটর",
    navSettings: "ব্যাকআপ ও সেটিংস",
    statToday: "আজকের পড়াশোনা",
    statStreak: "ধারাবাহিক দিন",
    statDue: "রিভিশন বাকি",
    statSyllabus: "সিলেবাস সম্পন্ন",
    dailyGoalHeading: "দৈনিক পড়ার লক্ষ্য"
  }
};

function applyLanguage(lang) {
  const dict = I18N[lang] || I18N.bilingual;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (dict[key]) el.textContent = dict[key];
  });
}

// --- 3. App Runtime State ---
let currentUser = null;
let stopNotesWatch = null;
let notesCache = [];
let editingNoteId = null;
let editingBookId = null;
let selectedFolderId = "";
let activeTab = "today";

// Timer state
let timerInterval = null;
let timerMode = "25"; // "25" | "50" | "stopwatch"
let timerSeconds = 25 * 60;
let timerElapsedSeconds = 0;
let timerRunning = false;

// Flashcard drill state
let flashQueue = [];
let flashIndex = 0;

// Exam OMR state
let activeExam = null;
let examTimerInterval = null;

// --- 4. Helpers ---
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function btn(className, text, onClick) {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function formatMins(mins) {
  const m = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

function formatClock(totalSecs) {
  const s = Math.max(0, Math.floor(totalSecs));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return String(m).padStart(2, "0") + ":" + String(rem).padStart(2, "0");
}

function setStatus(id, text, type = "") {
  const node = $(id);
  if (!node) return;
  node.textContent = text;
  node.className = type ? "status-msg " + type : "status-msg";
}

function updateSyncBadge(meta) {
  const pill = $("syncStatus");
  if (!pill) return;
  if (!navigator.onLine) {
    pill.textContent = "Offline (Local Cache)";
    pill.className = "sync-pill offline";
    return;
  }
  if (!currentUser) {
    pill.textContent = "Signed out";
    pill.className = "sync-pill";
    return;
  }
  if (meta && meta.hasPendingWrites) {
    pill.textContent = "Syncing...";
    pill.className = "sync-pill pending";
  } else {
    pill.textContent = "Synced";
    pill.className = "sync-pill synced";
  }
}

function subjectNameById(subjectId) {
  const sub = getOSState().workspace.syllabus.find((s) => s.id === subjectId);
  return sub ? `${sub.name} (${sub.bn})` : (subjectId || "General");
}

function folderLabelById(folderId) {
  const f = getOSState().workspace.folders.find((x) => x.id === folderId);
  return f ? `${f.icon || "📁"} ${f.name}` : "";
}

function fillSelectOptions(selectId, pairs, includeEmptyLabel = null) {
  const sel = $(selectId);
  if (!sel) return;
  const prev = sel.value;
  sel.textContent = "";
  if (includeEmptyLabel !== null) {
    sel.appendChild(new Option(includeEmptyLabel, ""));
  }
  pairs.forEach(([value, label]) => sel.appendChild(new Option(label, value)));
  if (Array.from(sel.options).some((o) => o.value === prev)) {
    sel.value = prev;
  }
}

function syncDynamicSelects() {
  const { workspace } = getOSState();
  const subPairs = workspace.syllabus.map((s) => [s.id, `${s.name} (${s.marks}m)`]);
  const foldPairs = workspace.folders.map((f) => [f.id, `${f.icon || "📁"} ${f.name}`]);

  fillSelectOptions("timerSubjectSelect", subPairs, "General / Mixed");
  fillSelectOptions("quickLogSubject", subPairs, "General / Mixed");
  fillSelectOptions("noteSubject", subPairs, "No subject");
  fillSelectOptions("mistakeSubject", subPairs, "General");
  fillSelectOptions("examSubject", subPairs, "Full BCS Mixed (200m)");

  fillSelectOptions("bookFolder", foldPairs, "No folder");
  fillSelectOptions("noteFolder", foldPairs, "No folder");
  fillSelectOptions("hubFolder", foldPairs, "No folder");

  setFolderOptions(workspace.folders);
}

// --- 5. Navigation ---
function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== "tab-" + tabName);
  });
  document.querySelectorAll(".nav-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.getAttribute("data-tab") === tabName);
  });
  try {
    if (location.hash !== "#" + tabName) history.replaceState(null, "", "#" + tabName);
  } catch {}
}

// --- 6. TAB 1: TODAY / COMMAND CENTER ---
function computeMvdStreak(sessions, minViableMins) {
  const byDay = new Map();
  sessions.forEach((s) => {
    const k = s.date || todayKey(new Date(s.createdAtMs || Date.now()));
    byDay.set(k, (byDay.get(k) || 0) + (Number(s.minutes) || 0));
  });
  let streak = 0;
  const cursor = new Date();
  const todayStr = todayKey(cursor);
  // If today hasn't reached MVD yet, start counting from yesterday so streak isn't broken mid-day
  if ((byDay.get(todayStr) || 0) < minViableMins) {
    cursor.setDate(cursor.getDate() - 1);
  }
  for (let i = 0; i < 3650; i++) {
    const key = todayKey(cursor);
    if ((byDay.get(key) || 0) >= minViableMins) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return { streak, byDay };
}

function computeSyllabusMastery(syllabus) {
  let totalWeight = 0;
  let earned = 0;
  const scoreMap = { todo: 0, learning: 0.35, revised: 0.75, mastered: 1 };
  syllabus.forEach((sub) => {
    const topics = sub.topics || [];
    if (!topics.length) return;
    const w = Number(sub.marks) || 10;
    const subAvg = topics.reduce((acc, t) => acc + (scoreMap[t.status] || 0), 0) / topics.length;
    totalWeight += w;
    earned += w * subAvg;
  });
  return totalWeight ? Math.round((earned / totalWeight) * 100) : 0;
}

function renderToday() {
  const { workspace, mistakes, vocab } = getOSState();
  const settings = getSettings();
  const todayStr = todayKey();
  const now = Date.now();

  // Revision day banner
  const revBanner = $("todayBanner");
  if (revBanner) {
    const isRevDay = new Date().getDay() === Number(settings.revisionDay ?? 5);
    if (isRevDay) {
      revBanner.textContent = "🔁 Weekly Revision Day! Lock in this week's mistakes, vocab flashcards, and high-yield notes instead of starting heavy new chapters.";
      revBanner.classList.remove("hidden");
    } else {
      revBanner.classList.add("hidden");
    }
  }

  const minViable = Number(settings.minViableMins) || 60;
  const dailyGoal = Number(settings.dailyGoalMins) || 360;
  const { streak, byDay } = computeMvdStreak(workspace.sessions, minViable);
  const todayMins = byDay.get(todayStr) || 0;

  const dueMistakes = mistakes.items.filter((m) => !m.resolved && (!m.nextReviewMs || m.nextReviewMs <= now));
  const dueVocab = vocab.words.filter((w) => !w.nextReviewMs || w.nextReviewMs <= now);
  const dueTotal = dueMistakes.length + dueVocab.length;
  const masteryPct = computeSyllabusMastery(workspace.syllabus);

  if ($("todayStudyVal")) $("todayStudyVal").textContent = formatMins(todayMins);
  if ($("todayStreak")) $("todayStreak").textContent = `${streak}d`;
  if ($("todayDueCount")) $("todayDueCount").textContent = String(dueTotal);
  if ($("todaySyllabusPct")) $("todaySyllabusPct").textContent = `${masteryPct}%`;

  const goalPct = Math.min(100, Math.round((todayMins / dailyGoal) * 100));
  if ($("todayGoalText")) $("todayGoalText").textContent = `${todayMins} / ${dailyGoal} min (${goalPct}%)`;
  const bar = $("todayGoalBar");
  if (bar) {
    bar.style.width = `${goalPct}%`;
    bar.className = "progress-fill" + (todayMins >= dailyGoal ? " success" : "");
  }
  const mvdNote = $("todayMvdNote");
  if (mvdNote) {
    if (todayMins >= dailyGoal) {
      mvdNote.textContent = "Daily target crushed! Keep your revision notes tight.";
    } else if (todayMins >= minViable) {
      mvdNote.textContent = `Minimum Viable Day (${minViable}m) secured — streak safe! ${dailyGoal - todayMins}m to full goal.`;
    } else {
      mvdNote.textContent = `Log ${minViable - todayMins}m more today to secure your Minimum Viable Day streak.`;
    }
  }

  // 7-day chart
  const chart = $("weekChart");
  if (chart) {
    chart.textContent = "";
    const days = [];
    let maxVal = dailyGoal;
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const k = todayKey(d);
      const mins = byDay.get(k) || 0;
      if (mins > maxVal) maxVal = mins;
      days.push({
        label: d.toLocaleDateString(undefined, { weekday: "short" }),
        mins
      });
    }
    days.forEach((d) => {
      const col = el("div", "week-col");
      const val = el("div", "week-val", d.mins ? `${Math.round(d.mins / 6) / 10}h` : "0");
      const wrap = el("div", "week-bar-wrap");
      const barEl = el("div", "week-bar" + (d.mins >= minViable ? " met" : ""));
      barEl.style.height = `${Math.max(3, Math.round((d.mins / Math.max(1, maxVal)) * 100))}%`;
      wrap.appendChild(barEl);
      const dayLbl = el("div", "week-day", d.label);
      col.append(val, wrap, dayLbl);
      chart.appendChild(col);
    });
  }

  // Due review queue
  const queue = $("dueQueueList");
  if (queue) {
    queue.textContent = "";
    const items = [
      ...dueMistakes.slice(0, 4).map((m) => ({ kind: "Mistake", title: m.question, meta: `Box ${m.box || 1} · ${subjectNameById(m.subjectId)}` })),
      ...dueVocab.slice(0, 4).map((w) => ({ kind: "Vocab", title: w.term, meta: `Box ${w.box || 1} · ${w.category || "english"}` }))
    ];
    if (!items.length) {
      queue.appendChild(el("div", "empty-state", "Zero due reviews right now. Add mistakes or vocab in the Vault tab!"));
    } else {
      items.forEach((it) => {
        const row = el("div", "item-card");
        const top = el("div", "item-top");
        top.append(el("span", "item-title", it.title), el("span", "tag-pill warn", it.kind));
        row.append(top, el("div", "small-meta", it.meta));
        queue.appendChild(row);
      });
    }
  }

  // Recent sessions
  const recent = $("recentSessionsList");
  if (recent) {
    recent.textContent = "";
    const list = workspace.sessions.slice().sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)).slice(0, 8);
    if (!list.length) {
      recent.appendChild(el("div", "empty-state", "No study sessions logged yet. Start the Focus Timer or use Quick Study Log."));
    } else {
      list.forEach((s) => {
        const card = el("div", "item-card");
        const top = el("div", "item-top");
        top.append(
          el("span", "item-title", `${formatMins(s.minutes)} — ${subjectNameById(s.subjectId)}`),
          el("span", "tag-pill primary", s.date || todayStr)
        );
        card.appendChild(top);
        if (s.note) card.appendChild(el("div", "small-meta", s.note));
        const foot = el("div", "item-footer");
        foot.append(
          el("span", "small-meta", new Date(s.createdAtMs || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })),
          btn("btn btn-small btn-danger", "Delete", () => {
            mutateWorkspace((ws) => ({
              ...ws,
              sessions: ws.sessions.filter((x) => x.id !== s.id)
            }));
          })
        );
        card.appendChild(foot);
        recent.appendChild(card);
      });
    }
  }
}

// Focus Timer Engine
function updateTimerDisplay() {
  const face = $("timerDisplay");
  if (face) face.textContent = formatClock(timerSeconds);
}

function resetTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
  timerRunning = false;
  timerElapsedSeconds = 0;
  timerMode = $("timerModeSelect")?.value || "25";
  timerSeconds = timerMode === "stopwatch" ? 0 : Number(timerMode) * 60;
  if ($("timerStartBtn")) $("timerStartBtn").disabled = false;
  if ($("timerPauseBtn")) $("timerPauseBtn").disabled = true;
  updateTimerDisplay();
}

function logStudySession(minutes, subjectId, note) {
  const mins = Math.max(1, Math.round(minutes));
  mutateWorkspace((ws) => ({
    ...ws,
    sessions: [
      {
        id: makeId("ses"),
        date: todayKey(),
        minutes: mins,
        subjectId: subjectId || "",
        note: (note || "").trim(),
        createdAtMs: Date.now()
      },
      ...ws.sessions
    ]
  }));
  addLog(`Logged ${mins}m study session`, null, false);
}

function initTimerUI() {
  $("timerModeSelect")?.addEventListener("change", () => {
    if (timerRunning) return;
    resetTimer();
  });

  $("timerStartBtn")?.addEventListener("click", () => {
    if (timerRunning) return;
    timerRunning = true;
    $("timerStartBtn").disabled = true;
    $("timerPauseBtn").disabled = false;
    timerInterval = setInterval(() => {
      timerElapsedSeconds += 1;
      if (timerMode === "stopwatch") {
        timerSeconds += 1;
      } else {
        timerSeconds -= 1;
        if (timerSeconds <= 0) {
          clearInterval(timerInterval);
          timerInterval = null;
          timerRunning = false;
          $("timerStartBtn").disabled = false;
          $("timerPauseBtn").disabled = true;
          const mins = Math.max(1, Math.round(timerElapsedSeconds / 60));
          logStudySession(mins, $("timerSubjectSelect")?.value || "", `Focus Timer (${timerMode}m)`);
          resetTimer();
          alert(`Focus block complete! ${mins} minutes logged.`);
          return;
        }
      }
      updateTimerDisplay();
    }, 1000);
  });

  $("timerPauseBtn")?.addEventListener("click", () => {
    clearInterval(timerInterval);
    timerInterval = null;
    timerRunning = false;
    $("timerStartBtn").disabled = false;
    $("timerPauseBtn").disabled = true;
  });

  $("timerResetBtn")?.addEventListener("click", resetTimer);

  $("timerSaveBtn")?.addEventListener("click", () => {
    const mins = Math.max(1, Math.round(timerElapsedSeconds / 60));
    if (timerElapsedSeconds < 30) {
      alert("Run the timer for at least 30 seconds before logging, or use Quick Study Log.");
      return;
    }
    logStudySession(mins, $("timerSubjectSelect")?.value || "", "Focus Timer session");
    resetTimer();
  });

  $("quickLogForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const mins = Number($("quickLogMins")?.value || 0);
    if (!mins || mins < 1) return;
    logStudySession(mins, $("quickLogSubject")?.value || "", $("quickLogNote")?.value || "");
    if ($("quickLogNote")) $("quickLogNote").value = "";
  });

  $("jumpVaultBtn")?.addEventListener("click", () => switchTab("vault"));
  resetTimer();
}

// --- 7. TAB 2: BOOKSHELF & FOLDERS ---
function selectGlobalFolder(folderId) {
  selectedFolderId = selectedFolderId === folderId ? "" : folderId;
  setAppFolderFilter(selectedFolderId);
  renderShelf();
  renderNotes();
}

function renderShelf() {
  const { workspace } = getOSState();
  const strip = $("folderStrip");
  if (strip) {
    strip.textContent = "";
    const allChip = btn("folder-chip" + (!selectedFolderId ? " active" : ""), "🌐 All Folders", () => {
      selectedFolderId = "";
      setAppFolderFilter("");
      renderShelf();
      renderNotes();
    });
    strip.appendChild(allChip);

    workspace.folders.forEach((f) => {
      const count = workspace.books.filter((b) => b.folderId === f.id).length;
      const chip = btn(
        "folder-chip" + (selectedFolderId === f.id ? " active" : ""),
        `${f.icon || "📁"} ${f.name} (${count})`,
        () => selectGlobalFolder(f.id)
      );
      strip.appendChild(chip);
    });
  }

  const list = $("booksList");
  if (!list) return;
  list.textContent = "";

  const q = ($("bookSearch")?.value || "").trim().toLowerCase();
  const statusFilter = $("bookFilterStatus")?.value || "all";

  const filtered = workspace.books.filter((b) => {
    if (selectedFolderId && b.folderId !== selectedFolderId) return false;
    if (statusFilter !== "all" && (b.status || "reading") !== statusFilter) return false;
    if (q && !(`${b.title} ${b.author || ""} ${b.notes || ""}`).toLowerCase().includes(q)) return false;
    return true;
  });

  if (!filtered.length) {
    list.appendChild(el("div", "empty-state", "No books match this filter. Click + Add Book to track your BCS booklist."));
    return;
  }

  filtered.forEach((b) => {
    const total = Math.max(1, Number(b.totalPages) || 1);
    const cur = Math.max(0, Math.min(total, Number(b.currentPage) || 0));
    const pct = Math.round((cur / total) * 100);

    const card = el("div", "item-card");
    const top = el("div", "item-top");
    const titleWrap = el("div");
    titleWrap.appendChild(el("h3", "item-title", b.title));
    if (b.author) titleWrap.appendChild(el("div", "small-meta", b.author));

    const pills = el("div", "btn-row");
    pills.appendChild(el("span", "tag-pill " + (pct >= 100 ? "success" : "primary"), `${cur}/${total}p (${pct}%)`));
    if (b.priority === "core") pills.appendChild(el("span", "tag-pill warn", "Core"));
    if (b.folderId) pills.appendChild(el("span", "tag-pill", folderLabelById(b.folderId)));
    top.append(titleWrap, pills);

    const progTrack = el("div", "progress-track");
    const progFill = el("div", "progress-fill" + (pct >= 100 ? " success" : ""));
    progFill.style.width = `${pct}%`;
    progTrack.appendChild(progFill);

    card.append(top, progTrack);
    if (b.notes) card.appendChild(el("p", "small-meta", b.notes));

    const updatePages = (newPage) => {
      const clamped = Math.max(0, Math.min(total, newPage));
      const nextStatus = clamped >= total ? "completed" : clamped > 0 ? "reading" : "planned";
      mutateWorkspace((ws) => ({
        ...ws,
        books: ws.books.map((x) =>
          x.id === b.id ? { ...x, currentPage: clamped, status: nextStatus, updatedAtMs: Date.now() } : x
        )
      }));
    };

    const foot = el("div", "item-footer");
    const leftBtns = el("div", "btn-row");
    leftBtns.append(
      btn("btn btn-small btn-primary", "+5p", () => updatePages(cur + 5)),
      btn("btn btn-small", "+15p", () => updatePages(cur + 15)),
      btn("btn btn-small", "Set page", () => {
        const raw = prompt(`Current page for "${b.title}" (0–${total}):`, String(cur));
        if (raw === null) return;
        const val = Number(raw);
        if (!Number.isNaN(val)) updatePages(val);
      })
    );

    const rightBtns = el("div", "btn-row");
    rightBtns.append(
      btn("btn btn-small", "Edit", () => {
        editingBookId = b.id;
        $("bookTitle").value = b.title || "";
        $("bookAuthor").value = b.author || "";
        $("bookFolder").value = b.folderId || "";
        $("bookTotalPages").value = String(total);
        $("bookCurrentPage").value = String(cur);
        $("bookPriority").value = b.priority || "core";
        $("bookNotes").value = b.notes || "";
        $("bookForm").classList.remove("hidden");
        $("bookTitle").focus();
      }),
      btn("btn btn-small btn-danger", "Delete", () => {
        if (!confirm(`Remove "${b.title}" from your bookshelf?`)) return;
        mutateWorkspace((ws) => ({
          ...ws,
          books: ws.books.filter((x) => x.id !== b.id)
        }));
      })
    );
    foot.append(leftBtns, rightBtns);
    card.appendChild(foot);
    list.appendChild(card);
  });
}

function initShelfUI() {
  $("addFolderBtn")?.addEventListener("click", () => {
    $("folderForm")?.classList.remove("hidden");
    $("folderNameInput")?.focus();
  });
  $("cancelFolderBtn")?.addEventListener("click", () => {
    $("folderForm")?.reset();
    $("folderForm")?.classList.add("hidden");
  });
  $("folderForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = ($("folderNameInput")?.value || "").trim();
    const icon = ($("folderIcon")?.value || "📂").trim() || "📂";
    if (!name) return;
    mutateWorkspace((ws) => ({
      ...ws,
      folders: [...ws.folders, { id: makeId("fld"), name, icon, color: "#1d4ed8", createdAtMs: Date.now() }]
    }));
    $("folderForm").reset();
    $("folderForm").classList.add("hidden");
  });

  $("addBookBtn")?.addEventListener("click", () => {
    editingBookId = null;
    $("bookForm")?.reset();
    if (selectedFolderId && $("bookFolder")) $("bookFolder").value = selectedFolderId;
    $("bookForm")?.classList.remove("hidden");
    $("bookTitle")?.focus();
  });
  $("cancelBookBtn")?.addEventListener("click", () => {
    editingBookId = null;
    $("bookForm")?.reset();
    $("bookForm")?.classList.add("hidden");
  });
  $("bookForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = ($("bookTitle")?.value || "").trim();
    if (!title) return;
    const totalPages = Math.max(1, Number($("bookTotalPages")?.value) || 100);
    const currentPage = Math.max(0, Math.min(totalPages, Number($("bookCurrentPage")?.value) || 0));
    const status = currentPage >= totalPages ? "completed" : currentPage > 0 ? "reading" : "planned";
    const entry = {
      id: editingBookId || makeId("bk"),
      title,
      author: ($("bookAuthor")?.value || "").trim(),
      folderId: $("bookFolder")?.value || "",
      totalPages,
      currentPage,
      status,
      priority: $("bookPriority")?.value || "core",
      notes: ($("bookNotes")?.value || "").trim(),
      updatedAtMs: Date.now()
    };
    mutateWorkspace((ws) => ({
      ...ws,
      books: editingBookId
        ? ws.books.map((b) => (b.id === editingBookId ? entry : b))
        : [entry, ...ws.books]
    }));
    editingBookId = null;
    $("bookForm").reset();
    $("bookForm").classList.add("hidden");
  });

  $("bookSearch")?.addEventListener("input", renderShelf);
  $("bookFilterStatus")?.addEventListener("change", renderShelf);
}

// --- 8. TAB 4: BCS SYLLABUS & ROADMAP ---
function renderSyllabus() {
  const { workspace } = getOSState();
  const overallPct = computeSyllabusMastery(workspace.syllabus);
  if ($("syllabusOverallText")) $("syllabusOverallText").textContent = `${overallPct}% Mastered`;
  if ($("syllabusOverallBar")) $("syllabusOverallBar").style.width = `${overallPct}%`;

  const q = ($("syllabusSearch")?.value || "").trim().toLowerCase();
  const statusFilter = $("syllabusFilterStatus")?.value || "all";

  const container = $("syllabusList");
  if (container) {
    container.textContent = "";
    const scoreMap = { todo: 0, learning: 0.35, revised: 0.75, mastered: 1 };

    workspace.syllabus.forEach((sub) => {
      const matchingTopics = (sub.topics || []).filter((t) => {
        if (statusFilter !== "all" && t.status !== statusFilter) return false;
        if (q && !(`${sub.name} ${sub.bn} ${t.title}`).toLowerCase().includes(q)) return false;
        return true;
      });
      if ((q || statusFilter !== "all") && !matchingTopics.length) return;

      const allTopics = sub.topics || [];
      const pct = allTopics.length
        ? Math.round((allTopics.reduce((acc, t) => acc + (scoreMap[t.status] || 0), 0) / allTopics.length) * 100)
        : 0;

      const details = el("details", "subject-card");
      if (q || statusFilter !== "all") details.open = true;

      const summary = el("summary", "subject-summary");
      const head = el("div", "item-top");
      head.append(
        el("span", "item-title", `${sub.name} · ${sub.bn}`),
        el("span", "tag-pill primary", `Preli ${sub.marks}m` + (sub.writtenMarks ? ` · Written ${sub.writtenMarks}m` : "") + ` · ${pct}%`)
      );
      const track = el("div", "progress-track");
      const fill = el("div", "progress-fill" + (pct >= 80 ? " success" : ""));
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      summary.append(head, track);
      details.appendChild(summary);

      const body = el("div", "subject-body");
      matchingTopics.forEach((t) => {
        const row = el("div", "topic-row");
        const titleEl = el("div");
        titleEl.appendChild(el("div", "item-title", t.title));
        titleEl.appendChild(el("div", "small-meta", `Revisions: ${t.revisionCount || 0}`));

        const controls = el("div", "btn-row");
        const sel = el("select", "input");
        sel.style.width = "auto";
        sel.style.minHeight = "34px";
        sel.style.padding = "4px 8px";
        [
          ["todo", "Todo"],
          ["learning", "Learning"],
          ["revised", "Revised"],
          ["mastered", "Mastered"]
        ].forEach(([val, lbl]) => sel.appendChild(new Option(lbl, val)));
        sel.value = t.status || "todo";
        sel.addEventListener("change", () => {
          mutateWorkspace((ws) => ({
            ...ws,
            syllabus: ws.syllabus.map((s) =>
              s.id !== sub.id ? s : {
                ...s,
                topics: s.topics.map((x) =>
                  x.id !== t.id ? x : { ...x, status: sel.value, lastReviewedMs: Date.now() }
                )
              }
            )
          }));
        });

        const revBtn = btn("btn btn-small", "+1 Rev", () => {
          mutateWorkspace((ws) => ({
            ...ws,
            syllabus: ws.syllabus.map((s) =>
              s.id !== sub.id ? s : {
                ...s,
                topics: s.topics.map((x) =>
                  x.id !== t.id ? x : {
                    ...x,
                    revisionCount: (x.revisionCount || 0) + 1,
                    status: x.status === "todo" ? "learning" : x.status,
                    lastReviewedMs: Date.now()
                  }
                )
              }
            )
          }));
        });

        controls.append(sel, revBtn);
        row.append(titleEl, controls);
        body.appendChild(row);
      });

      const addTopicBtn = btn("btn btn-small", "+ Add Custom Topic", () => {
        const name = prompt(`Add a new topic under ${sub.name}:`);
        if (!name || !name.trim()) return;
        mutateWorkspace((ws) => ({
          ...ws,
          syllabus: ws.syllabus.map((s) =>
            s.id !== sub.id ? s : {
              ...s,
              topics: [
                ...s.topics,
                { id: makeId("top"), title: name.trim(), status: "todo", confidence: 0, revisionCount: 0, lastReviewedMs: 0, nextReviewMs: 0 }
              ]
            }
          )
        }));
      });
      body.appendChild(addTopicBtn);
      details.appendChild(body);
      container.appendChild(details);
    });
  }

  // Roadmap
  const rmList = $("roadmapList");
  if (rmList) {
    rmList.textContent = "";
    workspace.roadmap.forEach((m) => {
      const card = el("div", "item-card");
      const top = el("div", "item-top");
      const left = el("label", "btn-row");
      left.style.cursor = "pointer";
      const chk = el("input");
      chk.type = "checkbox";
      chk.checked = Boolean(m.done);
      chk.addEventListener("change", () => {
        mutateWorkspace((ws) => ({
          ...ws,
          roadmap: ws.roadmap.map((r) => (r.id === m.id ? { ...r, done: chk.checked } : r))
        }));
      });
      const span = el("span", "item-title", `${m.phase ? m.phase + ": " : ""}${m.title}`);
      if (m.done) span.style.textDecoration = "line-through";
      left.append(chk, span);

      top.append(
        left,
        btn("btn btn-small btn-danger", "Remove", () => {
          mutateWorkspace((ws) => ({
            ...ws,
            roadmap: ws.roadmap.filter((r) => r.id !== m.id)
          }));
        })
      );
      card.appendChild(top);
      rmList.appendChild(card);
    });
  }
}

function initSyllabusUI() {
  $("syllabusSearch")?.addEventListener("input", renderSyllabus);
  $("syllabusFilterStatus")?.addEventListener("change", renderSyllabus);
  $("addMilestoneBtn")?.addEventListener("click", () => {
    const title = prompt("New BCS roadmap milestone:");
    if (!title || !title.trim()) return;
    const phase = prompt("Phase label (e.g., Phase 7):", "Custom") || "";
    mutateWorkspace((ws) => ({
      ...ws,
      roadmap: [...ws.roadmap, { id: makeId("rm"), phase: phase.trim(), title: title.trim(), done: false }]
    }));
  });
}

// --- 9. TAB 5: ACTIVE RECALL & CORNELL NOTES ---
function addCornellRow(qVal = "", aVal = "") {
  const host = $("cornellBuilder");
  if (!host) return;
  const row = el("div", "cornell-edit-row");
  const qIn = el("input", "input");
  qIn.type = "text";
  qIn.placeholder = "Recall Question / Cue";
  qIn.value = qVal;
  const aIn = el("input", "input");
  aIn.type = "text";
  aIn.placeholder = "Hidden Answer";
  aIn.value = aVal;
  const del = btn("btn btn-small btn-danger", "×", () => row.remove());
  row.append(qIn, aIn, del);
  host.appendChild(row);
}

function readCornellRows() {
  const host = $("cornellBuilder");
  if (!host) return [];
  const pairs = [];
  host.querySelectorAll(".cornell-edit-row").forEach((row) => {
    const inputs = row.querySelectorAll("input");
    const q = (inputs[0]?.value || "").trim();
    const a = (inputs[1]?.value || "").trim();
    if (q || a) pairs.push({ q: q || "Cue", a });
  });
  return pairs;
}

function resetNoteForm() {
  editingNoteId = null;
  $("noteForm")?.reset();
  if ($("cornellBuilder")) $("cornellBuilder").textContent = "";
  if ($("saveNoteBtn")) $("saveNoteBtn").textContent = "Save note";
  $("cancelEditBtn")?.classList.add("hidden");
}

function renderNotes() {
  const list = $("notesList");
  if (!list) return;
  list.textContent = "";

  const activeNotes = notesCache.filter((n) => !n.deleted);
  const q = ($("noteSearch")?.value || "").trim().toLowerCase();
  const vaultFilter = $("noteFilterVault")?.value || "all";

  const filtered = activeNotes
    .filter((n) => {
      if (selectedFolderId && n.folderId !== selectedFolderId) return false;
      if (vaultFilter !== "all" && (n.vaultType || "general") !== vaultFilter) return false;
      if (q) {
        const hay = [
          n.title || "",
          n.text || "",
          ...(n.tags || []),
          ...(n.cornell || []).map((c) => `${c.q} ${c.a}`)
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.updatedAtMs || b.createdAtMs || 0) - (a.updatedAtMs || a.createdAtMs || 0));

  if ($("notesCount")) {
    $("notesCount").textContent = `${filtered.length} of ${activeNotes.length} notes`;
  }

  if (!filtered.length) {
    list.appendChild(el("div", "empty-state", "No notes found. Write a note or add Cornell Q&A cards above!"));
    return;
  }

  filtered.forEach((n) => {
    const card = el("div", "item-card" + (n.pendingSync ? " pending" : ""));
    const top = el("div", "item-top");
    const titleEl = el("h3", "item-title", (n.pinned ? "📌 " : "") + (n.title || "Untitled Note"));

    const badges = el("div", "btn-row");
    if (n.vaultType && n.vaultType !== "general") badges.appendChild(el("span", "tag-pill primary", n.vaultType));
    if (n.folderId) badges.appendChild(el("span", "tag-pill", folderLabelById(n.folderId)));
    if (n.subjectId) badges.appendChild(el("span", "tag-pill", subjectNameById(n.subjectId).split(" (")[0]));
    (n.tags || []).forEach((tg) => badges.appendChild(el("span", "tag-pill", "#" + tg)));
    top.append(titleEl, badges);
    card.appendChild(top);

    if (n.text) card.appendChild(el("p", "item-body", n.text));

    if (Array.isArray(n.cornell) && n.cornell.length) {
      const box = el("div", "cornell-box");
      n.cornell.forEach((qa) => {
        const det = el("details", "cornell-qa");
        det.appendChild(el("summary", "", "❓ " + (qa.q || "Recall cue")));
        det.appendChild(el("p", "", qa.a || ""));
        box.appendChild(det);
      });
      card.appendChild(box);
    }

    const foot = el("div", "item-footer");
    foot.appendChild(
      el("span", "small-meta", (n.pendingSync ? "Pending sync · " : "") + new Date(n.updatedAtMs || n.createdAtMs || Date.now()).toLocaleString())
    );
    const actions = el("div", "btn-row");
    actions.append(
      btn("btn btn-small", n.pinned ? "Unpin" : "Pin", () => {
        patchNote(currentUser.uid, n.id, { pinned: !n.pinned }).catch((err) => addLog("Could not pin note", err, true));
      }),
      btn("btn btn-small", "Edit", () => {
        editingNoteId = n.id;
        $("noteTitle").value = n.title || "";
        $("noteText").value = n.text || "";
        $("noteVaultType").value = n.vaultType || "general";
        $("noteFolder").value = n.folderId || "";
        $("noteSubject").value = n.subjectId || "";
        $("noteTags").value = (n.tags || []).join(", ");
        $("cornellBuilder").textContent = "";
        (n.cornell || []).forEach((qa) => addCornellRow(qa.q, qa.a));
        $("saveNoteBtn").textContent = "Update note";
        $("cancelEditBtn").classList.remove("hidden");
        $("noteTitle").focus();
      }),
      btn("btn btn-small btn-danger", "Trash", () => {
        if (!confirm(`Move "${n.title || "Untitled"}" to Universal Trash?`)) return;
        patchNote(currentUser.uid, n.id, { deleted: true })
          .then(() => setStatus("noteStatus", "Moved note to Universal Trash.", "success"))
          .catch((err) => addLog("Could not trash note", err, true));
      })
    );
    foot.appendChild(actions);
    card.appendChild(foot);
    list.appendChild(card);
  });
}

function initNotesUI() {
  $("addCornellRowBtn")?.addEventListener("click", () => addCornellRow());
  $("cancelEditBtn")?.addEventListener("click", resetNoteForm);
  $("noteSearch")?.addEventListener("input", renderNotes);
  $("noteFilterVault")?.addEventListener("change", renderNotes);

  $("noteForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    const title = ($("noteTitle")?.value || "").trim();
    const text = ($("noteText")?.value || "").trim();
    const cornell = readCornellRows();
    if (!title && !text && !cornell.length) {
      setStatus("noteStatus", "Write a title, note body, or at least one Cornell Q&A.", "error");
      return;
    }
    const tags = ($("noteTags")?.value || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const extra = {
      vaultType: $("noteVaultType")?.value || "general",
      folderId: $("noteFolder")?.value || "",
      subjectId: $("noteSubject")?.value || "",
      tags,
      cornell
    };

    try {
      if (editingNoteId) {
        await updateNote(currentUser.uid, editingNoteId, title, text, extra);
        setStatus("noteStatus", "Note updated.", "success");
      } else {
        await addNote(currentUser.uid, title, text, extra);
        setStatus("noteStatus", "Note saved.", "success");
      }
      resetNoteForm();
    } catch (err) {
      setStatus("noteStatus", "Could not save note.", "error");
      addLog("Note save failed", err, true);
    }
  });
}

// --- 10. TAB 6: MISTAKE NOTEBOOK & VOCAB FLASHCARDS ---
function renderMistakes() {
  const list = $("mistakesList");
  if (!list) return;
  list.textContent = "";

  const filter = $("mistakeFilter")?.value || "open";
  const now = Date.now();
  const items = getOSState().mistakes.items.filter((m) => {
    if (filter === "open") return !m.resolved;
    if (filter === "resolved") return Boolean(m.resolved);
    if (filter === "due") return !m.resolved && (!m.nextReviewMs || m.nextReviewMs <= now);
    return true;
  });

  if (!items.length) {
    list.appendChild(el("div", "empty-state", "No mistakes in this view. Every mock test mistake you log here becomes guaranteed marks."));
    return;
  }

  items.forEach((m) => {
    const card = el("div", "item-card");
    const top = el("div", "item-top");
    top.append(
      el("h3", "item-title", m.question),
      el("span", "tag-pill " + (m.resolved ? "success" : "warn"), m.resolved ? "Resolved" : `Box ${m.box || 1}`)
    );
    const meta = el("div", "small-meta", `${subjectNameById(m.subjectId)}${m.topic ? " · " + m.topic : ""} · ${m.reason || "Concept gap"}`);
    card.append(top, meta);

    if (m.yourAnswer) card.appendChild(el("p", "small-meta", `Wrong pick: ${m.yourAnswer}`));
    card.appendChild(el("p", "item-body", `✅ ${m.correctAnswer}`));

    const foot = el("div", "item-footer");
    const nextDue = m.nextReviewMs ? new Date(m.nextReviewMs).toLocaleDateString() : "Due now";
    foot.appendChild(el("span", "small-meta", m.resolved ? "Mastered" : `Next review: ${nextDue}`));

    const acts = el("div", "btn-row");
    if (!m.resolved) {
      acts.append(
        btn("btn btn-small btn-danger", "Again (Box 1)", () => {
          mutateMistakes((arr) => arr.map((x) => (x.id === m.id ? { ...x, box: 1, nextReviewMs: nextLeitnerMs(1) } : x)));
        }),
        btn("btn btn-small btn-success", "Reviewed (+1 Box)", () => {
          const nextBox = Math.min(5, (m.box || 1) + 1);
          mutateMistakes((arr) => arr.map((x) => (x.id === m.id ? { ...x, box: nextBox, nextReviewMs: nextLeitnerMs(nextBox) } : x)));
        }),
        btn("btn btn-small", "Resolve", () => {
          mutateMistakes((arr) => arr.map((x) => (x.id === m.id ? { ...x, resolved: true, box: 5 } : x)));
        })
      );
    } else {
      acts.append(
        btn("btn btn-small", "Re-open", () => {
          mutateMistakes((arr) => arr.map((x) => (x.id === m.id ? { ...x, resolved: false, box: 1, nextReviewMs: Date.now() } : x)));
        })
      );
    }
    acts.append(
      btn("btn btn-small btn-danger", "Delete", () => {
        mutateMistakes((arr) => arr.filter((x) => x.id !== m.id));
      })
    );
    foot.appendChild(acts);
    card.appendChild(foot);
    list.appendChild(card);
  });
}

function renderVocab() {
  const list = $("vocabList");
  if (!list) return;
  list.textContent = "";

  const filter = $("vocabFilter")?.value || "all";
  const now = Date.now();
  const words = getOSState().vocab.words.filter((w) => {
    if (filter === "due") return !w.nextReviewMs || w.nextReviewMs <= now;
    if (filter !== "all") return (w.category || "english") === filter;
    return true;
  });

  if (!words.length) {
    list.appendChild(el("div", "empty-state", "No vocab or GK facts yet. Add high-yield words, idioms, or Constitution articles above."));
    return;
  }

  words.forEach((w) => {
    const card = el("div", "item-card");
    const top = el("div", "item-top");
    top.append(
      el("h3", "item-title", w.term),
      el("span", "tag-pill primary", `${w.category || "english"} · Box ${w.box || 1}`)
    );
    card.append(top, el("p", "item-body", w.meaning));
    if (w.example) card.appendChild(el("p", "small-meta", w.example));

    const foot = el("div", "item-footer");
    foot.append(
      el("span", "small-meta", w.nextReviewMs ? `Next: ${new Date(w.nextReviewMs).toLocaleDateString()}` : "Due now"),
      btn("btn btn-small btn-danger", "Delete", () => {
        mutateVocab((arr) => arr.filter((x) => x.id !== w.id));
      })
    );
    card.appendChild(foot);
    list.appendChild(card);
  });
}

function showFlashcard() {
  const box = $("flashcardBox");
  if (!box) return;
  if (!flashQueue.length || flashIndex >= flashQueue.length) {
    box.classList.add("hidden");
    setStatus("vocabStatus", "Flashcard drill complete!", "success");
    return;
  }
  const w = flashQueue[flashIndex];
  box.classList.remove("hidden");
  $("flashProgress").textContent = `Card ${flashIndex + 1} of ${flashQueue.length} · Box ${w.box || 1}`;
  $("flashCat").textContent = w.category || "english";
  $("flashTerm").textContent = w.term;
  $("flashMeaning").textContent = w.meaning;
  $("flashExample").textContent = w.example || "";
  $("flashBack").classList.add("hidden");
  $("flashFlipBtn").classList.remove("hidden");
  $("flashAgainBtn").classList.add("hidden");
  $("flashGoodBtn").classList.add("hidden");
  $("flashMasterBtn").classList.add("hidden");
}

function gradeFlashcard(targetBox) {
  const w = flashQueue[flashIndex];
  if (w) {
    const nextBox = Math.max(1, Math.min(5, targetBox));
    mutateVocab((arr) =>
      arr.map((x) => (x.id === w.id ? { ...x, box: nextBox, nextReviewMs: nextLeitnerMs(nextBox) } : x))
    );
  }
  flashIndex += 1;
  showFlashcard();
}

function initVaultUI() {
  $("mistakeForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const question = ($("mistakeQuestion")?.value || "").trim();
    const correctAnswer = ($("mistakeCorrectAns")?.value || "").trim();
    if (!question || !correctAnswer) return;
    mutateMistakes((arr) => [
      {
        id: makeId("mst"),
        subjectId: $("mistakeSubject")?.value || "",
        topic: ($("mistakeTopic")?.value || "").trim(),
        reason: $("mistakeReason")?.value || "Concept gap",
        question,
        yourAnswer: ($("mistakeYourAns")?.value || "").trim(),
        correctAnswer,
        box: 1,
        resolved: false,
        nextReviewMs: nextLeitnerMs(1),
        createdAtMs: Date.now()
      },
      ...arr
    ]);
    $("mistakeForm").reset();
    setStatus("mistakeStatus", "Mistake logged to Box 1 (1-day review).", "success");
  });
  $("mistakeFilter")?.addEventListener("change", renderMistakes);

  $("vocabForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const term = ($("vocabTerm")?.value || "").trim();
    const meaning = ($("vocabMeaning")?.value || "").trim();
    if (!term || !meaning) return;
    mutateVocab((arr) => [
      {
        id: makeId("voc"),
        term,
        meaning,
        category: $("vocabCat")?.value || "english",
        example: ($("vocabExample")?.value || "").trim(),
        box: 1,
        nextReviewMs: Date.now(),
        createdAtMs: Date.now()
      },
      ...arr
    ]);
    $("vocabForm").reset();
    setStatus("vocabStatus", "Added to Vocab & Facts Vault.", "success");
  });
  $("vocabFilter")?.addEventListener("change", renderVocab);

  $("vocabFlashBtn")?.addEventListener("click", () => {
    const all = getOSState().vocab.words;
    if (!all.length) {
      setStatus("vocabStatus", "Add a few words or GK facts first to start a flashcard drill.", "error");
      return;
    }
    const now = Date.now();
    const due = all.filter((w) => !w.nextReviewMs || w.nextReviewMs <= now);
    flashQueue = (due.length ? due : all).slice(0, 25);
    flashIndex = 0;
    showFlashcard();
  });

  $("flashFlipBtn")?.addEventListener("click", () => {
    $("flashBack").classList.remove("hidden");
    $("flashFlipBtn").classList.add("hidden");
    $("flashAgainBtn").classList.remove("hidden");
    $("flashGoodBtn").classList.remove("hidden");
    $("flashMasterBtn").classList.remove("hidden");
  });
  $("flashAgainBtn")?.addEventListener("click", () => gradeFlashcard(1));
  $("flashGoodBtn")?.addEventListener("click", () => {
    const w = flashQueue[flashIndex];
    gradeFlashcard((w?.box || 1) + 1);
  });
  $("flashMasterBtn")?.addEventListener("click", () => gradeFlashcard(5));
  $("flashCloseBtn")?.addEventListener("click", () => $("flashcardBox")?.classList.add("hidden"));
}

// --- 11. TAB 7: BCS EXAM SIMULATOR (-0.50 NEGATIVE MARKING) ---
function saveExamRecord(record) {
  mutateWorkspace((ws) => ({
    ...ws,
    exams: [record, ...ws.exams]
  }));
  addLog(`Saved exam: ${record.title} (${record.netScore}/${record.total})`, null, false);
}

function renderExamHistory() {
  const list = $("examHistoryList");
  if (!list) return;
  list.textContent = "";

  const exams = getOSState().workspace.exams;
  if (!exams.length) {
    list.appendChild(el("div", "empty-state", "No exam logs yet. Run a Timed OMR test or log an offline mock score above."));
    return;
  }

  exams.forEach((ex) => {
    const card = el("div", "item-card");
    const top = el("div", "item-top");
    const acc = ex.correct + ex.wrong > 0 ? Math.round((ex.correct / (ex.correct + ex.wrong)) * 100) : 0;
    top.append(
      el("h3", "item-title", ex.title),
      el("span", "tag-pill primary", `Net: ${ex.netScore} / ${ex.total}`)
    );
    card.append(
      top,
      el("div", "small-meta", `✅ Right: ${ex.correct} · ❌ Wrong: ${ex.wrong} (-${(ex.wrong * (ex.negMark ?? 0.5)).toFixed(2)}) · ⏭ Skipped: ${ex.skipped} · Accuracy: ${acc}%`)
    );
    const foot = el("div", "item-footer");
    foot.append(
      el("span", "small-meta", `${ex.date || ""} ${ex.subjectId ? "· " + subjectNameById(ex.subjectId).split(" (")[0] : ""}`),
      btn("btn btn-small btn-danger", "Delete", () => {
        mutateWorkspace((ws) => ({
          ...ws,
          exams: ws.exams.filter((x) => x.id !== ex.id)
        }));
      })
    );
    card.appendChild(foot);
    list.appendChild(card);
  });
}

function renderOmrGrid() {
  const grid = $("examOmrGrid");
  if (!grid || !activeExam) return;
  grid.textContent = "";
  for (let i = 1; i <= activeExam.total; i++) {
    const row = el("div", "omr-row");
    row.appendChild(el("span", "omr-num", `${i}.`));
    const opts = el("div", "omr-opts");
    ["A", "B", "C", "D"].forEach((letter) => {
      const b = btn("omr-btn" + (activeExam.picks[i] === letter ? " picked" : ""), letter, () => {
        activeExam.picks[i] = activeExam.picks[i] === letter ? "" : letter;
        renderOmrGrid();
      });
      opts.appendChild(b);
    });
    row.appendChild(opts);
    grid.appendChild(row);
  }
}

function startExamTimer() {
  clearInterval(examTimerInterval);
  examTimerInterval = setInterval(() => {
    if (!activeExam) return;
    activeExam.remainingSecs -= 1;
    $("examClock").textContent = formatClock(activeExam.remainingSecs);
    if (activeExam.remainingSecs <= 0) {
      finishActiveExam();
    }
  }, 1000);
}

function finishActiveExam() {
  if (!activeExam) return;
  clearInterval(examTimerInterval);
  examTimerInterval = null;

  const answered = Object.values(activeExam.picks).filter(Boolean).length;
  const skipped = activeExam.total - answered;
  const rawCorrect = prompt(`OMR finished! You answered ${answered} of ${activeExam.total} (skipped ${skipped}).\nHow many answers were CORRECT?`, String(answered));
  if (rawCorrect === null) {
    if (activeExam.remainingSecs > 0) startExamTimer();
    return;
  }
  const correct = Math.max(0, Math.min(answered, Number(rawCorrect) || 0));
  const wrong = Math.max(0, answered - correct);
  const netScore = Number((correct - wrong * activeExam.negMark).toFixed(2));

  const record = {
    id: makeId("exm"),
    title: activeExam.title,
    subjectId: activeExam.subjectId,
    total: activeExam.total,
    correct,
    wrong,
    skipped,
    negMark: activeExam.negMark,
    netScore,
    date: todayKey(),
    createdAtMs: Date.now()
  };
  saveExamRecord(record);

  const box = $("examResultBox");
  if (box) {
    box.textContent = "";
    box.classList.remove("hidden");
    box.appendChild(el("h2", "", `Result: ${record.title} — Net Score ${record.netScore} / ${record.total}`));
    box.appendChild(el("p", "muted", `Correct: ${correct} | Wrong: ${wrong} (-${(wrong * activeExam.negMark).toFixed(2)}) | Skipped: ${skipped}`));
    const row = el("div", "btn-row");
    row.append(
      btn("btn btn-primary btn-small", "Log Wrong Questions to Mistake Notebook", () => {
        if ($("mistakeTopic")) $("mistakeTopic").value = record.title;
        if ($("mistakeSubject") && record.subjectId) $("mistakeSubject").value = record.subjectId;
        switchTab("vault");
        $("mistakeQuestion")?.focus();
      }),
      btn("btn btn-small", "Dismiss", () => box.classList.add("hidden"))
    );
    box.appendChild(row);
  }

  activeExam = null;
  $("examArena")?.classList.add("hidden");
}

function initExamUI() {
  $("examSetupForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const total = Math.max(5, Math.min(200, Number($("examQCount")?.value) || 50));
    const mins = Math.max(5, Math.min(180, Number($("examMins")?.value) || 30));
    const negMark = Math.max(0, Math.min(1, Number($("examNegMark")?.value ?? 0.5)));
    activeExam = {
      title: ($("examTitle")?.value || "BCS Model Test").trim(),
      subjectId: $("examSubject")?.value || "",
      total,
      negMark,
      remainingSecs: mins * 60,
      picks: {}
    };
    $("examArenaTitle").textContent = `${activeExam.title} (${total} Q · -${negMark})`;
    $("examClock").textContent = formatClock(activeExam.remainingSecs);
    $("examArena").classList.remove("hidden");
    $("examResultBox")?.classList.add("hidden");
    renderOmrGrid();

    startExamTimer();
  });

  $("examFinishBtn")?.addEventListener("click", finishActiveExam);
  $("examAbortBtn")?.addEventListener("click", () => {
    if (!confirm("Cancel this OMR exam?")) return;
    clearInterval(examTimerInterval);
    examTimerInterval = null;
    activeExam = null;
    $("examArena")?.classList.add("hidden");
  });

  $("examManualForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = ($("manualTitle")?.value || "Offline Mock").trim();
    const total = Math.max(1, Number($("manualTotal")?.value) || 200);
    const correct = Math.max(0, Math.min(total, Number($("manualCorrect")?.value) || 0));
    const wrong = Math.max(0, Math.min(total - correct, Number($("manualWrong")?.value) || 0));
    const skipped = Math.max(0, total - correct - wrong);
    const netScore = Number((correct - wrong * 0.5).toFixed(2));
    saveExamRecord({
      id: makeId("exm"),
      title,
      subjectId: "",
      total,
      correct,
      wrong,
      skipped,
      negMark: 0.5,
      netScore,
      date: todayKey(),
      createdAtMs: Date.now()
    });
    $("examManualForm").reset();
    $("manualTotal").value = "200";
  });
}

// --- 12. Bootstrapping, Auth, PWA & Modals ---
function renderAllOS() {
  syncDynamicSelects();
  renderToday();
  renderShelf();
  renderSyllabus();
  renderMistakes();
  renderVocab();
  renderExamHistory();
  renderNotes();
}

function initShellEvents() {
  // Navigation tabs
  document.querySelectorAll(".nav-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => switchTab(tabBtn.getAttribute("data-tab")));
  });

  // System Log Modal
  $("logBtn")?.addEventListener("click", () => {
    unreadErrors = 0;
    renderLogs();
    $("logModal")?.classList.remove("hidden");
  });
  $("closeLogBtn")?.addEventListener("click", () => $("logModal")?.classList.add("hidden"));
  $("clearLogBtn")?.addEventListener("click", () => {
    logs.length = 0;
    unreadErrors = 0;
    renderLogs();
  });
  $("copyLogBtn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(logs.map((l) => l.text).join("\n"));
      $("copyLogBtn").textContent = "Copied!";
      setTimeout(() => { $("copyLogBtn").textContent = "Copy"; }, 1200);
    } catch {}
  });

  // Auth buttons
  $("signInBtn")?.addEventListener("click", async () => {
    setStatus("authStatus", "Opening Google sign-in...", "");
    try {
      await signInWithGoogle();
      setStatus("authStatus", "", "");
    } catch (err) {
      setStatus("authStatus", err?.message || "Sign-in failed.", "error");
      addLog("Google sign-in failed", err, true);
    }
  });

  $("signOutBtn")?.addEventListener("click", async () => {
    try {
      await signOutUser();
    } catch (err) {
      addLog("Sign-out failed", err, true);
    }
  });

  $("copyUidBtn")?.addEventListener("click", async () => {
    if (!currentUser) return;
    try {
      await navigator.clipboard.writeText(currentUser.uid);
      setStatus("homeStatus", "UID copied to clipboard.", "success");
    } catch {
      setStatus("homeStatus", "Select and copy the UID manually.", "");
    }
  });

  // Online / Offline indicator
  window.addEventListener("online", () => updateSyncBadge());
  window.addEventListener("offline", () => updateSyncBadge());

  // PWA Install Prompt
  let deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $("installBtn")?.classList.remove("hidden");
  });
  $("installBtn")?.addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $("installBtn")?.classList.add("hidden");
  });

  // Register Service Worker
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      addLog("Service Worker registration failed", err, true);
    });
  }
}

function boot() {
  renderLogs();
  initShellEvents();
  initTimerUI();
  initShelfUI();
  initSyllabusUI();
  initNotesUI();
  initVaultUI();
  initExamUI();
  initHub();

  onSettingsChange((s) => {
    applyLanguage(s.lang || "bilingual");
    renderToday();
    const badge = $("storageStatusBadge");
    if (badge) {
      const persisted = getStorageStatus();
      badge.textContent = persisted === true ? "Persistent offline storage" : "Offline cache active";
    }
  });

  onOSStateChange(() => {
    renderAllOS();
  });

  watchAuth((user) => {
    currentUser = user || null;
    $("loadingView")?.classList.add("hidden");

    if (stopNotesWatch) {
      stopNotesWatch();
      stopNotesWatch = null;
    }

    if (currentUser && ALLOWED_UID && currentUser.uid !== ALLOWED_UID) {
      notesCache = [];
      stopOSState();
      $("homeView")?.classList.add("hidden");
      $("osNav")?.classList.add("hidden");
      $("loginView")?.classList.remove("hidden");
      setStatus("authStatus", "Private site: This Google account is not authorized.", "error");
      addLog("Blocked unauthorized sign-in attempt: " + (currentUser.email || currentUser.uid), null, true);
      currentUser = null;
      updateSyncBadge();
      signOutUser().catch((err) => addLog("Auto sign-out failed", err, true));
      return;
    }

    if (!currentUser) {
      notesCache = [];
      stopOSState();
      $("homeView")?.classList.add("hidden");
      $("osNav")?.classList.add("hidden");
      $("loginView")?.classList.remove("hidden");
      updateSyncBadge();
      return;
    }

    setStatus("authStatus", "", "");
    $("loginView")?.classList.add("hidden");
    $("homeView")?.classList.remove("hidden");
    $("osNav")?.classList.remove("hidden");
    if ($("userName")) $("userName").textContent = currentUser.displayName || "BCS Aspirant";
    if ($("userEmail")) $("userEmail").textContent = currentUser.email || "";
    if ($("userUid")) $("userUid").textContent = currentUser.uid;

    askToKeepData();
    setTimeout(() => {
      const badge = $("storageStatusBadge");
      if (badge) {
        const persisted = getStorageStatus();
        badge.textContent = persisted === true ? "Persistent offline storage" : "Offline cache active";
      }
    }, 1500);
    startOSState(currentUser.uid);

    stopNotesWatch = watchNotes(
      currentUser.uid,
      (list, meta) => {
        notesCache = list;
        updateSyncBadge(meta);
        renderNotes();
      },
      (err) => {
        addLog("Could not sync notes", err, true);
        updateSyncBadge();
      }
    );

    const hashTab = (location.hash || "").replace("#", "");
    const validTabs = ["today", "shelf", "apps", "syllabus", "notes", "vault", "exam", "settings"];
    switchTab(validTabs.includes(hashTab) ? hashTab : "today");
    updateSyncBadge();
  });
}

boot();
