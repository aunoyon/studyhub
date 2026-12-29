// revise.js - what is due, practice from memory, mistakes, the next 30 days, the night-before sheet
import { el, button, openSheet, closeSheet, closeLayer, toast, dayText } from "./ui.js";
import {
  getTopics, getSubjects, getExams, getEntries, getSettings, updateTopic, updateEntry, markStudied, addDays
} from "./study-data.js";
import { saveSettings } from "./settings.js";
import {
  openPage, chips, select, field, input, area, box, muted, row, btn, ratingButtons, niceDay, daysBetween, dueDay, dueTopics
} from "./study.js";
import { topicRow, rate, openTopic } from "./topic.js";
import { editEntry } from "./session.js";

const shuffle = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((pair) => pair[1]);

export const lateText = (due) => {
  const n = daysBetween(due, dayText());
  return n > 0 ? n + (n === 1 ? " day late" : " days late") : "due today";
};

// One topic per subject in turn, so subjects stay mixed.
function mixed(list) {
  const groups = new Map();
  for (const t of list) groups.set(t.subjectId, [...(groups.get(t.subjectId) || []), t]);
  const out = [];
  while (out.length < list.length) for (const g of groups.values()) if (g.length) out.push(g.shift());
  return out;
}

export function surprise(exam = "") {
  const due = dueTopics({ exam });
  const pool = due.length ? due : getTopics(exam || undefined).filter((t) => t.stage && !t.info.skip);
  if (!pool.length) return toast("Study a topic first, then I can pick one.");
  openTopic(pool[Math.floor(Math.random() * pool.length)].id);
}

export function openPractice(ids) {
  let at = 0;
  let shown = false;
  let typed = "";
  openPage("Practice from memory", (page) => {
    const t = getTopics().find((x) => x.id === ids[at]);
    if (!t) return [muted("All done. Well done!"), row(button("btn btn-primary", "Close", () => closeLayer()))];
    const next = () => {
      at += 1;
      shown = false;
      typed = "";
      page.draw();
    };
    const note = area(typed, "Write what you remember, without looking", null, 6);
    note.addEventListener("input", () => { typed = note.value; });
    return [
      muted((at + 1) + " of " + ids.length + ", " + t.subjectName),
      el("h3", { class: "focus-name", text: t.name }),
      note,
      shown ? box("Key points", el("p", { class: "quote", text: t.info.key || "You have not written key points for this topic yet." })) : null,
      shown ? box("How well did you remember?", ratingButtons((r) => {
        markStudied(t.id, r);
        next();
      })) : row(button("btn btn-primary", "Show key points", () => { shown = true; page.draw(); })),
      row(btn("Skip", next))
    ];
  }, { live: false });
}

