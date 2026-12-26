// os-state.js - Offline-first StudyHub OS v2 state manager (books, folders, syllabus, roadmap, sessions, exams, mistakes, vocab)
import { db, doc, setDoc, onSnapshot } from "./firebase.js";
import { addLog } from "./app.js";

const SAVE_DELAY_MS = 800;

export function makeId(prefix = "id") {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
}

export function todayKey(date = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate());
}

export function defaultFolders() {
  const now = Date.now();
  return [
    { id: "fld_bangla", name: "Bangla (বাংলা)", icon: "📕", color: "#dc2626", createdAtMs: now },
    { id: "fld_english", name: "English", icon: "📘", color: "#2563eb", createdAtMs: now },
    { id: "fld_bd", name: "Bangladesh Affairs", icon: "🇧🇩", color: "#16a34a", createdAtMs: now },
    { id: "fld_intl", name: "International Affairs", icon: "🌍", color: "#0891b2", createdAtMs: now },
    { id: "fld_math", name: "Math & Mental Ability", icon: "📐", color: "#9333ea", createdAtMs: now },
    { id: "fld_science", name: "Science & ICT", icon: "🔬", color: "#ea580c", createdAtMs: now },
    { id: "fld_ethics", name: "Ethics & Geography", icon: "⚖️", color: "#ca8a04", createdAtMs: now },
    { id: "fld_written", name: "Written & Viva", icon: "✍️", color: "#4f46e5", createdAtMs: now }
  ];
}

function topic(id, title) {
  return {
    id,
    title,
    status: "todo", // todo | learning | revised | mastered
    confidence: 0,
    revisionCount: 0,
    lastReviewedMs: 0,
    nextReviewMs: 0
  };
}

