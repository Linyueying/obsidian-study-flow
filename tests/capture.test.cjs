const test = require("node:test");
const assert = require("node:assert/strict");
const { loadModules } = require("./load.cjs");
class TFolder {}
const {
  preset,
  blank,
  validate,
  context,
  splitAnswer,
  render,
  append,
  save,
  repairLinks,
} = loadModules({ TFolder, stringifyYaml: JSON.stringify });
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
  assert.equal(unit.fm.关联学习资料[0], "[[" + note.path.slice(0, -3) + "]]");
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
  d.text = "Q\n````md\n```\nAnswer: inside\n```\n````\n## Solution\nReal";
  assert.equal(splitAnswer(d).answer, "Real");
  assert.match(splitAnswer(d).body, /Answer: inside/);
  const topicDoc =
    "# T\n\n```md\n## 相关资料\n```\n\n## 相关资料\n\n```md\n## 示例\n```\n\n## 练习\n";
  const appended = append(topicDoc, "[[新题]]", true);
  assert(appended.indexOf("[[新题]]") > appended.indexOf("## 示例"));
  assert(appended.indexOf("[[新题]]") < appended.indexOf("## 练习"));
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

test("failed cleanup reports orphaned images and preserves the original error", async () => {
  const a = mock(),
    d = blank(0, "Math");
  d.images = [{ file: new Blob(["example"]), ext: "png" }];
  const create = a.vault.create.bind(a.vault);
  const failure = Error("disk full");
  a.vault.create = async (path, text) => {
    if (path.endsWith(".md")) throw failure;
    return create(path, text);
  };
  a.vault.trash = async () => {
    throw Error("locked");
  };
  await assert.rejects(save(a, preset(), d), (error) => {
    assert.equal(error.cause, failure);
    assert.match(error.message, /disk full .*Study\/Images\/sf-\w+\.png/);
    return true;
  });
});

test("same names across subjects and page types use qualified paths both ways", async () => {
  const a = mock(),
    c = preset();
  c.backlinks = true;
  for (const subject of ["Math", "Physics"]) {
    for (const type of ["Topics", "Units"])
      await a.vault.create(`Study/${type}/${subject}/One.md`, "");
  }
  for (const subject of ["Math", "Physics"]) {
    const d = blank(2, subject, "One", "One");
    d.text = "Exercises";
    const { note } = await save(a, c, d);
    const fm = JSON.parse(note.text.split("\n")[1]);
    assert.deepEqual(fm.topic, [`[[Study/Topics/${subject}/One]]`]);
    assert.deepEqual(fm.unit, [`[[Study/Units/${subject}/One]]`]);
    const link = "[[" + note.path.slice(0, -3) + "]]";
    assert(a.files.get(`Study/Topics/${subject}/One.md`).text.includes(link));
    assert.deepEqual(
      a.files.get(`Study/Units/${subject}/One.md`).fm.materials,
      [link],
    );
  }
});

test("repair targets only the current note's plain, ambiguous study fields", async () => {
  const a = mock(),
    c = preset();
  a.metadataCache = { getFileCache: (f) => ({ frontmatter: f.fm }) };
  for (const s of ["Math", "Physics"]) {
    await a.vault.create(`Study/Topics/${s}/Motion.md`, "");
    await a.vault.create(`Study/Units/${s}/One.md`, "");
  }
  const note = await a.vault.create(
    "Study/Examples/Math/Trial.md",
    "[[Motion]]",
  );
  note.fm = {
    record: "study",
    subject: "Physics",
    kind: "example",
    topic: ["[[Motion]]", "[[Motion|alias]]", "[[Other/Motion]]"],
    unit: "[[One]]",
    other: "[[One]]",
  };
  assert.equal(await repairLinks(a, c, note), false);
  note.fm.subject = "Math";
  assert.equal(await repairLinks(a, c, note), true);
  assert.deepEqual(note.fm.topic, [
    "[[Study/Topics/Math/Motion]]",
    "[[Motion|alias]]",
    "[[Other/Motion]]",
  ]);
  assert.equal(note.fm.unit, "[[Study/Units/Math/One]]");
  assert.equal(note.fm.other, "[[One]]");
  assert.equal(note.text, "[[Motion]]");
  assert.equal(await repairLinks(a, c, note), false);
});
test("subject preset routes capture, choices, links and backlinks to numbered subject folders", async () => {
  const { subjectPreset, vaultConfig } = loadModules();
  const exists = (p) => ["00-首页/知识库.md", "03-化学/课程笔记"].includes(p);
  const c = vaultConfig(null, false, exists);
  assert.deepEqual(c, subjectPreset());
  const saved = { ...c, home: "知识库", last: "英语" };
  assert.equal(vaultConfig(saved, false, exists).home, "00-首页/知识库");
  assert.equal(saved.home, "知识库");
  assert(context(c, "00-首页/知识库.md").show);
  assert.equal(context(c, "00-首页/化学索引.md").subject, "化学");
  const app = mock();
  const topic = await app.vault.create("03-化学/专题知识/基础.md", "# 基础");
  const unit = await app.vault.create("03-化学/教材单元/第一课.md", "");
  assert.equal(context(c, topic.path).topic, "基础");
  assert.equal(context(c, unit.path).unit, "第一课");
  for (const [mode, folder] of [
    "典型例题",
    "课程笔记",
    "错题与薄弱点",
  ].entries()) {
    const d = blank(mode, "化学", "基础", "第一课");
    d.text = "样题";
    d.images = [{ ext: "png", file: new Blob(["test"]) }];
    const { note, metadata } = await save(app, c, d);
    assert.equal(note.parent.path, "03-化学/" + folder);
    assert.deepEqual(metadata.所属教材单元, ["[[03-化学/教材单元/第一课]]"]);
    assert(topic.text.includes(note.path.slice(0, -3)));
    assert(unit.fm.关联学习资料.includes("[[" + note.path.slice(0, -3) + "]]"));
  }
  assert(app.files.has("90-附件/化学"));
  assert(!Array.from(app.files.keys()).some((p) => p.includes("{subject}")));
});

test("answer images render inside folded solution/details and roll back on failure", async () => {
  const a = mock(),
    c = preset();
  const d = blank(2, "Math");
  d.text = "Solve x^2 = 4";
  d.images = [{ file: new Blob(["q"]), ext: "png" }];
  d.answerImages = [{ file: new Blob(["ans"]), ext: "jpg" }];
  const { note } = await save(a, c, d);
  const splitIdx = note.text.indexOf("> [!example]- Solution");
  assert(splitIdx > 0);
  const before = note.text.slice(0, splitIdx);
  const after = note.text.slice(splitIdx);
  assert.match(before, /!\[\[sf-[0-9a-f]+\.png\]\]/);
  assert(!before.includes(".jpg"));
  assert.match(after, /> !\[\[sf-[0-9a-f]+\.jpg\]\]/);
  const concept = blank(1, "Math");
  concept.text = "Theorem";
  concept.answerImages = [{ file: new Blob(["proof"]), ext: "webp" }];
  const cNote = await save(a, c, concept);
  assert.match(cNote.note.text, /## Details\n\n!\[\[sf-[0-9a-f]+\.webp\]\]/);
  const failing = mock();
  const origCreate = failing.vault.create.bind(failing.vault);
  failing.vault.create = async (p, text) => {
    if (p.endsWith(".md")) throw Error("write failed");
    return origCreate(p, text);
  };
  await assert.rejects(save(failing, c, d), /write failed/);
  assert(!Array.from(failing.files.keys()).some((k) => /\.(png|jpg)$/.test(k)));
});
