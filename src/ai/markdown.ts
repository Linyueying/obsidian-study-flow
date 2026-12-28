import { parseYaml, stringifyYaml, type Vault } from "obsidian";
import { fail, norm, type Question } from "./protocol";

const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m;
export function frontmatter(text: string) {
  const match = front.exec(text);
  if (!match || match.index !== 0)
    fail(
      "页面缺少有效属性区。请先检查对应文件。",
      "Expected a valid frontmatter block.",
    );
  let fields: unknown;
  try {
    fields = parseYaml(match[1]);
  } catch {
    fail("页面属性无法解析，已停止。", "Invalid YAML in frontmatter.");
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    fail("页面属性格式不正确。", "Invalid frontmatter fields.");
  return {
    fields: fields as Record<string, unknown>,
    body: text.slice(match[0].length),
  };
}
export const markdown = (fm: Record<string, unknown>, body: string) =>
  "---\n" + stringifyYaml(fm).trimEnd() + "\n---\n\n" + body.trim() + "\n";
export const stem = (path: string) => path.slice(0, -3);
export const wiki = (path: string, label: string) =>
  "[[" + stem(path) + "|" + label + "]]";

// Match only rendered lines. Keep offsets identical so insertions never rewrite YAML or fenced examples.
function visible(text: string) {
  const fm = front.exec(text);
  const start = fm?.index === 0 ? fm[0].length : 0;
  let fence = "";
  const masked = text.slice(start).replace(/^.*$/gm, (line) => {
    const m = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        m &&
        m[1][0] === fence[0] &&
        m[1].length >= fence.length &&
        !m[2].trim()
      )
        fence = "";
    } else if (m) fence = m[1];
    else return line;
    return " ".repeat(line.length);
  });
  if (fence)
    fail(
      "存在未闭合的代码块，无法安全追加。",
      "Cannot append after an unclosed code fence.",
    );
  return text.slice(0, start).replace(/[^\r\n]/g, " ") + masked;
}

export function hasLink(vault: Vault, s: string, path: string) {
  const p = stem(path),
    leaf = p.slice(p.lastIndexOf("/") + 1);
  return Array.from(
    visible(s).matchAll(/\[\[([^\]#|\r\n]+)(?:[#|][^\]\r\n]*)?\]\]/g),
    (m) => m[1].replace(/\.md$/i, ""),
  ).some(
    (x) =>
      x === p ||
      (x === leaf &&
        vault.getMarkdownFiles().filter((f) => f.basename === leaf).length ===
          1),
  );
}

function at(text: string, index: number, added: string) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const before = text.slice(0, index),
    after = text.slice(index);
  const lead =
    !before || before.endsWith(nl + nl)
      ? ""
      : before.endsWith(nl)
        ? nl
        : nl + nl;
  const tail = after ? nl + nl : nl;
  return before + lead + added.trim().replace(/\r?\n/g, nl) + tail + after;
}
export function section(
  text: string,
  heading: string,
  extra: string,
  beforeHeading = "",
) {
  const headers = [...visible(text).matchAll(/^##[ \t]+([^\r\n]+)\r?$/gm)];
  const i = headers.findIndex((m) => m[1].trim() === heading);
  if (i >= 0) return at(text, headers[i + 1]?.index ?? text.length, extra);
  return at(
    text,
    headers.find((h) => h[1].trim() === beforeHeading)?.index ?? text.length,
    "## " + heading + "\n\n" + extra,
  );
}

export function addQuestion(
  body: string,
  q: Question,
  group: string,
  sourceLink: string,
  topicLink: string,
  zh: boolean,
) {
  const lines = [
    ...visible(body).matchAll(/^> \[!question\][-+]?[ \t]+([^\r\n]+)\r?$/gm),
  ];
  const exists = lines.find((m) => norm(m[1]) === norm(q.question));
  const extra = [
    q.pitfall ? (zh ? "> - 易错　" : "> - Pitfall · ") + q.pitfall : null,
    (zh ? "> - 笔记　" : "> - Note · ") + sourceLink,
    (zh ? "> - 专题　" : "> - Topic · ") + topicLink,
  ].filter(Boolean);
  if (exists && exists.index !== undefined) {
    const next =
      body.slice(exists.index).match(/^(?:>[^\r\n]*(?:\r?\n|$))+/)?.[0] ||
      exists[0];
    const pos = exists.index + next.length;
    const nl = body.includes("\r\n") ? "\r\n" : "\n";
    const more = [
      ">",
      (zh ? "> - 补充　" : "> - Additional point · ") + q.summary,
      ...extra,
    ];
    return (
      body.slice(0, pos) +
      (next.endsWith("\n") ? "" : nl) +
      more.join(nl) +
      nl +
      body.slice(pos)
    );
  }
  const block = [
    "> [!question]- " + q.question,
    ">",
    (zh ? "> - 要点　" : "> - Key point · ") + q.summary,
    ...extra,
  ].join("\n");
  return section(body, group, block, zh ? "更多笔记" : "More notes");
}

export function asPlain(value: string) {
  return value.replace(/#/g, "＃").replace(/<(?=[A-Za-z!/])/g, "< ");
}