// Updated 50th/51st BCS Preliminary (200) & Written (900) syllabus blueprint
export function defaultSyllabus() {
  return [
    {
      id: "sub_bangla",
      stage: "preli",
      name: "Bangla Language & Literature",
      bn: "বাংলা ভাষা ও সাহিত্য",
      marks: 30,
      writtenMarks: 200,
      folderId: "fld_bangla",
      topics: [
        topic("bn_1", "প্রাচীন ও মধ্যযুগ (চর্যাপদ, শ্রীকৃষ্ণকীর্তন, মঙ্গলকাব্য, বৈষ্ণব পদাবলি)"),
        topic("bn_2", "আধুনিক যুগ ও শীর্ষ ২০ সাহিত্যিক (রবীন্দ্র, নজরুল, মধুসূদন, বঙ্কিম, জীবনানন্দ)"),
        topic("bn_3", "ধ্বনি, বর্ণ, সন্ধি, সমাস, কারক ও প্রকৃতি-প্রত্যয়"),
        topic("bn_4", "বানান ও বাক্যশুদ্ধি, সমার্থক-বিপরীত শব্দ, বাগধারা ও এককথায় প্রকাশ"),
        topic("bn_5", "লিখিত: ভাবসম্প্রসারণ, সারমর্ম, অনুবাদ ও প্রবন্ধ অনুশীলন")
      ]
    },
    {
      id: "sub_english",
      stage: "preli",
      name: "English Language & Literature",
      bn: "ইংরেজি ভাষা ও সাহিত্য",
      marks: 30,
      writtenMarks: 200,
      folderId: "fld_english",
      topics: [
        topic("en_1", "Parts of Speech, Determiners, Phrases & Clauses"),
        topic("en_2", "Subject-Verb Agreement, Right Form of Verbs, Voice & Narration"),
        topic("en_3", "Prepositions, Sentence Correction, Transformation & Conditionals"),
        topic("en_4", "Vocabulary, Idioms, Root Words & One-word Substitution"),
        topic("en_5", "Literature: Elizabethan (Shakespeare), Romantic, Victorian & Modern"),
        topic("en_6", "Written: Free-hand Writing, Summary, Translation (50) & Essay")
      ]
    },
    {
      id: "sub_bd",
      stage: "preli",
      name: "Bangladesh Affairs",
      bn: "বাংলাদেশ বিষয়াবলি",
      marks: 25,
      writtenMarks: 200,
      folderId: "fld_bd",
      topics: [
        topic("bd_1", "১৯৪৭–১৯৭১ ধারাবাহিক ইতিহাস, ভাষা আন্দোলন ও মুক্তিযুদ্ধ"),
        topic("bd_2", "বাংলাদেশের সংবিধান (অনুচ্ছেদ ১–৪৭, তফসিল ও সংশোধনী)"),
        topic("bd_3", "ভৌগোলিক অবস্থান, নদ-নদী, কৃষি ও সম্পদ"),
        topic("bd_4", "অর্থনৈতিক সমীক্ষা, বাজেট, জনশুমারি ও উন্নয়ন সূচক"),
        topic("bd_5", "প্রশাসন, বিচার বিভাগ, সংসদ ও পররাষ্ট্রনীতি")
      ]
    },
    {
      id: "sub_intl",
      stage: "preli",
      name: "International Affairs",
      bn: "আন্তর্জাতিক বিষয়াবলি",
      marks: 25,
      writtenMarks: 100,
      folderId: "fld_intl",
      topics: [
        topic("in_1", "জাতিসংঘ ও এর অঙ্গসংস্থা, বিশ্বব্যাংক, IMF, WTO"),
        topic("in_2", "আঞ্চলিক জোট (SAARC, ASEAN, EU, BIMSTEC, OIC, NATO, BRICS)"),
        topic("in_3", "বৈশ্বিক ভূ-রাজনীতি, প্রণালি, সীমারেখা ও সমসাময়িক সংকট"),
        topic("in_4", "আন্তর্জাতিক চুক্তি, জলবায়ু সম্মেলন (COP) ও মানবাধিকার"),
        topic("in_5", "লিখিত: Conceptual Notes (40), Analytical (30) & Case Study (30)")
      ]
    },
    {
      id: "sub_math",
      stage: "preli",
      name: "Mathematical Reasoning",
      bn: "গাণিতিক যুক্তি",
      marks: 20,
      writtenMarks: 50,
      folderId: "fld_math",
      topics: [
        topic("mt_1", "বাস্তব সংখ্যা, ল.সা.গু-গ.সা.গু, শতকরা, লাভ-ক্ষতি ও সুদকষা"),
        topic("mt_2", "বীজগাণিতিক সূত্র, উৎপাদক, সূচক-লগারিদম ও সমীকরণ-অসমতা"),
        topic("mt_3", "সমান্তর ও গুণোত্তর ধারা, সেট, বিন্যাস-সমাবেশ ও সম্ভাব্যতা"),
        topic("mt_4", "জ্যামিতি: রেখা, কোণ, ত্রিভুজ, বৃত্ত ও পরিমিতি (বোর্ড বই ৯ম-১০ম)")
      ]
    },
    {
      id: "sub_mental",
      stage: "preli",
      name: "Mental Ability",
      bn: "মানসিক দক্ষতা",
      marks: 15,
      writtenMarks: 50,
      folderId: "fld_math",
      topics: [
        topic("mn_1", "Verbal Reasoning, Analogy, Coding-Decoding & Blood Relation"),
        topic("mn_2", "Number Series, Missing Numbers, Clock, Calendar & Direction"),
        topic("mn_3", "Mirror/Water Image, Spatial Patterns & Mechanical Reasoning"),
        topic("mn_4", "Spelling & Language Puzzle (Bangla & English)")
      ]
    },
    {
      id: "sub_science",
      stage: "preli",
      name: "General Science",
      bn: "সাধারণ বিজ্ঞান",
      marks: 15,
      writtenMarks: 60,
      folderId: "fld_science",
      topics: [
        topic("sc_1", "ভৌত বিজ্ঞান: বল, কাজ-শক্তি, আলো, শব্দ, চুম্বক ও তড়িৎ"),
        topic("sc_2", "রসায়ন: পদার্থের অবস্থা, অ্যাসিড-ক্ষার, ধাতু-অধাতু ও দৈনন্দিন রসায়ন"),
        topic("sc_3", "জীববিজ্ঞান: কোষ, মানবদেহ, পুষ্টি-ভিটামিন, রোগ ও জেনেটিক্স")
      ]
    },
    {
      id: "sub_ict",
      stage: "preli",
      name: "Computer & IT",
      bn: "কম্পিউটার ও তথ্যপ্রযুক্তি",
      marks: 15,
      writtenMarks: 40,
      folderId: "fld_science",
      topics: [
        topic("ic_1", "কম্পিউটার সংগঠন, মেমোরি, অপারেটিং সিস্টেম ও নাম্বার সিস্টেম"),
        topic("ic_2", "নেটওয়ার্কিং, ইন্টারনেট, প্রোটোকল, ক্লাউড ও সাইবার নিরাপত্তা"),
        topic("ic_3", "ডাটাবেস, প্রোগ্রামিং বেসিক, AI ও ই-কমার্স (একাদশ-দ্বাদশ বোর্ড বই)")
      ]
    },
    {
      id: "sub_ethics",
      stage: "preli",
      name: "Ethics, Values & Good Governance",
      bn: "নৈতিকতা, মূল্যবোধ ও সুশাসন",
      marks: 15,
      writtenMarks: 0,
      folderId: "fld_ethics",
      topics: [
        topic("et_1", "মূল্যবোধ ও নৈতিকতার সংজ্ঞা, উৎস ও শ্রেণিবিভাগ"),
        topic("et_2", "সুশাসনের উপাদান, বিশ্বব্যাংক-জাতিসংঘের মানদণ্ড ও প্রতিবন্ধকতা"),
        topic("et_3", "নাগরিক অধিকার, কর্তব্য, দুর্নীতি দমন ও নৈতিক দার্শনিক মতবাদ")
      ]
    },
    {
      id: "sub_geo",
      stage: "preli",
      name: "Geography, Environment & Disaster",
      bn: "ভূগোল, পরিবেশ ও দুর্যোগ ব্যবস্থাপনা",
      marks: 10,
      writtenMarks: 0,
      folderId: "fld_ethics",
      topics: [
        topic("ge_1", "বাংলাদেশ ও অঞ্চলভিত্তিক ভৌগোলিক অবস্থান ও জলবায়ু"),
        topic("ge_2", "বায়ুমণ্ডল, বারিমণ্ডল, পরিবেশ দূষণ ও জীববৈচিত্র্য"),
        topic("ge_3", "দুর্যোগ ব্যবস্থাপনা চক্র, ঘূর্ণিঝড়, বন্যা, ভূমিকম্প ও সেন্ডাই ফ্রেমওয়ার্ক")
      ]
    }
  ];
}

