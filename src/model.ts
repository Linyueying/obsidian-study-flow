export type Mode = 0 | 1 | 2;
export const modes = [0, 1, 2] as const;
export const words = (zh: boolean) =>
  zh ? ["例题", "知识点", "错题"] : ["Example", "Concept", "Mistake"];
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
export type Config = ReturnType<typeof preset>;
export function safePart(s: string) {
  return (
    !!s &&
    s === s.trim() &&
    !/^[.]|[. ]$|[\\/:*?"<>|#^\[\]\x00-\x1f]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(
      s,
    ) &&
    new TextEncoder().encode(s).length <= 200
  );
}
export function validate(c: Config) {
  const error = (s: string) => {
    throw Error(s);
  };
  if (
    !Array.isArray(c.subjects) ||
    !c.subjects.length ||
    !c.subjects.every(safePart) ||
    new Set(c.subjects.map((x) => x.toLowerCase())).size !== c.subjects.length
  )
    error(c.zh ? "请检查学科名与重复项" : "Invalid or duplicate subjects");
  for (const s of [...paths.map((k) => c.folders[k]), c.home])
    if (!s?.split("/").every(safePart))
      error((c.zh ? "非法路径 " : "Invalid path ") + s);
  if (
    c.keys.length !== 9 ||
    new Set(c.keys.map((x) => x.toLowerCase())).size !== 9 ||
    c.values.length !== 6 ||
    [...c.keys, ...c.values].some(
      (x) =>
        typeof x !== "string" ||
        !x.trim() ||
        ["__proto__", "prototype", "constructor"].includes(x),
    )
  )
    error(
      c.zh ? "字段名必须唯一，字段值不能为空" : "Check field names and values",
    );
  if (
    c.templates.length !== 3 ||
    c.templates.some((t) => !t.includes("{{content}}"))
  )
    error(
      c.zh ? "每个模板须含 {{content}}" : "Each template needs {{content}}",
    );
}
export function blank(mode: Mode, subject = "", topic = "", unit = "") {
  return {
    mode,
    subject,
    topic,
    unit,
    title: "",
    text: "",
    answer: "",
    thought: "",
    source: "",
    date: "",
    images: [] as { file: File; ext: string }[],
  };
}
export type Draft = ReturnType<typeof blank>;
export function dateKey(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
}
export function titleFor(d: Draft, c: Config) {
  const first =
    d.text
      .trim()
      .split(/\r?\n/)
      .find((x) => !/^[-#\s$]*$/.test(x)) || "";
  const value = (d.title.trim() || Array.from(first).slice(0, 28).join(""))
    .replace(/[\\/:*?"<>|#^\[\]{}$\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const label =
    Array.from(value)
      .slice(0, 48)
      .join("")
      .replace(/[. ]+$/, "") ||
    dateKey() + " " + new Date().toTimeString().slice(0, 8).replace(/:/g, "");
  return words(c.zh)[d.mode] + "｜" + label;
}
export function splitAnswer(d: Draft) {
  let body = d.text.trim().replace(/\r\n?/g, "\n"),
    answer = d.answer.trim();
  if (d.mode !== 1 && !answer) {
    const lines = body.split("\n");
    let fence = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i],
        marker = line.match(/^\s*([\x60]{3,}|~{3,})/);
      if (marker) {
        if (!fence) fence = marker[1][0];
        else if (marker[1][0] === fence) fence = "";
        continue;
      }
      if (!i || fence) continue;
      const match = line.match(
        /^\s*(?:#{1,6}\s*|\*\*)?(答案与解析|答案及解析|参考答案|答案|解析|解答|answer|solution|explanation)(?:\*\*)?\s*(?:[：:]\s*(?:\*\*)?(.*)|$)/i,
      );
      if (match) {
        const tail = [match[2] || "", ...lines.slice(i + 1)].join("\n").trim();
        if (tail) {
          body = lines.slice(0, i).join("\n").trim();
          answer = tail;
          break;
        }
      }
    }
  }
  return { body, answer };
}
export function render(c: Config, d: Draft, title: string, images: string[]) {
  const [record, subject, kind, status, topic, unit, date, source] = c.keys;
  const fm: Record<string, string | string[]> = {
    [record]: c.values[0],
    [subject]: d.subject,
    [kind]: c.values[1 + d.mode],
    [status]: c.values[d.mode === 2 ? 5 : 4],
  };
  for (const [key, value] of [
    [topic, d.topic],
    [unit, d.unit],
  ])
    if (value) fm[key] = ["[[" + value + "]]"];
  if (d.date) fm[date] = d.date;
  if (d.source.trim()) fm[source] = d.source.trim();
  const { body, answer } = splitAnswer(d);
  const blocks = [body, ...images.map((n) => "![[" + n + "]]")];
  if (d.thought.trim())
    blocks.push(
      "## " +
        (c.zh ? "思路与易错点" : "Notes and pitfalls") +
        "\n\n" +
        d.thought.trim(),
    );
  if (answer)
    blocks.push(
      d.mode === 1
        ? "## " + (c.zh ? "补充" : "Details") + "\n\n" + answer
        : "> [!example]- " +
            (c.zh ? "答案与解析" : "Solution") +
            "\n" +
            answer
              .split("\n")
              .map((x) => "> " + x)
              .join("\n"),
    );
  if (d.mode === 2)
    blocks.push(
      "- [ ] " +
        (c.zh ? "#重做 独立重做" : "#retry Try again") +
        (d.date ? " 📅 " + d.date : ""),
    );
  const vars: Record<string, string> = {
    title,
    content: blocks.filter(Boolean).join("\n\n"),
    subject: d.subject,
    date: dateKey(),
    kind: c.values[1 + d.mode],
  };
  return {
    fm,
    body: c.templates[d.mode].replace(
      /\{\{(title|content|subject|date|kind)\}\}/g,
      (_, k) => vars[k],
    ),
  };
}
