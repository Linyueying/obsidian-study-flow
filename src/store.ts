import { directory, imageDirectory } from "./layout";
import type { Word } from "./vocabulary";
import { App, type TFile, TFolder, stringifyYaml } from "obsidian";
import { type Config, paths, safePart, validate } from "./config";
import { type Draft, modes, render, titleFor } from "./model";
export function choices(app: App, parent: string, subject: string) {
  return app.vault
    .getMarkdownFiles()
    .filter(
      (f) =>
        f.parent?.path === directory(parent, subject) &&
        !/[#|^[\]]/.test(f.basename),
    )
    .sort((a, b) =>
      a.basename.localeCompare(b.basename, undefined, { numeric: true }),
    );
}
export function context(c: Config, path: string) {
  const [name, ...parts] = path.replace(/\.md$/, "").split("/").reverse();
  const parent = parts.reverse().join("/");
  const subject =
    c.subjects.find(
      (s) =>
        (parent === c.folders.index && (name === s || name === s + "索引")) ||
        paths.slice(0, 5).some((k) => parent === directory(c.folders[k], s)),
    ) || "";
  return {
    subject,
    topic:
      subject && parent === directory(c.folders.topics, subject) ? name : "",
    unit: subject && parent === directory(c.folders.units, subject) ? name : "",
    show:
      path === c.home + ".md" ||
      (!!subject &&
        [
          c.folders.index,
          directory(c.folders.topics, subject),
          directory(c.folders.units, subject),
        ].includes(parent)),
  };
}
export function append(text: string, link: string, zh: boolean) {
  if (text.includes(link)) return text;
  const rawLines = text.match(/[^\n]*\n|[^\n]+/g) ?? [];
  let fence = "";
  let headerEnd = -1;
  let cut = text.length;
  let offset = 0;
  for (const rawLine of rawLines) {
    const line = rawLine.replace(/\r?\n$/, "");
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        open &&
        open[1][0] === fence[0] &&
        open[1].length >= fence.length &&
        !/\S/.test(open[2])
      )
        fence = "";
    } else if (open && (open[1][0] === "~" || !open[2].includes("`"))) {
      fence = open[1];
    } else if (headerEnd < 0) {
      if (/^##[ \t]+(?:相关资料|Related materials)[ \t]*$/i.test(line))
        headerEnd = offset + rawLine.length;
    } else if (/^#{1,2}\s+/.test(line)) {
      cut = offset;
      break;
    }
    offset += rawLine.length;
  }
  if (headerEnd < 0)
    return (
      text.trimEnd() +
      "\n\n## " +
      (zh ? "相关资料" : "Related materials") +
      "\n\n- " +
      link +
      "\n"
    );
  return (
    text.slice(0, cut).trimEnd() +
    "\n- " +
    link +
    "\n" +
    (cut < text.length ? "\n" + text.slice(cut) : "")
  );
}
export async function save(
  app: App,
  c: Config,
  d: Draft,
  batch?: { entry: Word; names: Set<string>; subFolder?: string },
) {
  validate(c);
  if (!c.subjects.includes(d.subject) || (!d.text.trim() && !d.images.length))
    throw Error(
      c.zh
        ? "请选择学科，填写正文或添加图片"
        : "Choose a subject and add text or an image",
    );
  const v = app.vault;
  const topic =
    d.topic &&
    choices(app, c.folders.topics, d.subject).find(
      (x) => x.basename === d.topic,
    );
  const unit =
    d.unit &&
    choices(app, c.folders.units, d.subject).find((x) => x.basename === d.unit);
  if ((d.topic && !topic) || (d.unit && !unit))
    throw Error(
      c.zh ? "关联页面已变动，请重新选择" : "Reselect the linked page",
    );
  const answerImages = d.answerImages ?? [];
  const subFolder = batch?.subFolder?.trim();
  if (subFolder && !safePart(subFolder))
    throw Error((c.zh ? "非法路径 " : "Invalid path ") + subFolder);
  const dir =
    directory(c.folders[paths[d.mode]], d.subject) +
    (subFolder ? "/" + subFolder : "");
  for (const folder of [
    dir,
    ...(d.images.length || answerImages.length
      ? [imageDirectory(c, d.subject)]
      : []),
  ]) {
    let path = "";
    for (const part of folder.split("/")) {
      path += (path ? "/" : "") + part;
      if (!v.getAbstractFileByPath(path)) await v.createFolder(path);
      if (!(v.getAbstractFileByPath(path) instanceof TFolder))
        throw Error(path);
    }
  }
  const base = titleFor(d, c),
    existing =
      batch?.names ??
      new Set(
        v.getMarkdownFiles().map((f) => f.basename.normalize().toLowerCase()),
      );
  let title = base,
    i = 2;
  while (existing.has(title.normalize().toLowerCase()))
    title = base + " (" + i++ + ")";
  const added: TFile[] = [];
  const addedQuestion: TFile[] = [];
  const addedAnswer: TFile[] = [];
  let note;
  let metadata: Record<string, string | string[]>;
  try {
    const saveImage = async (img: { file: File; ext: string }) => {
      const uid = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
        n.toString(16).padStart(8, "0"),
      ).join("");
      const created = await v.createBinary(
        imageDirectory(c, d.subject) + "/sf-" + uid + "." + img.ext,
        await img.file.arrayBuffer(),
      );
      added.push(created);
      return created;
    };
    for (const img of d.images) addedQuestion.push(await saveImage(img));
    for (const img of answerImages) addedAnswer.push(await saveImage(img));
    const { fm, body } = render(
      c,
      d,
      title,
      addedQuestion.map((f) => f.name),
      addedAnswer.map((f) => f.name),
    );
    if (batch) {
      fm.sf_word = batch.entry.word;
      fm.sf_meaning = batch.entry.meaning;
      fm.sf_example = batch.entry.example;
    }
    metadata = fm;
    note = await v.create(
      dir + "/" + title + ".md",
      "---\n" + stringifyYaml(fm).trimEnd() + "\n---\n\n" + body + "\n",
    );
  } catch (e) {
    const left: string[] = [];
    for (const file of added)
      try {
        if (v.getAbstractFileByPath(file.path) === file)
          await v.trash(file, false);
      } catch {
        left.push(file.path);
      }
    if (left.length)
      throw Error(String(e) + " · " + left.join(", "), { cause: e });
    throw e;
  }
  batch?.names.add(title.normalize().toLowerCase());
  const ref = "[[" + note.path.slice(0, -3) + "]]",
    warnings: string[] = [];
  if (c.backlinks && topic)
    try {
      await v.process(topic, (t) => append(t, ref, c.legacy || c.zh));
    } catch {
      warnings.push(topic.path);
    }
  if (c.backlinks && unit)
    try {
      await app.fileManager.processFrontMatter(unit, (fm) => {
        const key = c.keys[8],
          items = fm[key] ?? [];
        if (!Array.isArray(items)) throw Error();
        if (!items.includes(ref)) fm[key] = [...items, ref];
      });
    } catch {
      warnings.push(unit.path);
    }
  return { note, warnings, metadata };
}

