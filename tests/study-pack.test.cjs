const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { loadModules } = require("./load.cjs");

function pack(path) {
  return new Blob([
    execFileSync("python3", [
      "-c",
      `
import io,sys,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,"w") as z:
 z.writestr(sys.argv[1],"知识点",compress_type=zipfile.ZIP_DEFLATED)
 z.writestr("90-附件/p.png",bytes([0,255]))
sys.stdout.buffer.write(b.getvalue())`,
      path,
    ]),
  ]);
}
test("V6 ZIP command validates before writing, imports attachments first and protects edits", async (t) => {
  let pick, input, notice;
  class TFile {
    constructor(path) {
      this.path = path;
    }
  }
  const { installStudyPack } = loadModules({
    TFile,
    Notice: class {
      constructor(s) {
        notice = s;
      }
    },
  });
  const files = new Map(),
    dirs = new Set();
  const vault = {
    adapter: { exists: async (p) => files.has(p) || dirs.has(p) },
    getAbstractFileByPath: (p) => (files.has(p) ? new TFile(p) : null),
    readBinary: async (f) => files.get(f.path),
    createFolder: async (p) => dirs.add(p),
    createBinary: async (p, b) => files.set(p, Buffer.from(b)),
    create: async (p, s) => files.set(p, Buffer.from(s)),
  };
  global.document = { createElement: () => (input = { click() {} }) };
  t.after(() => delete global.document);
  const config = loadModules().preset(true);
  let accepted = false,
    plan;
  installStudyPack(
    {
      app: { vault },
      addCommand: (c) => (pick = c.callback),
      addRibbonIcon: (a, b, c) => assert.equal(c, pick),
    },
    () => config,
    async (_app, _zh, p) => {
      plan = p;
      return accepted;
    },
  );
  async function run(file) {
    pick();
    input.files = [file];
    await input.onchange();
  }
  const note = "03-课程笔记/化学/自测.md",
    zip = pack(note);
  for (const bad of [
    pack("03-课程笔记/../x.md"),
    pack(".obsidian/config.md"),
    zip.slice(0, -2),
  ]) {
    await run(bad);
    assert.equal(files.size + dirs.size, 0);
  }
  await run(zip);
  assert.equal(files.size + dirs.size, 0);
  assert.equal(plan.add.length, 2);
  accepted = true;
  await run(zip);
  assert.deepEqual([...files.keys()], ["90-附件/p.png", note]);
  assert.equal(files.get(note).toString(), "知识点");
  assert.match(notice, /已导入 1/);
  assert.deepEqual(files.get("90-附件/p.png"), Buffer.from([0, 255]));
  await run(zip);
  assert.equal(plan.skip.length, 2);
  files.delete("90-附件/p.png");
  files.set(note, Buffer.from("edited"));
  await run(zip);
  assert.deepEqual(plan.conflict, [note]);
  assert.equal(files.size, 1);
  assert.equal(files.get(note).toString(), "edited");
});

const { subjectPreset, preset, mapPack } = loadModules();
function entry(path, content = "demo") {
  return {
    path,
    data: new TextEncoder().encode(content),
    image: path.endsWith(".png"),
  };
}
test("V6 and subject-first archives converge, including nested Wiki paths and images", () => {
  const c = subjectPreset();
  const old = "03-课程笔记/化学/练习.md",
    next = "03-化学/课程笔记/练习.md";
  const raw =
    "[[01-教材单元/化学/基础#小节|A]]\n![[90-附件/lab/a.png]]\n[[02-专题知识/化学/知识]]\n[[练习]]\n`[[01-教材单元/化学/代码]]`";
  const out = mapPack([entry(old, raw), entry("90-附件/lab/a.png")], c);
  assert.equal(out[0].path, next);
  assert.equal(out[1].path, "90-附件/化学/lab/a.png");
  assert.equal(
    new TextDecoder().decode(out[0].data),
    "[[03-化学/教材单元/基础#小节|A]]\n![[90-附件/化学/lab/a.png]]\n[[03-化学/专题知识/知识]]\n[[练习]]\n`[[01-教材单元/化学/代码]]`",
  );
  assert.deepEqual(mapPack(out, c), out);
  assert.equal(mapPack([entry(next)], preset(true))[0].path, old);
  assert.throws(() => mapPack([entry(old), entry(next)], c));
  assert.throws(() => mapPack([entry("03-化学/教材单元/x.md")], c));
  assert.throws(() => mapPack([entry("03-化学/课程笔记/../x.md")], c));
  assert.throws(() => mapPack([entry("03-课程笔记/x.md")], c));
});
test("ZIP maps each subject to configured folders and rejects unassigned images for a required template", () => {
  const c = subjectPreset();
  c.folders.examples = "练习/{subject}";
  c.folders.images = "图片/{subject}";
  const notes = [
    entry("04-典型例题/物理/a.md"),
    entry("05-英语/错题与薄弱点/b.md"),
  ];
  assert.deepEqual(
    mapPack([...notes, entry("90-附件/物理/a.png")], c).map((x) => x.path),
    ["练习/02-物理/a.md", "05-英语/错题与薄弱点/b.md", "图片/02-物理/a.png"],
  );
  assert.throws(() => mapPack([...notes, entry("90-附件/a.png")], c));
});
