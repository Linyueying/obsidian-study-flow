import { roots } from "./layout";
import { modes } from "./model";

export const CONFIG_VERSION = 1;
export const paths = [
  "examples",
  "concepts",
  "mistakes",
  "topics",
  "units",
  "images",
  "index",
] as const;
export function preset(legacy = false, zh = false) {
  return {
    schemaVersion: CONFIG_VERSION,
    zh: legacy || zh,
    legacy,
    subjects: legacy
      ? ["语文", "数学", "英语", "物理", "化学"]
      : zh
        ? ["数学", "英语", "物理"]
        : ["Math", "English", "Physics"],
    folders: legacy
      ? {
          examples: "04-典型例题",
          concepts: "03-课程笔记",
          mistakes: "05-错题与薄弱点",
          topics: "02-专题知识",
          units: "01-教材单元",
          images: "90-附件",
          index: "00-首页",
        }
      : {
          examples: "Study/Examples",
          concepts: "Study/Concepts",
          mistakes: "Study/Mistakes",
          topics: "Study/Topics",
          units: "Study/Units",
          images: "Study/Images",
          index: "Study/Index",
        },
    home: legacy ? "知识库" : "Study/Home",
    keys: legacy
      ? [
          "记录类型",
          "学科",
          "类别",
          "复习状态",
          "关联专题",
          "所属教材单元",
          "下次复习",
          "来源",
          "关联学习资料",
        ]
      : [
          "record",
          "subject",
          "kind",
          "status",
          "topic",
          "unit",
          "review",
          "source",
          "materials",
        ],
    values: legacy
      ? ["资料", "典型例题", "课程笔记", "错题与薄弱点", "待学习", "待重做"]
      : ["study", "example", "concept", "mistake", "new", "retry"],
    templates: modes.map(() => "# {{title}}\n\n{{content}}"),
    backlinks: legacy,
    last: "",
  };
}
export interface FsrsOptions {
  retention: number;
  shortTerm: boolean;
  fuzz: boolean;
  maxInterval: number;
}
export const defaultFsrs: FsrsOptions = {
  retention: 0.9,
  shortTerm: false,
  fuzz: false,
  maxInterval: 36500,
};
export type Config = ReturnType<typeof preset> & { fsrs?: FsrsOptions };
export function fsrsConfig(c?: Pick<Config, "fsrs">): FsrsOptions {
  return { ...defaultFsrs, ...c?.fsrs };
}
export function safePart(s: string) {
  return (
    !!s &&
    s === s.trim() &&
    // eslint-disable-next-line no-control-regex -- Exclude C0 controls from vault paths.
    !/^[.]|[. ]$|[\\/:*?"<>|#^[\]\x00-\x1f]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(
      s,
    ) &&
    new TextEncoder().encode(s).length <= 200
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

// Only first-time installs infer a preset from the vault. Existing settings
// always decide which defaults fill gaps in an unversioned data.json.
export function loadConfig(
  raw: unknown,
  legacyVault: boolean,
  zh: boolean,
): Config {
  if (raw == null) return preset(legacyVault, zh);
  if (!isRecord(raw)) throw Error("Invalid StudyFlow settings");
  let config = raw;
  if (!("schemaVersion" in raw)) {
    const folders = raw.folders === undefined ? {} : raw.folders;
    if (!isRecord(folders)) throw Error("Invalid StudyFlow folders");
    const defaults = preset(
      raw.legacy === true,
      raw.zh === undefined ? zh : raw.zh === true,
    );
    config = {
      ...defaults,
      ...raw,
      folders: { ...defaults.folders, ...folders },
    };
  }
  validate(config);
  return config;
}

export function validate(c: unknown): asserts c is Config {
  if (!isRecord(c) || c.schemaVersion !== CONFIG_VERSION)
    throw Error("Unsupported StudyFlow settings version");
  if (
    typeof c.zh !== "boolean" ||
    typeof c.legacy !== "boolean" ||
    typeof c.backlinks !== "boolean" ||
    typeof c.last !== "string" ||
    !isRecord(c.folders)
  )
    throw Error(c.zh ? "配置格式错误" : "Invalid settings format");
  if (
    !strings(c.subjects) ||
    !c.subjects.length ||
    !c.subjects.every(safePart) ||
    new Set(c.subjects.map((x) => x.toLowerCase())).size !== c.subjects.length
  )
    throw Error(
      c.zh ? "请检查学科名与重复项" : "Invalid or duplicate subjects",
    );
  const folders = c.folders;
  for (const path of [...paths.map((k) => folders[k]), c.home])
    if (typeof path !== "string" || !path.split("/").every(safePart))
      throw Error((c.zh ? "非法路径 " : "Invalid path ") + String(path));
  if (
    !strings(c.keys) ||
    !strings(c.values) ||
    c.keys.length !== 9 ||
    new Set(c.keys.map((x) => x.toLowerCase())).size !== 9 ||
    c.values.length !== 6 ||
    [...c.keys, ...c.values].some(
      (x) => !x.trim() || ["__proto__", "prototype", "constructor"].includes(x),
    )
  )
    throw Error(
      c.zh ? "字段名必须唯一，字段值不能为空" : "Check field names and values",
    );
  if (
    c.keys.some((key) =>
      /^sf_(card|cause|mastery|history|word|meaning|example)$/i.test(key),
    )
  )
    throw Error(
      c.zh
        ? "字段名与 StudyFlow 复习属性冲突"
        : "Field name conflicts with a StudyFlow property",
    );
  if (
    !strings(c.templates) ||
    c.templates.length !== modes.length ||
    c.templates.some((t) => !t.includes("{{content}}"))
  )
    throw Error(
      c.zh ? "每个模板须含 {{content}}" : "Each template needs {{content}}",
    );
  if (c.fsrs !== undefined) {
    if (
      !isRecord(c.fsrs) ||
      typeof c.fsrs.retention !== "number" ||
      !Number.isFinite(c.fsrs.retention) ||
      c.fsrs.retention < 0.7 ||
      c.fsrs.retention > 0.99 ||
      typeof c.fsrs.shortTerm !== "boolean" ||
      typeof c.fsrs.fuzz !== "boolean" ||
      typeof c.fsrs.maxInterval !== "number" ||
      !Number.isInteger(c.fsrs.maxInterval) ||
      c.fsrs.maxInterval < 1 ||
      c.fsrs.maxInterval > 36500
    )
      throw Error(
        c.zh
          ? "请检查 FSRS 参数（保持率 0.70–0.99，最大间隔 1–36500 天）"
          : "Invalid FSRS settings (retention 0.70–0.99, max interval 1–36500 days)",
      );
  }
}

export function subjectPreset() {
  const c = preset(true);
  for (const k of paths.slice(0, 5))
    c.folders[k] = "{subject}/" + c.folders[k].slice(3);
  c.home = c.folders.index + "/知识库";
  return c;
}
export function vaultConfig(
  raw: unknown,
  zh: boolean,
  exists: (path: string) => boolean,
) {
  const home = "00-首页/知识库";
  if (
    raw == null &&
    exists(home + ".md") &&
    Array.from(roots.values()).some((root) => exists(root + "/课程笔记"))
  )
    return subjectPreset();
  const c = loadConfig(
    raw,
    exists("知识库.md") && exists("92-数据库") && exists("03-课程笔记"),
    zh,
  );
  // Some subject-first settings still refer to the former root home.
  if (
    c.home === "知识库" &&
    !exists("知识库.md") &&
    exists(home + ".md") &&
    c.folders.concepts.includes("{subject}")
  )
    return { ...c, home };
  return c;
}
