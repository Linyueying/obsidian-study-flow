import { type Config, paths, preset, safePart, validate } from "./config";
import { directory, imageDirectory, roots } from "./layout";
import { msg } from "./ui/controls";

export type Entry = {
  path: string;
  data: Uint8Array<ArrayBuffer>;
  image: boolean;
};
const v6 = preset(true).folders;
const kinds = paths.slice(0, 5);
const byRoot = new Map(Array.from(roots, ([s, r]) => [r, s]));

function identify(path: string) {
  const [first, second, ...tail] = path.split("/");
  const subject = byRoot.get(first);
  const kind = kinds.find((k) =>
    subject ? v6[k].slice(3) === second : v6[k] === first,
  );
  if (!kind || !tail.length || !second) return;
  return { kind, subject: subject ?? second, tail: tail.join("/") };
}

export function mapPack(entries: Entry[], c: Config) {
  validate(c);
  const t = msg(c.zh);
  const subjects = new Set<string>();
  for (const e of entries) {
    if (e.image) continue;
    const info = identify(e.path);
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
    if (path.startsWith(v6.images + "/")) {
      const parts = path.split("/").slice(1);
      const explicit = parts.length > 1 && c.subjects.includes(parts[0]);
      const s = explicit ? parts[0] : only;
      if (!s && c.folders.images.includes("{subject}"))
        throw Error(t("附件缺少学科：", "Missing image subject: ") + path);
      const base = s ? imageDirectory(c, s) : c.folders.images;
      if (explicit && base !== c.folders.images) parts.shift();
      return [base, ...parts].join("/");
    }
    const info = identify(path);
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
