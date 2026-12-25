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
  installStudyPack(
    {
      app: { vault },
      addCommand: (c) => (pick = c.callback),
      addRibbonIcon: (a, b, c) => assert.equal(c, pick),
    },
    true,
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
  assert.deepEqual([...files.keys()], ["90-附件/p.png", note]);
  assert.equal(files.get(note).toString(), "知识点");
  assert.deepEqual(files.get("90-附件/p.png"), Buffer.from([0, 255]));
  await run(zip);
  assert.match(notice, /跳过 2/);
  files.delete("90-附件/p.png");
  files.set(note, Buffer.from("edited"));
  await run(zip);
  assert.match(notice, /未覆盖/);
  assert.equal(files.size, 1);
  assert.equal(files.get(note).toString(), "edited");
});
