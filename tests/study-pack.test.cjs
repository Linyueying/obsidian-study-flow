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
  class TFolder {}
  const { installStudyPack } = loadModules({
    TFile,
    TFolder,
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
  config.zh = false;
  await run(pack("03-课程笔记/../x.md"));
  assert.match(notice, /Invalid path/);
  const multiZip = new Blob([
    execFileSync("python3", [
      "-c",
      `
import io,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,"w") as z:
 z.writestr("03-课程笔记/化学/a.md","A",compress_type=zipfile.ZIP_DEFLATED)
 z.writestr("03-课程笔记/化学/b.md","B",compress_type=zipfile.ZIP_DEFLATED)
import sys; sys.stdout.buffer.write(b.getvalue())`,
    ]),
  ]);
  files.clear();
  files.set("03-课程笔记/化学", Buffer.from("file-blocking-folder"));
  await run(multiZip);
  assert.deepEqual(plan.conflict, ["03-课程笔记/化学"]);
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
  // Custom subjects beyond the 5 classic Gaokao subjects and general English packs.
  const bioCfg = subjectPreset();
  bioCfg.subjects = [...bioCfg.subjects, "生物"];
  assert.deepEqual(
    mapPack(
      [entry("06-生物/课程笔记/细胞.md"), entry("90-附件/生物/cell.png")],
      bioCfg,
    ).map((x) => x.path),
    ["生物/课程笔记/细胞.md", "90-附件/生物/cell.png"],
  );
  const genCfg = preset(false, false);
  assert.deepEqual(
    mapPack(
      [entry("Study/Concepts/Math/Limits.md"), entry("Study/Images/g.png")],
      genCfg,
    ).map((x) => x.path),
    ["Study/Concepts/Math/Limits.md", "Study/Images/g.png"],
  );
});

test("ZIP importer ignores OS junk, unwraps outer folder, supports general packs and rolls back on failure", async (t) => {
  let pick, input, notice;
  class TFile {
    constructor(path) {
      this.path = path;
    }
  }
  class TFolder {}
  const { installStudyPack, preset: makePreset } = loadModules({
    TFile,
    TFolder,
    Notice: class {
      constructor(s) {
        notice = s;
      }
    },
  });
  const files = new Map(),
    dirs = new Set();
  let failOnNote = false;
  const vault = {
    adapter: { exists: async (p) => files.has(p) || dirs.has(p) },
    getAbstractFileByPath: (p) => (files.has(p) ? new TFile(p) : null),
    readBinary: async (f) => files.get(f.path),
    createFolder: async (p) => dirs.add(p),
    createBinary: async (p, b) => {
      files.set(p, Buffer.from(b));
      return new TFile(p);
    },
    create: async (p, s) => {
      if (failOnNote) throw Error("disk full");
      files.set(p, Buffer.from(s));
      return new TFile(p);
    },
    trash: async (f) => files.delete(f.path),
  };
  global.document = { createElement: () => (input = { click() {} }) };
  t.after(() => delete global.document);
  const config = makePreset(false, false);
  installStudyPack(
    {
      app: { vault },
      addCommand: (c) => (pick = c.callback),
      addRibbonIcon() {},
    },
    () => config,
    async () => true,
  );
  const wrappedZip = new Blob([
    execFileSync("python3", [
      "-c",
      `
import io,sys,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,"w") as z:
 z.writestr("__MACOSX/._x","junk")
 z.writestr("my-pack/.DS_Store","junk")
 z.writestr("my-pack/Study/Concepts/Math/Limits.md","Calc",compress_type=zipfile.ZIP_DEFLATED)
 z.writestr("my-pack/Study/Images/pic.png",bytes([1,2,3]))
sys.stdout.buffer.write(b.getvalue())`,
    ]),
  ]);
  pick();
  input.files = [wrappedZip];
  await input.onchange();
  assert.deepEqual(
    [...files.keys()],
    ["Study/Images/pic.png", "Study/Concepts/Math/Limits.md"],
  );
  assert.match(notice, /Imported 2 files/);
  // Rollback cleans up already-written image when note write fails midway.
  files.clear();
  dirs.clear();
  failOnNote = true;
  pick();
  input.files = [wrappedZip];
  await input.onchange();
  assert.equal(files.size, 0);
  assert.match(notice, /Rolled back partial writes/);
});
