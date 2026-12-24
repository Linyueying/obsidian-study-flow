const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
class TFolder {}
function load() {
  const text = buildSync({
    stdin: {
      contents: "export * from './src/model'; export * from './src/store'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "cjs",
    external: ["obsidian"],
    write: false,
  }).outputFiles[0].text;
  const m = { exports: {} };
  new Function("module", "require", text)(m, () => ({
    TFolder,
    stringifyYaml: JSON.stringify,
  }));
  return m.exports;
}
const { preset, blank, validate, context, splitAnswer, render, append, save } =
  load();
function mock() {
  const files = new Map();
  const vault = {
    createFolder: async (p) => files.set(p, new TFolder()),
    getAbstractFileByPath: (p) => files.get(p),
    getMarkdownFiles: () =>
      Array.from(files.values()).filter((f) => f.path?.endsWith(".md")),
    async create(path, text) {
      assert(!files.has(path));
      const name = path.split("/").pop(),
        f = {
          path,
          name,
          basename: name.slice(0, -3),
          parent: { path: path.slice(0, -name.length - 1) },
          text,
          fm: {},
        };
      files.set(path, f);
      return f;
    },
    async process(f, fn) {
      f.text = fn(f.text);
    },
    async createBinary(p, bytes) {
      return this.create(p, bytes);
    },
    async trash(f) {
      files.delete(f.path);
    },
  };
  return {
    vault,
    files,
    fileManager: { processFrontMatter: async (f, fn) => fn(f.fm) },
  };
}
test("vault-relative paths and unique metadata", () => {
  for (const name of [
    "../A",
    "/outside",
    "Study/.obsidian",
    "C:\\vault",
    "Study/CON",
    "Study/!|",
    "Study//Docs",
  ]) {
    const c = preset();
    c.folders.images = name;
    assert.throws(() => validate(c));
  }
  const c = preset();
  c.keys[2] = c.keys[0];
  assert.throws(() => validate(c));
  c.keys = preset().keys;
  c.templates[0] = "empty";
  assert.throws(() => validate(c));
});
test("legacy context, review and links", async () => {
  const c = preset(true),
    a = mock();
  const topic = await a.vault.create(
    "02-专题知识/数学/分数.md",
    "# 分数\n\n## 相关资料\n\n- [[旧题]]\n\n## 练习\n",
  );
  const unit = await a.vault.create("01-教材单元/数学/第一讲.md", "");
  const ctx = context(c, topic.path);
  assert.equal(ctx.subject, "数学");
  assert(ctx.show);
  const d = blank(2, ctx.subject, ctx.topic, unit.basename);
  d.text = "1/2 + 1/3\n答案：5/6";
  d.date = "2027-01-10";
  const { note } = await save(a, c, d);
  assert.match(note.path, /^05-错题与薄弱点\/数学\//);
  assert.match(note.text, /待重做/);
  assert.match(note.text, /#重做 .*2027-01-10/);
  assert.match(note.text, /> 5\/6/);
  assert.match(topic.text, /旧题/);
  assert(topic.text.indexOf(note.basename) < topic.text.indexOf("## 练习"));
  assert.equal(unit.fm.关联学习资料[0], "[[" + note.basename + "]]");
  assert.equal(append(topic.text, unit.fm.关联学习资料[0], true), topic.text);
});
test("custom template, fields and non-destructive duplicate naming", async () => {
  const a = mock(),
    c = preset();
  c.subjects = ["Art"];
  c.folders.concepts = "My notes";
  c.keys[1] = "course";
  c.templates[1] = "{{subject}} / {{kind}}\n{{content}}";
  const d = blank(1, "Art");
  d.title = "Green";
  d.text = "Hue {{title}}";
  const first = await save(a, c, d);
  d.text = "Second";
  const second = await save(a, c, d);
  assert.equal(second.note.path, "My notes/Art/Concept｜Green (2).md");
  assert.match(first.note.text, /"course":"Art"/);
  assert.match(first.note.text, /Art \/ concept\nHue \{\{title\}\}/);
});
test("preserve fenced text, parse Markdown solution and avoid empty dates", () => {
  const d = blank(0, "Math");
  d.text = "Q\n~~~\nAnswer: example\n~~~\n## Solution\n$5$";
  assert.equal(splitAnswer(d).answer, "$5$");
  const r = render(preset(), d, "Test", []);
  assert(!("review" in r.fm));
  assert.match(r.body, /Answer: example/);
  d.answer = "Manual";
  assert.equal(splitAnswer(d).body, d.text);
});
test("failed note creation rolls back only attachments of this attempt", async () => {
  const a = mock(),
    d = blank(0, "Math");
  d.images = [{ file: new Blob(["example"]), ext: "png" }];
  await a.vault.create("existing.md", "keep");
  const create = a.vault.create.bind(a.vault);
  a.vault.create = async (p, t) => {
    if (p.endsWith(".md")) throw Error("full");
    return create(p, t);
  };
  await assert.rejects(save(a, preset(), d), /full/);
  assert(!Array.from(a.files.keys()).some((k) => k.endsWith(".png")));
  assert.equal(a.files.get("existing.md").text, "keep");
});
test("failed reverse update preserves the new note and returns a warning", async () => {
  const a = mock(),
    c = preset();
  c.backlinks = true;
  await a.vault.create("Study/Topics/Math/Signs.md", "");
  a.vault.process = async () => {
    throw Error("locked");
  };
  const d = blank(0, "Math", "Signs");
  d.text = "Signs";
  const r = await save(a, c, d);
  assert.equal(r.warnings.length, 1);
  assert(a.files.has(r.note.path));
});
