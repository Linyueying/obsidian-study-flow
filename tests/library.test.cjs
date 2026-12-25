const test = require("node:test");
const assert = require("node:assert/strict");
const { loadModules } = require("./load.cjs");
class TFile {
  constructor(path, mtime = 1) {
    this.path = path;
    this.stat = { mtime };
  }
  get basename() {
    return this.path.split("/").pop().slice(0, -3);
  }
  get extension() {
    return this.path.split(".").pop();
  }
}
class TFolder {}
const { material, MaterialIndex, searchMaterials, preset } = loadModules({
  TFile,
  TFolder,
});
const fm = {
  record: "study",
  subject: "Math",
  kind: "mistake",
  status: "retry",
  topic: ["[[Study/Topics/Math/Algebra]]"],
  unit: "[[Unit 1]]",
  review: "2026-03-01",
  source: "Notebook",
};

test("uses configured metadata, skips unrelated files and excludes invalid dates", () => {
  const c = preset(true),
    file = new TFile("题目.md");
  c.keys[6] = "复习日期";
  const frontmatter = {
    记录类型: "资料",
    学科: "数学",
    类别: "错题与薄弱点",
    复习日期: "2025-02-29",
    关联专题: "[[集合]]",
  };
  assert.equal(material(c, file, null), undefined);
  assert.equal(material(c, file, { frontmatter: fm }), undefined);
  const row = material(c, file, { frontmatter });
  assert.equal(row.review, "");
  assert.equal(row.mode, 2);
  assert.deepEqual(row.topics, ["[[集合]]"]);
  frontmatter.复习日期 = "2028-02-29";
  assert.equal(material(c, file, { frontmatter }).review, "2028-02-29");
});

test("due filter includes today, excludes undated, combines subject, type and search", () => {
  const rows = ["2026-03-01", "2026-02-28", "2026-03-02", ""].map((review, i) =>
    material(preset(), new TFile(i + ".md", i), {
      frontmatter: { ...fm, review },
    }),
  );
  rows[0].mode = 1;
  rows[2].subject = "Physics";
  assert.deepEqual(
    searchMaterials(rows, { due: true }, "2026-03-01").map((r) => r.title),
    ["1", "0"],
  );
  for (const query of ["algebra", "Unit 1", "notebook", "ReTry"]) {
    assert.deepEqual(
      searchMaterials(rows, { mode: 2, subject: "Math", query }).map(
        (r) => r.title,
      ),
      ["3", "1"],
    );
  }
  assert.deepEqual(searchMaterials(rows, { mode: 0 }), []);
});

test("incremental metadata, file and folder events keep the index current until unload", () => {
  const events = new Map(),
    files = new Map(),
    caches = new Map();
  const on = (name, cb) => {
    events.set(name, cb);
    return name;
  };
  const registered = [];
  const app = {
    vault: {
      on,
      getMarkdownFiles: () => [...files.values()],
      getAbstractFileByPath: (path) => files.get(path),
    },
    metadataCache: { on, getFileCache: (f) => caches.get(f) },
  };
  const file = new TFile("a.md");
  files.set(file.path, file);
  let config = preset();
  const index = new MaterialIndex(app, () => config);
  index.start({ registerEvent: (ref) => registered.push(ref) });
  assert.equal(registered.length, 5);
  assert.equal(index.snapshot().length, 0);
  let notices = 0;
  const unsubscribe = index.subscribe(() => notices++);
  const cache = { frontmatter: fm };
  caches.set(file, cache);
  events.get("resolved")();
  assert.equal(index.snapshot().length, 1);
  assert.equal(index.snapshot()[0].mode, 2);
  events.get("changed")(file, "", { frontmatter: {} });
  assert.equal(index.snapshot().length, 0);
  events.get("create")(file);
  assert.equal(index.snapshot().length, 1);
  files.delete(file.path);
  file.path = "Folder/b.md";
  files.set(file.path, file);
  caches.delete(file);
  events.get("rename")(file, "a.md");
  assert.deepEqual(
    index.snapshot().map((r) => r.title),
    ["b"],
  );
  caches.set(file, cache);
  file.path = "Next/b.md";
  files.clear();
  files.set(file.path, file);
  events.get("rename")(new TFolder(), "Folder");
  assert.equal(index.snapshot()[0].path, "Next/b.md");
  config = preset(true);
  index.rebuild();
  assert.equal(index.snapshot().length, 0);
  config = preset();
  index.rebuild();
  assert.equal(index.snapshot().length, 1);
  assert(notices > 0);
  const previous = notices;
  unsubscribe();
  files.clear();
  events.get("delete")(file);
  events.get("changed")(file, "", cache);
  assert.equal(index.snapshot().length, 0);
  assert.equal(notices, previous);
});

test("cold-start rebuilds on workspace layout ready and stops after unload", () => {
  const events = new Map(),
    files = new Map(),
    caches = new Map(),
    cleanups = [];
  let layoutReady;
  const on = (name, cb) => {
    events.set(name, cb);
    return name;
  };
  const app = {
    vault: {
      on,
      getMarkdownFiles: () => [...files.values()],
      getAbstractFileByPath: (path) => files.get(path),
    },
    metadataCache: { on, getFileCache: (f) => caches.get(f) },
    workspace: { onLayoutReady: (cb) => (layoutReady = cb) },
  };
  const file = new TFile("cold.md");
  files.set(file.path, file);
  const index = new MaterialIndex(app, () => preset());
  index.start({
    registerEvent: () => {},
    register: (fn) => cleanups.push(fn),
  });
  assert.equal(index.snapshot().length, 0);
  caches.set(file, { frontmatter: fm });
  layoutReady();
  assert.equal(index.snapshot().length, 1);
  files.clear();
  cleanups.forEach((fn) => fn());
  events.get("resolved")();
  assert.equal(index.snapshot().length, 1);
});