export function defaultRoadmap() {
  return [
    { id: "rm_1", phase: "Phase 1", title: "Syllabus Mapping & 10th–50th BCS Question Bank Reverse Engineering", done: false },
    { id: "rm_2", phase: "Phase 2", title: "Board Books Foundation (Class 9–10 Bangla Grammar, Math, Science & 11–12 ICT)", done: false },
    { id: "rm_3", phase: "Phase 3", title: "Core High-Yield Zone Mastery (Math 20 + Mental 15 + Science 15 + ICT 15 = 65)", done: false },
    { id: "rm_4", phase: "Phase 4", title: "Integrated Preli + Written Notes (Constitution, Translation, Free-Hand English)", done: false },
    { id: "rm_5", phase: "Phase 5", title: "50+ Timed Full 200-Mark Mock Tests with Mistake Notebook Loop", done: false },
    { id: "rm_6", phase: "Phase 6", title: "Written 900-Mark Drill + 100-Mark Viva Readiness", done: false }
  ];
}

export function defaultBooks() {
  const now = Date.now();
  return [
    {
      id: "bk_qbank",
      title: "10th–50th BCS Preliminary Question Bank",
      author: "Professor's / Oracle / MP3",
      subjectId: "sub_bd",
      folderId: "fld_bd",
      totalPages: 600,
      currentPage: 0,
      status: "reading",
      priority: "core",
      notes: "Reverse engineer repeated topics first.",
      updatedAtMs: now
    },
    {
      id: "bk_bn_gram",
      title: "বাংলা ভাষার ব্যাকরণ (৯ম–১০ম শ্রেণি বোর্ড বই)",
      author: "NCTB (Old Edition)",
      subjectId: "sub_bangla",
      folderId: "fld_bangla",
      totalPages: 240,
      currentPage: 0,
      status: "reading",
      priority: "core",
      notes: "Primary source for Bangla grammar MCQs.",
      updatedAtMs: now
    },
    {
      id: "bk_math",
      title: "সাধারণ গণিত (৯ম–১০ম শ্রেণি বোর্ড বই)",
      author: "NCTB",
      subjectId: "sub_math",
      folderId: "fld_math",
      totalPages: 340,
      currentPage: 0,
      status: "planned",
      priority: "core",
      notes: "Golden 20-mark zone foundation.",
      updatedAtMs: now
    }
  ];
}

function emptyWorkspace() {
  return {
    schemaVersion: 2,
    folders: defaultFolders(),
    books: defaultBooks(),
    syllabus: defaultSyllabus(),
    roadmap: defaultRoadmap(),
    sessions: [],
    exams: [],
    updatedAtMs: Date.now()
  };
}

function emptyMistakes() {
  return { schemaVersion: 2, items: [], updatedAtMs: Date.now() };
}

function emptyVocab() {
  return { schemaVersion: 2, words: [], updatedAtMs: Date.now() };
}

let uid = null;
let unsubs = [];
let state = {
  workspace: emptyWorkspace(),
  mistakes: emptyMistakes(),
  vocab: emptyVocab()
};

const listeners = new Set();
const pendingWrites = new Map(); // docId -> { timer, data }

function emit() {
  const snapshot = getOSState();
  for (const fn of listeners) {
    try { fn(snapshot); } catch (err) { console.error(err); }
  }
}

export function getOSState() {
  return {
    workspace: state.workspace,
    mistakes: state.mistakes,
    vocab: state.vocab
  };
}

export function onOSStateChange(fn) {
  listeners.add(fn);
  fn(getOSState());
  return () => listeners.delete(fn);
}

