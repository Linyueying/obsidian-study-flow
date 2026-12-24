import { App, TFolder, stringifyYaml } from "obsidian";
import { Config, Draft, paths, render, titleFor, validate } from "./model";
export function choices(app: App, parent: string, subject: string) {
  return app.vault
    .getMarkdownFiles()
    .filter(
      (f) =>
        f.parent?.path === parent + "/" + subject &&
        !/[#|^\[\]]/.test(f.basename),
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
        paths.slice(0, 5).some((k) => parent === c.folders[k] + "/" + s),
    ) || "";
  return {
    subject,
    topic: parent === c.folders.topics + "/" + subject ? name : "",
    unit: parent === c.folders.units + "/" + subject ? name : "",
    show:
      path === c.home + ".md" ||
      (!!subject &&
        [
          c.folders.index,
          c.folders.topics + "/" + subject,
          c.folders.units + "/" + subject,
        ].includes(parent)),
  };
}
export function append(text: string, link: string, zh: boolean) {
  if (text.includes(link)) return text;
  const header = /^##[ \t]+(?:相关资料|Related materials)[ \t]*\r?$/im.exec(
    text,
  );
  if (!header)
    return (
      text.trimEnd() +
      "\n\n## " +
      (zh ? "相关资料" : "Related materials") +
      "\n\n- " +
      link +
      "\n"
    );
  const start = header.index + header[0].length;
  const next = text.slice(start).search(/^#{1,2}\s+/m);
  const cut = next < 0 ? text.length : start + next;
  return (
    text.slice(0, cut).trimEnd() +
    "\n- " +
    link +
    "\n" +
    (cut < text.length ? "\n" + text.slice(cut) : "")
  );
}
export async function save(app: App, c: Config, d: Draft) {
  validate(c);
  if (!c.subjects.includes(d.subject) || (!d.text.trim() && !d.images.length))
    throw Error(
      c.zh
        ? "请选择学科，填写正文或添加图片"
        : "Choose a subject and add text or an image",
    );
  const v = app.vault;
  const topic = choices(app, c.folders.topics, d.subject).find(
    (x) => x.basename === d.topic,
  );
  const unit = choices(app, c.folders.units, d.subject).find(
    (x) => x.basename === d.unit,
  );
  if ((d.topic && !topic) || (d.unit && !unit))
    throw Error(
      c.zh ? "关联页面已变动，请重新选择" : "Reselect the linked page",
    );
  const dir = c.folders[paths[d.mode]] + "/" + d.subject;
  for (const folder of [dir, ...(d.images.length ? [c.folders.images] : [])]) {
    let path = "";
    for (const part of folder.split("/")) {
      path += (path ? "/" : "") + part;
      if (!v.getAbstractFileByPath(path)) await v.createFolder(path);
      if (!(v.getAbstractFileByPath(path) instanceof TFolder))
        throw Error(path);
    }
  }
  const base = titleFor(d, c),
    existing = new Set(
      v.getMarkdownFiles().map((f) => f.basename.normalize().toLowerCase()),
    );
  let title = base,
    i = 2;
  while (existing.has(title.normalize().toLowerCase()))
    title = base + " (" + i++ + ")";
  const added = [];
  let note;
  try {
    for (const img of d.images) {
      const uid = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
        n.toString(16).padStart(8, "0"),
      ).join("");
      added.push(
        await v.createBinary(
          c.folders.images + "/sf-" + uid + "." + img.ext,
          await img.file.arrayBuffer(),
        ),
      );
    }
    const { fm, body } = render(
      c,
      d,
      title,
      added.map((f) => f.name),
    );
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
    if (left.length) throw Error(String(e) + " · " + left.join(", "));
    throw e;
  }
  const ref = "[[" + title + "]]",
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
  return { note, warnings };
}
