// topic.js - one topic's page, finding topics (and doubts), exams, subjects and stage names
import { el, button, openSheet, closeSheet, toast, dayText } from "./ui.js";
import {
  getTopics, getSubjects, getExams, getEntries, getApps, updateTopic, setStage, markStudied,
  saveExam, deleteExam, saveSubject, getSettings, deleteField, builtinChanged, restoreBuiltin
} from "./study-data.js";
import { saveSettings } from "./settings.js";
import {
  openPage, stageName, stageNames, chips, select, field, input, area, check, box, muted, row, btn,
  ratingButtons, niceDay, subjectDot, meterBar
} from "./study.js";
import { startSession, editEntry, entryText } from "./session.js";

const BOXES = [["read", "Read"], ["notes", "Notes"], ["mcq", "MCQ"], ["r1", "Revision 1"], ["r2", "Revision 2"], ["r3", "Revision 3"]];

export const findTopic = (id) => getTopics().find((t) => t.id === id);
export const openApp = (id) => window.dispatchEvent(new CustomEvent("hub:open-app", { detail: id }));

export function rate(id, rating) {
  const { due } = markStudied(id, rating);
  toast("Saved. Next revision " + niceDay(due) + ".");
}

// One line for a topic in any list.
export function topicRow(topic, ...extra) {
  const title = el("span", { class: "row-title", text: topic.name });
  if (topic.info.hl) title.style.boxShadow = "inset 0 -0.55em " + topic.info.hl + "66";
  const open = button("row-name", undefined, () => openTopic(topic.id));
  open.append(title, el("small", {
    text: [topic.stars === undefined ? "" : topic.stars + "\u2605", topic.subjectName, stageName(topic.stage), topic.info.weak ? "weak" : "", topic.info.doubt ? "doubt" : ""]
      .filter(Boolean).join(", ")
  }));
  return el("div", { class: "item" }, subjectDot(topic.subject), open, ...extra);
}

const priorityText = (t) => (t.mixed ? "Mixed questions" : t.stars + "\u2605 priority") + ": "
  + (t.share ? "about " + t.share.toFixed(1) + " marks" : "almost no marks")
  + " per BCS preliminary, counted from past papers."
  + (t.subjectId === "eng" ? " Assumes 15 grammar and 15 literature marks (not officially confirmed)." : "");

