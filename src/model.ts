import { directory } from "./layout";
import type { Config } from "./config";

export type Mode = 0 | 1 | 2;
export const modes = [0, 1, 2] as const;
export const words = (zh: boolean) =>
  zh ? ["例题", "知识点", "错题"] : ["Example", "Concept", "Mistake"];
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
    cause: "",
    date: "",
    backlinks: undefined as boolean | undefined,
    images: [] as { file: File; ext: string }[],
    answerImages: [] as { file: File; ext: string }[],
  };
}
export type Draft = ReturnType<typeof blank>;
export function dateKey(offset = 0, base = new Date()) {
  const d = new Date(base.getTime());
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
    // eslint-disable-next-line no-control-regex -- Exclude C0 controls from vault paths.
    .replace(/[\\/:*?"<>|#^[\]{}$\x00-\x1f]/g, " ")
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
      if (!i) continue;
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
export function render(
  c: Config,
  d: Draft,
  title: string,
  images: string[],
  answerImages: string[] = [],
) {
  const [record, subject, kind, status, topic, unit, date, source] = c.keys;
  const fm: Record<string, string | string[]> = {
    [record]: c.values[0],
    [subject]: d.subject,
    [kind]: c.values[1 + d.mode],
    [status]: c.values[d.mode === 2 ? 5 : 4],
  };
  for (const [key, value, parent] of [
    [topic, d.topic, c.folders.topics],
    [unit, d.unit, c.folders.units],
  ])
    if (value) fm[key] = [`[[${directory(parent, d.subject)}/${value}]]`];
  if (d.mode === 2 && d.cause) fm.sf_cause = d.cause;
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
  const answerBody = [answer, ...answerImages.map((n) => "![[" + n + "]]")]
    .filter(Boolean)
    .join("\n\n");
  if (answerBody)
    blocks.push(
      d.mode === 1
        ? "## " + (c.zh ? "补充" : "Details") + "\n\n" + answerBody
        : "> [!example]- " +
            (c.zh ? "答案与解析" : "Solution") +
            "\n" +
            answerBody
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
