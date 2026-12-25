import {
  getFrontMatterInfo,
  parseYaml,
  stringifyYaml,
  type App,
  type TFile,
} from "obsidian";
import { fsrs, createEmptyCard, type CardInput, type Grade } from "ts-fsrs";
import {
  defaultFsrs,
  fsrsConfig,
  type Config,
  type FsrsOptions,
} from "./config";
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

function readCard(value: unknown, now: Date): CardInput {
  if (value === undefined) return createEmptyCard(now);
  if (typeof value === "string") {
    let card: CardInput;
    try {
      card = JSON.parse(value) as CardInput;
    } catch {
      throw Error("Invalid sf_card");
    }
    if (
      card &&
      typeof card === "object" &&
      [
        card.stability,
        card.difficulty,
        card.elapsed_days,
        card.scheduled_days,
        card.learning_steps,
        card.reps,
        card.lapses,
      ].every((n) => Number.isFinite(n) && n >= 0) &&
      [0, 1, 2, 3].includes(card.state as number) &&
      Number.isFinite(Date.parse(String(card.due))) &&
      Number.isFinite(Date.parse(String(card.last_review)))
    )
      return card;
  }
  throw Error("Invalid sf_card");
}

export function schedule(
  value: unknown,
  grade: Grade,
  now: Date,
  options: Partial<FsrsOptions> = {},
) {
  if (!grades.includes(grade)) throw Error("Invalid rating");
  const opts = { ...defaultFsrs, ...options };
  const scheduler = fsrs({
    enable_fuzz: opts.fuzz,
    enable_short_term: opts.shortTerm,
    request_retention: opts.retention,
    maximum_interval: opts.maxInterval,
  });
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
const solutionCallout =
  /^>[ \t]*\[!example\][+-]?[ \t]+(答案与解析|答案|解析|Solution|Answer)\s*$/i;
const answerHeading =
  /^##[ \t]+(?:思路与易错点|Notes and pitfalls|补充|Details|答案与解析|解析|解答|Solution|Answer)\s*$/i;
export function questionParts(body: string, row: Material) {
  if (row.word)
    return {
      question: row.word,
      answer: [row.meaning, row.example].filter(Boolean).join("\n\n"),
    };
  const cleaned = body
    .replace(/\r\n?/g, "\n")
    .replace(task, "")
    .trim()
    .replace(/^# [^\n]+\n+/, "");
  const lines = cleaned.split("\n");
  let fence = "";
  let split = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        open &&
        open[1][0] === fence[0] &&
        open[1].length >= fence.length &&
        !/\S/.test(open[2])
      )
        fence = "";
      continue;
    }
    if (open && (open[1][0] === "~" || !open[2].includes("`"))) {
      fence = open[1];
      continue;
    }
    if (solutionCallout.test(line) || answerHeading.test(line)) {
      split = i;
      break;
    }
  }
  const question = split < 0 ? cleaned : lines.slice(0, split).join("\n");
  let answer = "";
  if (split >= 0) {
    const out: string[] = [];
    let inCallout = false;
    let answerFence = "";
    for (const line of lines.slice(split)) {
      if (inCallout) {
        if (/^>/.test(line)) {
          out.push(line.replace(/^> ?/, ""));
          continue;
        }
        inCallout = false;
      }
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (answerFence) {
        if (
          open &&
          open[1][0] === answerFence[0] &&
          open[1].length >= answerFence.length &&
          !/\S/.test(open[2])
        )
          answerFence = "";
        out.push(line);
        continue;
      }
      if (open && (open[1][0] === "~" || !open[2].includes("`"))) {
        answerFence = open[1];
        out.push(line);
        continue;
      }
      const callout = solutionCallout.exec(line);
      if (callout) {
        inCallout = true;
        out.push("## " + callout[1]);
      } else {
        out.push(line);
      }
    }
    answer = out.join("\n");
  }
  return { question: question.trim() || row.title, answer: answer.trim() };
}

export interface Assessment {
  cause: string;
  mastery: number;
  grade?: Grade;
}
function syncStatus(
  fm: Record<string, unknown>,
  c: Config,
  masteryLevel: number,
) {
  const statusKey = c.keys[3];
  const current = String(fm[statusKey] ?? "");
  const managed = new Set([
    ...c.values.slice(4),
    "复习中",
    "reviewing",
    "已掌握",
    "mastered",
  ]);
  if (!managed.has(current)) return;
  if (masteryLevel === 4) fm[statusKey] = c.zh ? "已掌握" : "mastered";
  else if (masteryLevel >= 1) fm[statusKey] = c.zh ? "复习中" : "reviewing";
}

export function assess(
  fm: Record<string, unknown>,
  c: Config,
  row: Material,
  action: Assessment,
  now: Date,
) {
  if (
    !fm ||
    typeof fm !== "object" ||
    Array.isArray(fm) ||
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
    const next = schedule(fm.sf_card, action.grade, now, fsrsConfig(c));
    fm.sf_card = next.card;
    fm.sf_history = [...history, next.event];
    fm[c.keys[6]] = next.due;
    fm.sf_mastery = action.grade;
    syncStatus(fm, c, action.grade);
  } else {
    if (
      !Number.isInteger(action.mastery) ||
      action.mastery < 0 ||
      action.mastery > 4
    )
      throw Error("Invalid mastery");
    fm.sf_mastery = action.mastery;
    syncStatus(fm, c, action.mastery);
  }
}

