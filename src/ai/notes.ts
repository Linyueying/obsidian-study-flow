import type { Vault } from "obsidian";
import { type Config, paths, safePart, validate } from "../config";
import { directory } from "../layout";
import { blank, render, words } from "../model";
import { type CatalogEntry, fail, reconcile, payload } from "./protocol";
import { type Snapshot, take } from "./changes";
import {
  addQuestion,
  asPlain,
  frontmatter,
  hasLink,
  markdown,
  section,
  stem,
  wiki,
} from "./markdown";

function layout(c: Config) {
  // Switching UI language must not move an existing index.
  const cn = c.legacy;
  return {
    templates: cn && c.folders.concepts.includes("{subject}"),
    mapTitle: cn ? "专题地图" : "Topic map",
    modules: c.folders.index + (cn ? "/知识模块" : "/Modules"),
    topicType: cn ? "专题" : "topic",
  };
}
export const mapPath = (c: Config) =>
  c.folders.index + "/" + layout(c).mapTitle + ".md";

// Preserve individual options and lines of working in Markdown reading view.
function scannedText(value: string) {
  return asPlain(value).replace(/([^\n])\n(?=[^\n])/g, "$1  \n");
}

// For outbound suggestions use names only. Never read existing note bodies into a request.
export function catalog(vault: Vault, c: Config): CatalogEntry[] {
  const { modules } = layout(c);
  const files = vault.getMarkdownFiles();
  return c.subjects.map((subject) => {
    const folder = directory(c.folders.topics, subject);
    const prefix = subject + " · ";
    const entry: CatalogEntry = { subject, modules: [], topics: [] };
    for (const f of files) {
      if (f.parent?.path === folder) entry.topics.push(f.basename);
      if (f.parent?.path === modules && f.basename.startsWith(prefix))
        entry.modules.push(f.basename.slice(prefix.length));
    }
    entry.topics.sort();
    entry.modules.sort();
    return entry;
  });
}