// Restrict repairs to StudyFlow's own fields and plain basename links.
// Aliases, subpaths and hand-written links elsewhere are left untouched.
export async function repairLinks(app: App, c: Config, file: TFile) {
  const [record, subjectKey, kind, , topic, unit] = c.keys;
  const files = app.vault.getMarkdownFiles();
  function changes(fm: Record<string, unknown>) {
    const patch: Record<string, unknown> = {};
    const subject = fm[subjectKey];
    if (
      fm[record] !== c.values[0] ||
      typeof subject !== "string" ||
      !c.subjects.includes(subject) ||
      !modes.some(
        (i) =>
          fm[kind] === c.values[i + 1] &&
          file.parent?.path === directory(c.folders[paths[i]], subject),
      )
    )
      return patch;
    for (const [key, dir] of [
      [topic, c.folders.topics],
      [unit, c.folders.units],
    ]) {
      const value = fm[key];
      const parent = directory(dir, subject);
      function fix(link: unknown) {
        if (typeof link !== "string") return link;
        const match = /^\[\[([^/[\]#|^]+)\]\]$/.exec(link);
        if (!match) return link;
        const name = match[1];
        const path = parent + "/" + name;
        const same = files.filter(
          (x) =>
            x.basename.normalize().toLowerCase() ===
            name.normalize().toLowerCase(),
        );
        return same.length > 1 && same.some((x) => x.path === path + ".md")
          ? "[[" + path + "]]"
          : link;
      }
      if (Array.isArray(value)) {
        const updated = value.map(fix);
        if (updated.some((item, i) => item !== value[i])) patch[key] = updated;
      } else if (fix(value) !== value) patch[key] = fix(value);
    }
    return patch;
  }
  const cached = app.metadataCache.getFileCache(file)?.frontmatter;
  if (!cached || !Object.keys(changes(cached)).length) return false;
  let changed = false;
  await app.fileManager.processFrontMatter(file, (fm) => {
    const patch = changes(fm);
    changed = Object.keys(patch).length > 0;
    Object.assign(fm, patch);
  });
  return changed;
}