function unquoteYamlKey(raw: string) {
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'"))
    return raw.slice(1, -1).replace(/''/g, "'");
  return raw.trim();
}

function matchTopLevelKey(line: string) {
  if (!line || /^[ \t#]/.test(line) || /^-(?:[ \t]|$)/.test(line)) return;
  const m = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?):(?:[ \t]|$)/.exec(line);
  return m ? unquoteYamlKey(m[1]) : undefined;
}

// Surgically update only modified top-level keys so existing YAML comments,
// blank lines and untouched property formatting remain intact.
export function patchFrontMatter(
  rawFm: string,
  updated: Record<string, unknown>,
  deleted: string[],
) {
  const eol = rawFm.includes("\r\n") ? "\r\n" : "\n";
  const lines = rawFm.replace(/\r?\n$/, "").split(/\r?\n/);
  const blocks: { key: string; start: number; end: number }[] = [];
  for (let i = 0; i < lines.length; ) {
    const key = matchTopLevelKey(lines[i]);
    if (key === undefined) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < lines.length) {
      if (matchTopLevelKey(lines[end]) !== undefined || /^#/.test(lines[end]))
        break;
      end++;
    }
    while (end > i + 1 && !lines[end - 1].trim()) end--;
    blocks.push({ key, start: i, end });
    i = end;
  }
  const removed = new Set(deleted);
  const remaining = new Map(Object.entries(updated));
  const out: string[] = [];
  let cursor = 0;
  for (const block of blocks) {
    out.push(...lines.slice(cursor, block.start));
    if (removed.has(block.key)) {
      // Drop removed key block cleanly.
    } else if (remaining.has(block.key)) {
      const value = remaining.get(block.key);
      remaining.delete(block.key);
      out.push(
        ...stringifyYaml({ [block.key]: value })
          .trimEnd()
          .split(/\r?\n/),
      );
    } else {
      out.push(...lines.slice(block.start, block.end));
    }
    cursor = block.end;
  }
  out.push(...lines.slice(cursor));
  for (const [key, value] of remaining) {
    out.push(
      ...stringifyYaml({ [key]: value })
        .trimEnd()
        .split(/\r?\n/),
    );
  }
  return out.join(eol);
}

export interface ReviewSnapshot {
  before: string;
  after: string;
}

export async function recordReview(
  app: App,
  c: Config,
  file: TFile,
  row: Material,
  original: string,
  action: Assessment,
  onSnapshot?: (snapshot: ReviewSnapshot) => void,
) {
  let result: Record<string, unknown> = {};
  let written = "";
  await app.vault.process(file, (raw) => {
    const info = getFrontMatterInfo(raw);
    if (!info.exists || file.path !== row.path || raw !== original)
      throw Error(
        c.zh ? "笔记已变更，请重新打开" : "Note changed. Reopen to continue.",
      );
    const parsed: unknown = info.frontmatter.trim()
      ? parseYaml(info.frontmatter)
      : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw Error(
        c.zh ? "资料已变更，请重新打开" : "Material changed. Reopen the note.",
      );
    const fm = parsed as Record<string, unknown>;
    const touchedKeys = [
      "sf_cause",
      "sf_card",
      "sf_history",
      "sf_mastery",
      c.keys[3],
      c.keys[6],
    ];
    const beforeValues = new Map(
      touchedKeys.map((k) => [k, { has: k in fm, val: fm[k] }]),
    );
    assess(fm, c, row, action, new Date());
    result = fm;
    let body = raw.slice(info.contentStart);
    if (row.mode === 2 && action.grade)
      body = body.replace(task, `- [ ] $1 📅 ${fm[c.keys[6]]}`);
    const updated: Record<string, unknown> = {};
    const deleted: string[] = [];
    for (const key of touchedKeys) {
      const prev = beforeValues.get(key)!;
      if (!(key in fm)) {
        if (prev.has) deleted.push(key);
      } else if (!prev.has || prev.val !== fm[key]) {
        updated[key] = fm[key];
      }
    }
    const nextFm = info.frontmatter.trimStart().startsWith("{")
      ? stringifyYaml(fm).trimEnd()
      : patchFrontMatter(info.frontmatter, updated, deleted);
    written = "---\n" + nextFm + "\n---\n" + body;
    return written;
  });
  onSnapshot?.({ before: original, after: written });
  return result;
}

export async function undoReview(
  app: App,
  c: Config,
  file: TFile,
  snapshot: ReviewSnapshot,
) {
  let restored: Record<string, unknown> = {};
  await app.vault.process(file, (raw) => {
    if (raw !== snapshot.after)
      throw Error(
        c.zh
          ? "笔记在评分后已有其他改动，无法撤销"
          : "Note changed after rating; cannot undo.",
      );
    const info = getFrontMatterInfo(snapshot.before);
    const parsed: unknown =
      info.exists && info.frontmatter.trim()
        ? parseYaml(info.frontmatter)
        : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      restored = parsed as Record<string, unknown>;
    return snapshot.before;
  });
  return restored;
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