export function openTopic(id) {
  const first = findTopic(id);
  if (!first) return;
  let more = false;
  openPage(first.name, () => {
    const t = findTopic(id);
    if (!t) return muted("This topic was deleted.");
    const i = t.info;
    const set = (patch) => updateTopic(id, patch);
    const done = BOXES.filter(([key]) => i.done[key]).length / 6;
    const history = getEntries().filter((e) => e.topic === id).reverse();

    const appNames = new Map(getApps().map((a) => [a.id, a.name]));
    const linked = i.apps.filter((a) => appNames.has(a));
    const apps = box("Study apps for this topic",
      ...linked.map((a) => el("div", { class: "item" },
        button("row-name", appNames.get(a), () => openApp(a)),
        button("link-btn", "Remove", () => set({ apps: i.apps.filter((x) => x !== a) })))),
      appNames.size > linked.length
        ? select([["", "Attach an app..."], ...[...appNames].filter(([a]) => !linked.includes(a))], "",
          (a) => a && set({ apps: [...linked, a] }), "Attach an app")
        : null);

    const label = input("text", i.label, "My label", (value) => set({ label: value }));
    label.setAttribute("list", "labelList");
    const color = input("color", i.hl || "#ffd84d", "Highlight colour", (value) => set({ hl: value }));
    const details = el("details", { class: "box", open: more, ontoggle: (e) => { more = e.target.open; } },
      el("summary", { text: "More marks: difficulty, priority, flags, time" }),
      el("p", { class: "field-label", text: "Difficulty" }),
      chips([[1, "Easy"], [2, "Medium"], [3, "Hard"]], i.diff, (v) => set({ diff: i.diff === v ? 0 : v })),
      el("p", { class: "field-label", text: "Priority" }),
      chips([[1, "Must"], [2, "Should"], [3, "Optional"]], i.pri, (v) => set({ pri: i.pri === v ? 0 : v })),
      el("div", { class: "checks" },
        check("Weak", i.weak, (v) => set({ weak: v })),
        check("Must memorise", i.mem, (v) => set({ mem: v })),
        check("Skip for now", i.skip, (v) => set({ skip: v }))),
      el("div", { class: "two" },
        field("Exam marks", input("number", i.marks || "", "Marks", (v) => set({ marks: Number(v) || 0 }))),
        field("Minutes needed", input("number", i.est || "", "Minutes", (v) => set({ est: Number(v) || 0 })))),
      field("My label", label),
      el("datalist", { id: "labelList" },
        ...[...new Set(getTopics().map((x) => x.info.label).filter(Boolean))].map((v) => el("option", { value: v }))),
      field("Highlight colour", color),
      i.hl ? btn("Remove highlight", () => set({ hl: "" })) : null);

    return [
      muted(t.subjectName),
      t.stars !== undefined || t.mixed ? muted(priorityText(t)) : null,
      chips(stageNames().map((name, v) => [v, name]), t.stage, (v) => setStage(id, v)),
      el("div", { class: "line" }, meterBar(done), el("small", { text: Math.round(done * 100) + "% done" })),
      row(button("btn btn-primary", "Start studying", () => startSession(id))),
      box("Studied or revised it? Say how it went", ratingButtons((r) => rate(id, r))),
      box("Steps", el("div", { class: "checks" },
        ...BOXES.map(([key, text]) => check(text, i.done[key], (v) => set({ done: { [key]: v } }))))),
      box("Key points and formulas", area(i.key, "Write the short points you must remember", (v) => set({ key: v }), 4)),
      apps,
      box("My doubt", area(i.doubt, "A question to solve later (leave empty if none)", (v) => set({ doubt: v.trim() }), 2)),
      details,
      box("History",
        muted("Studied " + (i.count || 0) + " times, revision round " + (i.round || 0) + "."
          + (i.first ? " First: " + niceDay(i.first) + "." : "")
          + (t.last ? " Last: " + niceDay(t.last) + "." : "")
          + (i.due ? " Next: " + niceDay(i.due) + "." : "")),
        ...history.slice(0, 30).map((e) => button("menu-item", niceDay(dayText(new Date(e.t))) + ": " + entryText(e), () => editEntry(e))),
        row(btn("Add a mistake", () => editEntry(null, { type: "mistake", topic: id, min: 0 })),
          btn("Add a test score", () => editEntry(null, { type: "score", topic: id }))))
    ];
  });
}

// ---------- find topics by any mark ----------

const MARKS = [
  ["", "Any mark", () => true], ["s9", "9\u2605 topics", (i, t) => t.stars === 9],
  ["s7", "7\u2605 and above", (i, t) => t.stars >= 7], ["s5", "5\u2605 and above", (i, t) => t.stars >= 5],
  ["weak", "Weak", (i) => i.weak], ["doubt", "Has a doubt", (i) => i.doubt],
  ["mem", "Must memorise", (i) => i.mem], ["must", "Priority: must", (i) => i.pri === 1],
  ["hard", "Hard", (i) => i.diff === 3], ["skip", "Skipped", (i) => i.skip], ["hl", "Highlighted", (i) => i.hl]
];

export function openFinder(mark = "") {
  const f = { exam: "", stage: "", mark, words: "" };
  const list = el("div", { class: "list" });
  const fill = () => {
    const found = getTopics(f.exam || undefined).filter((t) => {
      const has = f.mark.startsWith("label:") ? t.info.label === f.mark.slice(6)
        : MARKS.find(([key]) => key === f.mark)[2](t.info, t);
      return has && (f.stage === "" || t.stage === Number(f.stage)) && t.name.toLowerCase().includes(f.words);
    });
    if (/^s\d$/.test(f.mark)) found.sort((a, b) => b.stars - a.stars);
    list.replaceChildren(muted(found.length + " topics"), ...found.slice(0, 150).map((t) => el("div", {},
      topicRow(t),
      f.mark === "doubt" ? el("p", { class: "quote", text: t.info.doubt }) : null)));
  };
  openPage(mark === "doubt" ? "Doubt list" : "Find topics", () => {
    const labels = [...new Set(getTopics().map((t) => t.info.label).filter(Boolean))];
    const words = input("search", f.words, "Search topic names");
    words.addEventListener("input", () => { f.words = words.value.trim().toLowerCase(); fill(); });
    const pick = (key) => (v) => { f[key] = v; fill(); };
    fill();
    return [
      words,
      el("div", { class: "two" },
        select([["", "All exams"], ...getExams().map((e) => [e.id, e.name])], f.exam, pick("exam"), "Exam"),
        select([["", "Any stage"], ...stageNames().map((n, v) => [String(v), n])], f.stage, pick("stage"), "Stage")),
      select([...MARKS.map(([v, n]) => [v, n]), ...labels.map((l) => ["label:" + l, "Label: " + l])], f.mark, pick("mark"), "Mark"),
      list
    ];
  });
}