export function openRevise() {
  const f = { exam: "", weakOnly: false, lastMonth: false, all: false };
  openPage("Revise", (page) => {
    const settings = getSettings();
    const limit = Number(settings.dailyLimit) || 20;
    const due = dueTopics(f);
    const today = dayText();
    const flip = (key) => () => { f[key] = !f[key]; page.draw(); };
    const toggle = (text, key) => button("chip" + (f[key] ? " on" : ""), text, flip(key), { "aria-pressed": String(f[key]) });

    const ahead = new Map();
    for (const t of getTopics(f.exam || undefined)) {
      const d = dueDay(t);
      if (d) ahead.set(d < today ? today : d, (ahead.get(d < today ? today : d) || 0) + 1);
    }

    const gapBox = input("text", settings.gaps.join(", "), "Days between revisions", (v) => {
      const list = v.split(",").map(Number).filter((n) => n >= 1);
      if (list.length) saveSettings({ gaps: list });
    });
    const limitBox = input("number", limit, "Most topics a day", (v) => saveSettings({ dailyLimit: Number(v) || 20 }));

    return [
      select([["", "All exams"], ...getExams().map((e) => [e.id, e.name])], f.exam, (v) => { f.exam = v; page.draw(); }, "Exam"),
      el("div", { class: "chips" }, toggle("Weak and must only", "weakOnly"), toggle("Last-month mode", "lastMonth")),
      el("p", { class: "big", text: due.length ? due.length + " to revise" : "Nothing is due. Nice." }),
      row(btn("Surprise me", () => surprise(f.exam)),
        btn("Mixed practice", () => {
          const list = mixed(due.length ? due : shuffle(getTopics(f.exam || undefined).filter((t) => t.stage)));
          if (!list.length) return toast("Study a few topics first.");
          openPractice(list.slice(0, 10).map((t) => t.id));
        }),
        due.length > limit ? btn("Spread the backlog", () => {
          const extra = due.slice(limit);
          if (!window.confirm("Move " + extra.length + " topics to the coming days, " + limit + " a day?")) return;
          extra.forEach((t, i) => updateTopic(t.id, { due: addDays(today, 1 + Math.floor(i / limit)) }));
        }) : null),
      ...(f.all ? due : due.slice(0, limit)).map((t) => el("div", { class: "box tight" },
        topicRow(t, el("small", { class: "late", text: lateText(t.due) })),
        ratingButtons((r) => rate(t.id, r)),
        row(btn("From memory", () => openPractice([t.id])),
          btn("Tomorrow", () => updateTopic(t.id, { due: addDays(today, 1) }))))),
      due.length > limit ? button("link-btn", f.all ? "Show today's " + limit : "Show all " + due.length, flip("all")) : null,
      box("Next 30 days", el("div", { class: "cal mini" }, ...Array.from({ length: 30 }, (_, i) => {
        const day = addDays(today, i);
        const n = ahead.get(day) || 0;
        return el("div", { class: "cell" + (n ? " has" : ""), title: niceDay(day) },
          el("small", { text: String(Number(day.slice(8))) }), el("b", { text: n || "" }));
      }))),
      row(btn("Mistake notebook", openMistakes), btn("Night-before sheet", pickSheet)),
      el("details", { class: "box" }, el("summary", { text: "Revision settings" }),
        field("Days between revisions (in order)", gapBox),
        field("Most topics to show in a day", limitBox))
    ];
  });
}

// ---------- the mistake notebook ----------

export function openMistakes() {
  openPage("Mistake notebook", () => {
    const today = dayText();
    const names = new Map(getTopics().map((t) => [t.id, t.name]));
    const list = getEntries().filter((e) => e.type === "mistake")
      .sort((a, b) => (a.due || "").localeCompare(b.due || ""));
    const answer = (e, good) => {
      const { gaps } = getSettings();
      const round = good ? (e.round || 0) + 1 : 0;
      updateEntry({ ...e, round, due: addDays(today, gaps[Math.min(round, gaps.length - 1)]) });
    };
    return [
      row(button("btn btn-primary", "Add a mistake", () => editEntry(null, { type: "mistake", min: 0 }))),
      list.length ? null : muted("Write mistakes from mock tests here. They come back for revision."),
      ...list.map((e) => el("div", { class: "box tight" + (e.due <= today ? " due" : "") },
        el("p", { class: "quote", text: e.note || "(empty)" }),
        muted([names.get(e.topic), e.due <= today ? "revise now" : "again " + niceDay(e.due)].filter(Boolean).join(", ")),
        row(e.due <= today ? btn("Got it", () => answer(e, true)) : null,
          e.due <= today ? btn("Missed again", () => answer(e, false)) : null,
          btn("Edit", () => editEntry(e)))))
    ];
  });
}

// ---------- the night-before sheet ----------

function pickSheet() {
  const topics = getTopics();
  const subjects = getSubjects().filter((s) => topics.some((t) => t.subjectId === s.id && (t.info.key || t.info.mem)));
  openSheet("Night-before sheet",
    subjects.length ? null : muted("Write key points on a topic first. They are collected here."),
    ...subjects.map((s) => button("menu-item", s.name, () => closeSheet(() => openSheetFor(s.id)))));
}

function openSheetFor(subjectId) {
  const page = openPage("Night-before sheet", () => {
    const topics = getTopics().filter((t) => t.subjectId === subjectId && (t.info.key || t.info.mem));
    return [
      row(button("btn btn-primary no-print", "Print or save as PDF", () => window.print())),
      el("h3", { text: topics[0]?.subjectName || "" }),
      ...topics.map((t) => el("section", { class: "print-block" },
        el("h4", { text: (t.info.mem ? "\u2605 " : "") + t.name }),
        el("p", { class: "quote", text: t.info.key || "Memorise this topic." })))
    ];
  });
  page.node.classList.add("print");
}
// END OF FILE: revise.js
