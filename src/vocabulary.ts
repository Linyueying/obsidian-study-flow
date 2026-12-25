import Papa from "papaparse";
import type { App } from "obsidian";
import type { Config } from "./config";
import type { MaterialIndex } from "./library";
import { blank, dateKey } from "./model";
import { save } from "./store";

export interface Word {
  word: string;
  meaning: string;
  example: string;
}
export function wordKey(s: string) {
  return s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function parseWords(text: string, existing: string[] = []) {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = source.split("\n").filter((line) => line.trim());
  const detect = (line: string) =>
    line.includes("\t")
      ? "\t"
      : line.includes(",")
        ? ","
        : line.includes("，")
          ? "，"
          : line.includes(";")
            ? ";"
            : "";
  const delimiter = lines.map(detect).find(Boolean) || "\t";
  const parsed = Papa.parse<string[]>(source, {
    delimiter,
    skipEmptyLines: "greedy",
  });
  const seen = new Set(existing.map(wordKey));
  const words: Word[] = [];
  const bad: number[] = [];
  let duplicates = 0;
  if (parsed.errors.length) return { words, bad, duplicates, error: true };
  parsed.data.forEach((cells, index) => {
    const [term = "", definition = "", example = ""] = cells.map((s) =>
      s.trim(),
    );
    let word = term,
      meaning = definition;
    if (
      !index &&
      /^(word|term|单词|生词|词汇)$/i.test(word) &&
      /^(meaning|definition|translation|释义|中文|意思|翻译)$/i.test(meaning)
    )
      return;
    if (cells.length === 1) {
      const pair = word.match(
        /^(.+?)(?: {2,}|\s+[–—-]\s+|\s+(?=[\u3400-\u9fff]))(.+)$/,
      );
      if (pair) {
        word = pair[1].trim();
        meaning = pair[2].trim();
      }
    }
    const key = wordKey(word);
    if (!key || cells.length > 3 || /[\r\n]/.test(word) || word.length > 200) {
      bad.push(index + 1);
      return;
    }
    if (seen.has(key)) {
      duplicates++;
      return;
    }
    seen.add(key);
    words.push({ word, meaning, example });
  });
  return { words, bad, duplicates, error: false };
}

export async function importWords(
  app: App,
  c: Config,
  index: MaterialIndex,
  subject: string,
  words: Word[],
  progress: (count: number) => void,
  signal: AbortSignal,
  subFolder = "",
) {
  const seen = new Set(
    index
      .snapshot()
      .filter((r) => r.subject === subject && r.word)
      .map((r) => wordKey(r.word)),
  );
  const names = new Set(
    app.vault
      .getMarkdownFiles()
      .map((f) => f.basename.normalize().toLowerCase()),
  );
  const failures: string[] = [];
  let created = 0,
    skipped = 0;
  for (const entry of words) {
    if (signal.aborted) break;
    const key = wordKey(entry.word);
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    const d = blank(1, subject);
    d.title = entry.word;
    d.text = entry.word;
    d.answer = [entry.meaning, entry.example].filter(Boolean).join("\n\n");
    d.date = dateKey();
    try {
      const { note, metadata } = await save(app, c, d, {
        entry,
        names,
        subFolder,
      });
      seen.add(key);
      created++;
      index.apply(note, metadata);
    } catch (error) {
      failures.push(entry.word + " · " + String(error));
    }
    progress(created + skipped + failures.length);
  }
  return { created, skipped, failures, stopped: signal.aborted };
}
