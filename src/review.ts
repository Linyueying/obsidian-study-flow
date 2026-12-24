import {
  getFrontMatterInfo,
  parseYaml,
  stringifyYaml,
  type App,
  type TFile,
} from "obsidian";
import { fsrs, createEmptyCard, type CardInput, type Grade } from "ts-fsrs";
import type { Config } from "./config";
import type { Material } from "./library";
import { dateKey } from "./model";

export const grades = [1, 2, 3, 4] as const;
export const ratings = (zh: boolean) =>
  zh ? ["忘记", "困难", "良好", "轻松"] : ["Again", "Hard", "Good", "Easy"];
export const levels = (zh: boolean) =>
  zh
    ? ["未评估", "未掌握", "学习中", "熟悉", "已掌握"]
    : ["Unrated", "Not yet", "Learning", "Familiar", "Mastered"];
export const causes = [
  "concept",
  "method",
  "reading",
  "calculation",
  "memory",
  "careless",
  "other",
] as const;
export function causeLabel(value: string, zh: boolean) {
  const pos = causes.findIndex((x) => x === value);
  if (pos < 0) return value || (zh ? "未分类" : "Unclassified");
  return (
    zh
      ? [
          "概念不清",
          "方法不熟",
          "审题偏差",
          "计算错误",
          "记忆遗漏",
          "粗心",
          "其他",
        ]
      : [
          "Concept",
          "Method",
          "Misread",
          "Calculation",
          "Memory",
          "Careless",
          "Other",
        ]
  )[pos];
}

export interface ReviewEvent {
  at: string;
  day: string;
  grade: Grade;
  due: string;
}
export function readHistory(value: unknown): ReviewEvent[] {
  if (!Array.isArray(value)) return [];
  const result: ReviewEvent[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const [at, day, rating, due] = entry.split("|");
    const grade = grades.find((g) => String(g) === rating);
    if (
      grade &&
      Number.isFinite(Date.parse(at)) &&
      /^\d{4}-\d\d-\d\d$/.test(day) &&
      /^\d{4}-\d\d-\d\d$/.test(due)
    )
      result.push({ at, day, grade, due });
  }
  return result;
}

const scheduler = fsrs({
  enable_fuzz: false,
  enable_short_term: false,
  request_retention: 0.9,
});
function readCard(value: unknown, now: Date): CardInput {
  if (value === undefined) return createEmptyCard(now);
  if (typeof value === "string") {
    const card = JSON.parse(value) as CardInput;
    if (
      card &&
      [
        card.stability,
        card.difficulty,
        card.elapsed_days,
        card.scheduled_days,
        card.learning_steps,
        card.reps,
        card.lapses,
      ].every((n) => Number.isFinite(n) && n >= 0) &&
      card.state === 2 &&
      Number.isFinite(Date.parse(String(card.due))) &&
      Number.isFinite(Date.parse(String(card.last_review)))
    )
      return card;
  }
  throw Error("Invalid sf_card");
}

export function schedule(value: unknown, grade: Grade, now: Date) {
  if (!grades.includes(grade)) throw Error("Invalid rating");
  const card = scheduler.next(readCard(value, now), now, grade).card;
  // Calendar days avoid changing a review date across a daylight-saving boundary.
  const due = dateKey(card.scheduled_days, now);
  return {
    due,
    card: JSON.stringify(card),
    event: [now.toISOString(), dateKey(0, now), grade, due].join("|"),
  };
}

export function isDue(row: Material, today: string) {
  return row.review
    ? row.review <= today
    : row.mode === 2 && !row.history.length && row.mastery !== 4;
}

