import { readHistory, type ReviewEvent } from "./review";
import {
  TFile,
  TFolder,
  type App,
  type CachedMetadata,
  type Plugin,
} from "obsidian";
import { type Config } from "./config";
import { dateKey, modes, type Mode } from "./model";

export interface Material {
  path: string;
  title: string;
  mode: Mode;
  subject: string;
  status: string;
  review: string;
  topics: string[];
  units: string[];
  source: string;
  modified: number;
  mastery: number;
  cause: string;
  history: ReviewEvent[];
  word: string;
  meaning: string;
  example: string;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function links(value: unknown) {
  return (Array.isArray(value) ? value : [value]).map(text).filter(Boolean);
}

function validDate(value: unknown) {
  const date = text(value);
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return "";
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().startsWith(date)
    ? date
    : "";
}

export function material(
  c: Config,
  file: TFile,
  cache?: CachedMetadata | null,
): Material | undefined {
  const fm = cache?.frontmatter;
  const [record, subjectKey, kind, status, topic, unit, review, source] =
    c.keys;
  if (!fm || fm[record] !== c.values[0]) return;
  const subject = text(fm[subjectKey]);
  const mode = modes.find((i) => fm[kind] === c.values[i + 1]);
  if (!subject || mode === undefined) return;
  return {
    path: file.path,
    title: file.basename,
    mode,
    subject,
    status: text(fm[status]),
    review: validDate(fm[review]),
    topics: links(fm[topic]),
    units: links(fm[unit]),
    source: text(fm[source]),
    modified: file.stat.mtime,
    mastery: [1, 2, 3, 4].includes(fm.sf_mastery) ? fm.sf_mastery : 0,
    cause: text(fm.sf_cause),
    history: readHistory(fm.sf_history),
    word: text(fm.sf_word),
    meaning: text(fm.sf_meaning),
    example: text(fm.sf_example),
  };
}

export function searchMaterials(
  rows: Material[],
  filters: {
    subject?: string;
    mode?: Mode;
    due?: boolean;
    query?: string;
  },
  today = dateKey(),
) {
  const query = filters.query?.trim().toLowerCase();
  return rows
    .filter(
      (r) =>
        (!filters.subject || r.subject === filters.subject) &&
        (filters.mode === undefined || r.mode === filters.mode) &&
        (!filters.due || (r.review && r.review <= today)) &&
        (!query ||
          [
            r.title,
            r.word,
            r.meaning,
            r.example,
            r.subject,
            r.source,
            r.status,
            ...r.topics,
            ...r.units,
          ].some((s) => s.toLowerCase().includes(query))),
    )
    .sort(
      (a, b) =>
        (filters.due ? a.review.localeCompare(b.review) : 0) ||
        b.modified - a.modified ||
        a.path.localeCompare(b.path),
    );
}

export class MaterialIndex {
  private entries = new Map<string, Material>();
  private listeners = new Set<() => void>();
  constructor(
    private app: App,
    private config: () => Config,
  ) {}

  snapshot() {
    return Array.from(this.entries.values());
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  apply(file: TFile, frontmatter: Record<string, unknown>) {
    const row = material(this.config(), file, { frontmatter });
    if (row) {
      this.entries.set(file.path, row);
      this.notify();
    }
  }

  rebuild() {
    this.entries.clear();
    const c = this.config();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const row = material(c, file, this.app.metadataCache.getFileCache(file));
      if (row) this.entries.set(file.path, row);
    }
    this.notify();
  }

  start(plugin: Plugin) {
    const { vault, metadataCache } = this.app;
    const update = (
      file: TFile,
      cache = metadataCache.getFileCache(file),
      oldPath?: string,
    ) => {
      if (vault.getAbstractFileByPath(file.path) !== file) return;
      const previous = this.entries.get(oldPath ?? file.path);
      if (oldPath) this.entries.delete(oldPath);
      const row =
        file.extension === "md"
          ? oldPath && !cache && previous
            ? { ...previous, path: file.path, title: file.basename }
            : material(this.config(), file, cache)
          : undefined;
      if (row) this.entries.set(file.path, row);
      else this.entries.delete(file.path);
      if (row || previous) this.notify();
    };
    let closed = false;
    plugin.register?.(() => {
      closed = true;
    });
    plugin.registerEvent(
      metadataCache.on("resolved", () => {
        if (!closed) this.rebuild();
      }),
    );
    plugin.registerEvent(
      metadataCache.on("changed", (file, _data, cache) => update(file, cache)),
    );
    plugin.registerEvent(
      vault.on("create", (file) => {
        if (file instanceof TFile && file.extension === "md") update(file);
      }),
    );
    plugin.registerEvent(
      vault.on("rename", (file, old) => {
        if (file instanceof TFolder) this.rebuild();
        else if (file instanceof TFile)
          update(file, metadataCache.getFileCache(file), old);
      }),
    );
    plugin.registerEvent(
      vault.on("delete", (file) => {
        if (file instanceof TFolder) this.rebuild();
        else if (this.entries.delete(file.path)) this.notify();
      }),
    );
    this.rebuild();
    this.app.workspace?.onLayoutReady?.(() => {
      if (!closed) this.rebuild();
    });
  }
}