export async function prepare(
  vault: Vault,
  c: Config,
  input: unknown,
  source: string,
) {
  validate(c);
  const m = reconcile(input, catalog(vault, c)),
    subject = m.subject;
  payload(source, undefined, !!m.scan);
  const { mapTitle, modules, templates, topicType } = layout(c);
  const [record, subjectKey] = c.keys;
  const zh = c.zh || c.legacy;
  const mode =
    m.scan?.kind === "example" ? 0 : m.scan?.kind === "mistake" ? 2 : 1;
  const title = words(zh)[mode] + "｜" + m.title;
  const moduleName = subject + " · " + m.module;
  if (!safePart(title) || !safePart(moduleName))
    fail(
      "标题或模块名过长，请缩短后重试。",
      "Shorten the title or module name.",
    );
  const note = await take(
    vault,
    directory(c.folders[paths[mode]], subject) + "/" + title + ".md",
  );
  if (note.file)
    fail(
      "已存在同名笔记，请修改标题。",
      "A note with this title already exists.",
    );
  const topic = await take(
    vault,
    directory(c.folders.topics, subject) + "/" + m.topic + ".md",
  );
  const module = await take(vault, modules + "/" + moduleName + ".md");
  const map = await take(vault, mapPath(c));
  const all = [note, topic, module, map];
  if (
    new Set(all.map((f) => f.path.normalize().toLowerCase())).size !==
    all.length
  )
    fail(
      "目标路径重复，请检查目录设置。",
      "Target paths overlap. Check your folder settings.",
    );

  const deps: Snapshot[] = [];
  async function template(name: string) {
    if (!templates) return;
    const file = await take(vault, "91-模板/" + name + ".md");
    deps.push(file);
    if (file.before !== null) return frontmatter(file.before);
  }

  const topicLink = wiki(topic.path, m.topic);
  const moduleLink = wiki(module.path, m.module);
  const sourceLink = wiki(note.path, title);
  const sourceRaw = "[[" + stem(note.path) + "]]";
  const qa = m.questions.map((q) => ({
    question: asPlain(q.question),
    summary: asPlain(q.summary),
    pitfall: asPlain(q.pitfall),
  }));
  const summary = qa.map((q) => "- " + q.summary).join("\n");
  const traps = qa
    .filter((q) => q.pitfall)
    .map((q) => "- " + q.pitfall)
    .join("\n");
  const tpl = mode === 1 ? await template("新知识点") : undefined;
  let generated = tpl?.body.replace(/\{\{title\}\}/g, () => title) ?? "";
  generated = section(
    generated,
    zh ? (mode === 1 ? "一句话结论" : "解题要点") : "Key points",
    summary,
  );
  if (traps)
    generated = section(
      generated,
      zh ? "最容易错在哪里" : "Common pitfalls",
      traps,
    );
  generated = section(
    generated,
    zh ? "合上笔记后自测" : "Self-test",
    qa.map((q) => "- " + q.question).join("\n"),
  );
  const draft = blank(mode, subject, m.topic);
  const extra =
    m.scan && source.trim()
      ? (zh ? "## 补充说明" : "## Context") + "\n\n" + source.trim()
      : "";
  const answer = m.scan ? scannedText(m.scan.answer) : "";
  if (m.scan && mode !== 1) {
    draft.text =
      (zh ? "## 题目" : "## Problem") + "\n\n" + scannedText(m.scan.text);
    // Keep hints and solutions behind the same reveal as a manual exercise.
    draft.answer = [answer, extra, generated.trim()]
      .filter(Boolean)
      .join("\n\n");
  } else {
    draft.text = [
      zh ? "## 原始笔记" : "## Original note",
      m.scan ? scannedText(m.scan.text) : source.trim(),
      answer ? (zh ? "## 答案与解析" : "## Solution") + "\n\n" + answer : "",
      extra,
      generated.trim(),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  const { fm, body } = render(c, draft, title, []);
  note.after = markdown(
    { ...tpl?.fields, ...fm },
    tpl ? "# " + title + "\n\n" + draft.text : body,
  );

  if (topic.before !== null) {
    // A plain topic in the general preset can be linked without writing to it.
    if (c.legacy || c.backlinks || topic.before.startsWith("---")) {
      const fields = frontmatter(topic.before).fields;
      if (fields[subjectKey] !== subject || fields[record] !== topicType)
        fail(
          "同名文件类型或学科不符，请检查 " + topic.path,
          "Unrecognized topic or subject at " + topic.path,
        );
    }
  } else {
    const t = await template("新专题");
    const fields = { ...t?.fields, [record]: topicType, [subjectKey]: subject };
    let text =
      t?.body.replace(/\{\{title\}\}/g, () => m.topic) ?? "# " + m.topic;
    if (m.topicSummary)
      text = section(
        text,
        zh ? "这个专题解决什么问题" : "Overview",
        asPlain(m.topicSummary),
      );
    topic.after = markdown(
      fields,
      (zh ? "所属模块　" : "Module · ") + moduleLink + "\n\n" + text,
    );
  }
  if ((c.backlinks || !topic.file) && !hasLink(vault, topic.after, note.path))
    topic.after = section(
      topic.after,
      zh ? "相关资料" : "Related materials",
      "- " + sourceRaw,
    );

  const style = c.legacy ? { cssclasses: ["study-hub", "subject-page"] } : {};
  if (module.before !== null) {
    const { fields, body } = frontmatter(module.before);
    if (
      fields[subjectKey] !== subject ||
      fields[record] != null ||
      !(
        fields.sf_module === true ||
        body.includes("[[专题地图") ||
        body.includes("[!question]")
      )
    )
      fail(
        "未识别为同学科的模块，请检查 " + module.path,
        "Unrecognized module or subject at " + module.path,
      );
  } else {
    let intro = "# " + m.module + "\n\n" + wiki(map.path, mapTitle);
    const index =
      c.folders.index + "/" + subject + (c.legacy ? "索引" : "") + ".md";
    if (vault.getAbstractFileByPath(index))
      intro += "　·　" + wiki(index, subject);
    if (m.moduleSummary) intro += "\n\n" + asPlain(m.moduleSummary);
    if (templates && vault.getAbstractFileByPath("92-数据库/模块内查找.base"))
      intro += "\n\n## 更多笔记\n\n![[模块内查找.base#最近补充]]";
    module.after = markdown(
      { ...style, sf_module: true, [subjectKey]: subject },
      intro,
    );
  }
  for (const q of qa)
    module.after = addQuestion(
      module.after,
      q,
      m.topic,
      sourceLink,
      topicLink,
      zh,
    );
  if (map.before !== null) {
    const { fields, body } = frontmatter(map.before);
    if (
      fields[record] != null ||
      !body.split(/\r?\n/).some((line) => line.trim() === "# " + mapTitle)
    )
      fail(
        "已有同名页面，未识别为专题地图，无法安全追加。",
        "A different file occupies the topic map path.",
      );
  } else {
    const home = c.home + ".md";
    map.after = markdown(
      style,
      "# " +
        mapTitle +
        (vault.getAbstractFileByPath(home)
          ? "\n\n" + wiki(home, zh ? "首页" : "Home")
          : ""),
    );
  }
  if (!hasLink(vault, map.after, module.path))
    map.after = section(
      map.after,
      subject,
      "- " + moduleLink,
      zh ? "复习与整理" : "Review",
    );

  const changes = all.filter((r) => r.before !== r.after);
  return {
    changes,
    deps: [...deps, ...all.filter((r) => r.before === r.after)],
    note,
    topic,
    module,
    map,
    m,
  };
}

export type Plan = Awaited<ReturnType<typeof prepare>>;