const task =
  /^- \[[ xX]\] (#重做 独立重做|#retry Try again)(?: 📅 \d{4}-\d\d-\d\d)?[ \t]*$/m;
export function questionParts(body: string, row: Material) {
  if (row.word)
    return {
      question: row.word,
      answer: [row.meaning, row.example].filter(Boolean).join("\n\n"),
    };
  const cleaned = body
    .replace(task, "")
    .trim()
    .replace(/^# [^\n]+\n+/, "");
  const split = cleaned.search(
    /^> \[!example\]- (?:答案与解析|Solution)\s*$|^## (?:思路与易错点|Notes and pitfalls|补充|Details)\s*$/m,
  );
  const question = split < 0 ? cleaned : cleaned.slice(0, split);
  const answer =
    split < 0
      ? ""
      : cleaned
          .slice(split)
          .replace(/^> \[!example\]- (答案与解析|Solution)/m, "## $1")
          .replace(/^> ?/gm, "");
  return { question: question.trim() || row.title, answer: answer.trim() };
}

export interface Assessment {
  cause: string;
  mastery: number;
  grade?: Grade;
}
export function assess(
  fm: Record<string, unknown>,
  c: Config,
  row: Material,
  action: Assessment,
  now: Date,
) {
  if (
    fm[c.keys[0]] !== c.values[0] ||
    fm[c.keys[1]] !== row.subject ||
    fm[c.keys[2]] !== c.values[row.mode + 1]
  )
    throw Error(
      c.zh ? "资料已变更，请重新打开" : "Material changed. Reopen the note.",
    );
  if (row.mode === 2) {
    if (action.cause) fm.sf_cause = action.cause;
    else delete fm.sf_cause;
  }
  if (action.grade !== undefined) {
    const history = fm.sf_history ?? [];
    if (
      !Array.isArray(history) ||
      readHistory(history).length !== history.length ||
      history.length !== row.history.length ||
      (history.length && !fm.sf_card)
    )
      throw Error(
        c.zh
          ? "复习记录异常或有更新，请核对笔记"
          : "Review history changed or invalid. Check the note.",
      );
    const next = schedule(fm.sf_card, action.grade, now);
    fm.sf_card = next.card;
    fm.sf_history = [...history, next.event];
    fm[c.keys[6]] = next.due;
    fm.sf_mastery = action.grade;
    if (c.values.slice(4).includes(String(fm[c.keys[3]])))
      fm[c.keys[3]] = c.zh ? "复习中" : "reviewing";
  } else {
    if (
      !Number.isInteger(action.mastery) ||
      action.mastery < 0 ||
      action.mastery > 4
    )
      throw Error("Invalid mastery");
    fm.sf_mastery = action.mastery;
  }
}

export async function recordReview(
  app: App,
  c: Config,
  file: TFile,
  row: Material,
  original: string,
  action: Assessment,
) {
  let result: Record<string, unknown> = {};
  await app.vault.process(file, (raw) => {
    const info = getFrontMatterInfo(raw);
    if (!info.exists || file.path !== row.path || raw !== original)
      throw Error(
        c.zh ? "笔记已变更，请重新打开" : "Note changed. Reopen to continue.",
      );
    const fm = parseYaml(info.frontmatter);
    assess(fm, c, row, action, new Date());
    result = fm;
    let body = raw.slice(info.contentStart);
    if (row.mode === 2 && action.grade)
      body = body.replace(task, `- [ ] $1 📅 ${fm[c.keys[6]]}`);
    return "---\n" + stringifyYaml(fm).trimEnd() + "\n---\n" + body;
  });
  return result;
}

export function statistics(rows: Material[], now = new Date()) {
  const today = dateKey(0, now);
  const days = Array.from({ length: 7 }, (_, i) => ({
    date: dateKey(i - 6, now),
    count: 0,
  }));
  const subjects = new Map<
    string,
    {
      name: string;
      total: number;
      mistakes: number;
      mastered: number;
      due: number;
    }
  >();
  const weak = new Map<string, number>();
  for (const row of rows) {
    const group = subjects.get(row.subject) ?? {
      name: row.subject,
      total: 0,
      mistakes: 0,
      mastered: 0,
      due: 0,
    };
    group.total++;
    if (row.mode === 2) group.mistakes++;
    if (row.mastery === 4) group.mastered++;
    if (isDue(row, today)) group.due++;
    subjects.set(row.subject, group);
    for (const event of row.history) {
      const day = days.find((d) => d.date === event.day);
      if (day) day.count++;
    }
    if (row.mastery < 3 && (row.mode === 2 || row.mastery > 0)) {
      for (const topic of new Set(row.topics.length ? row.topics : row.units)) {
        const label =
          row.subject +
          " · " +
          topic
            .replace(/^\[\[|\]\]$/g, "")
            .split(/[|/]/)
            .pop();
        weak.set(label, (weak.get(label) ?? 0) + 1);
      }
    }
  }
  return {
    days,
    subjects: [...subjects.values()].sort((a, b) => b.total - a.total),
    weak: [...weak].sort((a, b) => b[1] - a[1]).slice(0, 6),
  };
}
