import { type Config, paths, preset, safePart, validate } from "./config";
import { directory, imageDirectory, roots } from "./layout";
import { msg } from "./ui/controls";

export type Entry = {
  path: string;
  data: Uint8Array<ArrayBuffer>;
  image: boolean;
};
const v6 = preset(true).folders;
const general = preset(false).folders;
const kinds = paths.slice(0, 5);
const byRoot = new Map(Array.from(roots, ([s, r]) => [r, s]));

function stripNumberPrefix(segment: string) {
  const m = /^\d{2}-(.+)$/.exec(segment);
  return m ? m[1] : undefined;
}

function matchCategorySegment(segment: string, c: Config) {
  return kinds.find((k) => {
    const v6Name = v6[k];
    const v6Short = v6Name.slice(3);
    const genName = general[k];
    const genShort = genName.split("/").pop() ?? genName;
    const cfgName = c.folders[k];
    const cfgShort = cfgName.replace(/\{subject\}\/?/g, "").replace(/^\//, "");
    return [v6Name, v6Short, genName, genShort, cfgName, cfgShort].some(
      (name) => name && name.toLowerCase() === segment.toLowerCase(),
    );
  });
}

function identify(path: string, c: Config) {
  // 1. Multi-segment category prefixes like "Study/Concepts/<Subject>/<tail>"
  for (const base of [general, c.folders]) {
    for (const k of kinds) {
      const tpl = base[k];
      if (!tpl || tpl.includes("{subject}") || !tpl.includes("/")) continue;
      if (path.startsWith(tpl + "/")) {
        const rest = path.slice(tpl.length + 1).split("/");
        if (rest.length >= 2 && rest[0]) {
          return { kind: k, subject: rest[0], tail: rest.slice(1).join("/") };
        }
      }
    }
  }
  const [first, second, ...tail] = path.split("/");
  if (!first || !second || !tail.length) return;
  // 2. Subject-first: known numbered root (e.g. 03-化学), custom numbered root (e.g. 06-生物), or configured subject name
  const numbered = byRoot.get(first) ?? stripNumberPrefix(first);
  const subjectFirst =
    numbered && c.subjects.includes(numbered)
      ? numbered
      : c.subjects.includes(first)
        ? first
        : undefined;
  if (subjectFirst) {
    const kind = matchCategorySegment(second, c);
    if (kind) return { kind, subject: subjectFirst, tail: tail.join("/") };
  }
  // 3. Category-first: e.g. 03-课程笔记/<Subject>/<tail> or Concepts/<Subject>/<tail>
  const kind = matchCategorySegment(first, c);
  if (kind) return { kind, subject: second, tail: tail.join("/") };
  return undefined;
}

export function isImageRoot(path: string, c: Config) {
  const notePrefixes = new Set(
    [...paths.slice(0, 5).map((k) => c.folders[k]), ...Object.values(general)]
      .map((f) => f.split("/")[0])
      .filter(Boolean),
  );
  const customPrefix = c.folders.images.includes("{subject}")
    ? c.folders.images.replace(/\/?\{subject\}.*$/, "")
    : c.folders.images;
  const candidates = [
    customPrefix && !notePrefixes.has(customPrefix) ? customPrefix : "",
    general.images,
    v6.images,
    "Images",
  ].filter(Boolean);
  return candidates.find((base) => path.startsWith(base + "/"));
}

export function mapPack(entries: Entry[], c: Config) {
  validate(c);
  const t = msg(c.zh);
  const subjects = new Set<string>();
  for (const e of entries) {
    if (e.image) continue;
    const info = identify(e.path, c);
    if (!info) {
      // The original V6 importer also accepted flat notes directly under a category.
      if (
        !c.folders.concepts.includes("{subject}") &&
        e.path.split("/").length === 2 &&
        kinds.slice(0, 3).some((k) => e.path.startsWith(v6[k] + "/"))
      )
        continue;
      throw Error(
        t("缺少学科或类别：", "Missing subject or category: ") + e.path,
      );
    }
    if (
      !kinds.slice(0, 3).includes(info.kind) ||
      !safePart(info.subject) ||
      !c.subjects.includes(info.subject)
    )
      throw Error(
        t(
          "请检查学科配置与类别：",
          "Check configured subjects and categories: ",
        ) + e.path,
      );
    subjects.add(info.subject);
  }
  const [only] = subjects.size === 1 ? subjects : [];
  function target(path: string) {
    const imgBase = isImageRoot(path, c);
    if (imgBase) {
      const parts = path.slice(imgBase.length + 1).split("/");
      const explicit = parts.length > 1 && c.subjects.includes(parts[0]);
      const s = explicit ? parts[0] : only;
      if (!s && c.folders.images.includes("{subject}"))
        throw Error(t("附件缺少学科：", "Missing image subject: ") + path);
      const base = s ? imageDirectory(c, s) : c.folders.images;
      if (explicit && base !== c.folders.images) parts.shift();
      return [base, ...parts].join("/");
    }
    const info = identify(path, c);
    if (!info || !c.subjects.includes(info.subject)) return path;
    return directory(c.folders[info.kind], info.subject) + "/" + info.tail;
  }
  const seen = new Set<string>();
  const encoder = new TextEncoder(),
    decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let total = 0;
  return entries.map((e) => {
    const path = target(e.path),
      key = path.normalize().toLowerCase();
    if (!path.split("/").every(safePart) || path.length > 230 || seen.has(key))
      throw Error(
        t("目标路径无效或重复：", "Invalid or duplicate destination: ") + path,
      );
    seen.add(key);
    let data = e.data;
    if (!e.image) {
      // Update only full vault Wiki paths. Keep aliases, headings, code examples and short links intact.
      let fence = "";
      const text = decoder
        .decode(data)
        .split("\n")
        .map((line) => {
          const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
          if (fence) {
            if (mark?.startsWith(fence) && line.trim() === mark) fence = "";
            return line;
          }
          if (mark) {
            fence = mark;
            return line;
          }
          return line.replace(
            /`+[^`]*`+|\[\[([^[\]|#]+)([|#][^[\]]*)?\]\]/g,
            (match, p?: string, suffix?: string) =>
              p?.includes("/") ? `[[${target(p)}${suffix ?? ""}]]` : match,
          );
        })
        .join("\n");
      data = encoder.encode(text);
    }
    total += data.length;
    if (total > 32 * 1024 * 1024)
      throw Error(t("映射后超过 32 MiB", "Mapped pack exceeds 32 MiB"));
    return { path, data, image: e.image };
  });
}