// ---------- exams and subjects ----------

// Delete an exam with everything in it, or keep its subjects in another one.
function examDeleteButtons(exam, exams) {
  const count = getSubjects(exam.id).length;
  const others = exams.filter((e) => e.id !== exam.id);
  const other = others.find((e) => e.id === "mine") || others[0];
  const back = exam.id === "bcs" ? "\n\nThe original BCS list can be brought back from this screen." : "";
  const ask = (question, moveTo) => { if (window.confirm(question)) deleteExam(exam.id, moveTo); };
  return row(
    btn(count ? "Delete exam and its subjects" : "Delete exam", () =>
      ask("Delete \"" + exam.name + "\"" + (count ? " and its " + count + " subjects with all topics?" : "?") + back), "btn-danger"),
    count ? btn("Delete exam, keep subjects", () =>
      ask("Delete \"" + exam.name + "\"? Its subjects move to " + other.name + ".", other.id)) : null);
}

export function openExams() {
  openPage("Exams and subjects", () => {
    const rewards = getSettings().rewards || {};
    const exams = getExams();
    const name = input("text", "", "New exam name, e.g. Lecturer viva");
    const date = input("date", "", "Exam date");
    return [
      muted("Change any name here. To delete a subject or topic, or add new ones, tap \u22ee or the + buttons on the Syllabus screen."),
      ...exams.map((exam) => box(null,
        field("Exam name", input("text", exam.name, "Exam name", (v) => v && saveExam(exam.id, { name: v }))),
        field("Exam date", input("date", exam.date, "Exam date", (v) => saveExam(exam.id, { date: v }))),
        ...getSubjects(exam.id).map((s) => {
          const icon = input("text", s.icon, "Icon", (v) => saveSubject(s.id, { icon: v }));
          icon.maxLength = 4;
          return el("div", { class: "subject-edit" },
            input("color", s.color || "#2f46b0", "Colour of " + s.name, (v) => saveSubject(s.id, { color: v })),
            icon,
            input("text", s.name, "Subject name", (v) => v && saveSubject(s.id, { n: v.slice(0, 100) })),
            input("text", rewards[s.id] || "", "My reward for finishing it", (v) => saveSettings({ rewards: { [s.id]: v } })));
        }),
        exams.length > 1 ? examDeleteButtons(exam, exams) : null)),
      box("Add an exam", name, date, button("btn btn-primary", "Add exam", () => {
        if (!name.value.trim()) return toast("Write the exam name first.");
        saveExam("", { name: name.value.trim(), date: date.value });
        document.activeElement.blur();
      })),
      builtinChanged() ? box("Original BCS list",
        muted("Brings back the BCS subjects and topics you deleted, renamed or moved. Your own items stay."),
        btn("Bring it back", () => { if (window.confirm("Bring back the original BCS list?")) restoreBuiltin(); })) : null
    ];
  });
}

// ---------- your own stage names and colours ----------

export function openStages() {
  const mine = getSettings().stages || {};
  const defaults = ["", "#e3b200", "#e0742a", "#2a88d8", "#358f31"];
  const rows = [1, 2, 3, 4].map((n) => ({
    n,
    name: input("text", stageName(n), "Name of stage " + n),
    color: input("color", mine[n]?.c || defaults[n], "Colour of stage " + n)
  }));
  openSheet("Stage names and colours", el("div", { class: "sheet-form" },
    ...rows.map((r) => el("div", { class: "stage-edit" }, r.color, r.name)),
    button("btn btn-primary", "Save", () => {
      saveSettings({
        stages: Object.fromEntries(rows.map((r) =>
          [r.n, { n: r.name.value.trim().slice(0, 30) || stageName(r.n), c: r.color.value }]))
      });
      closeSheet();
    }),
    button("btn", "Back to the usual names", () => {
      saveSettings({ stages: deleteField() });
      closeSheet();
    })));
}
// END OF FILE: topic.js