function writeDocNow(docId) {
  const job = pendingWrites.get(docId);
  if (!job) return;
  clearTimeout(job.timer);
  pendingWrites.delete(docId);
  if (!job.uid) return;
  setDoc(doc(db, "users", job.uid, "meta", docId), job.data, { merge: false })
    .catch((err) => addLog("Could not save OS state (" + docId + ")", err, true));
}

function scheduleWrite(docId, data) {
  if (!uid) return;
  const existing = pendingWrites.get(docId);
  if (existing) clearTimeout(existing.timer);
  const currentUid = uid;
  const payload = { ...data, schemaVersion: 2, updatedAtMs: Date.now() };
  const timer = setTimeout(() => writeDocNow(docId), SAVE_DELAY_MS);
  pendingWrites.set(docId, { uid: currentUid, data: payload, timer });
  if (document.visibilityState === "hidden") flushOS();
}

export function flushOS() {
  for (const docId of Array.from(pendingWrites.keys())) {
    writeDocNow(docId);
  }
}

function normalizeWorkspace(raw) {
  if (!raw || typeof raw !== "object") return emptyWorkspace();
  return {
    schemaVersion: 2,
    folders: Array.isArray(raw.folders) && raw.folders.length ? raw.folders : defaultFolders(),
    books: Array.isArray(raw.books) ? raw.books : defaultBooks(),
    syllabus: Array.isArray(raw.syllabus) && raw.syllabus.length ? raw.syllabus : defaultSyllabus(),
    roadmap: Array.isArray(raw.roadmap) && raw.roadmap.length ? raw.roadmap : defaultRoadmap(),
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    exams: Array.isArray(raw.exams) ? raw.exams : [],
    updatedAtMs: raw.updatedAtMs || Date.now()
  };
}

export function stopOSState() {
  flushOS();
  unsubs.forEach((fn) => { try { fn(); } catch {} });
  unsubs = [];
  uid = null;
  state = {
    workspace: emptyWorkspace(),
    mistakes: emptyMistakes(),
    vocab: emptyVocab()
  };
  emit();
}

export function startOSState(userId) {
  stopOSState();
  uid = userId;
  if (!uid) return;

  const watchMeta = (docId, onSnap) => {
    const unsub = onSnapshot(
      doc(db, "users", uid, "meta", docId),
      (snap) => {
        if (pendingWrites.has(docId)) return; // local write is newer
        onSnap(snap.exists() ? snap.data() : null);
        emit();
      },
      (err) => addLog("Could not sync OS data (" + docId + ")", err, true)
    );
    unsubs.push(unsub);
  };

  watchMeta("os_workspace", (data) => {
    if (!data) {
      state.workspace = emptyWorkspace();
      scheduleWrite("os_workspace", state.workspace);
    } else {
      state.workspace = normalizeWorkspace(data);
    }
  });

  watchMeta("os_mistakes", (data) => {
    state.mistakes = data && Array.isArray(data.items)
      ? { schemaVersion: 2, items: data.items, updatedAtMs: data.updatedAtMs || Date.now() }
      : emptyMistakes();
  });

  watchMeta("os_vocab", (data) => {
    state.vocab = data && Array.isArray(data.words)
      ? { schemaVersion: 2, words: data.words, updatedAtMs: data.updatedAtMs || Date.now() }
      : emptyVocab();
  });
}

// Mutation helpers
export function mutateWorkspace(updater) {
  const next = updater({
    ...state.workspace,
    folders: state.workspace.folders.slice(),
    books: state.workspace.books.slice(),
    syllabus: state.workspace.syllabus.map((s) => ({ ...s, topics: s.topics.map((t) => ({ ...t })) })),
    roadmap: state.workspace.roadmap.map((r) => ({ ...r })),
    sessions: state.workspace.sessions.slice(),
    exams: state.workspace.exams.slice()
  });
  state.workspace = { ...next, updatedAtMs: Date.now() };
  scheduleWrite("os_workspace", state.workspace);
  emit();
}

export function mutateMistakes(updater) {
  const items = updater(state.mistakes.items.map((m) => ({ ...m })));
  state.mistakes = { schemaVersion: 2, items, updatedAtMs: Date.now() };
  scheduleWrite("os_mistakes", state.mistakes);
  emit();
}

export function mutateVocab(updater) {
  const words = updater(state.vocab.words.map((w) => ({ ...w })));
  state.vocab = { schemaVersion: 2, words, updatedAtMs: Date.now() };
  scheduleWrite("os_vocab", state.vocab);
  emit();
}

// Leitner spaced-repetition intervals in days
const LEITNER_DAYS = [1, 3, 7, 14, 30];

export function nextLeitnerMs(box) {
  const idx = Math.max(0, Math.min(LEITNER_DAYS.length - 1, (box || 1) - 1));
  return Date.now() + LEITNER_DAYS[idx] * 86400000;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushOS();
});
window.addEventListener("pagehide", flushOS);
