const test = require("node:test");
const assert = require("node:assert/strict");
require("fake-indexeddb/auto");
const { loadPlugin } = require("./load.cjs");

const { Window } = require("happy-dom");
const window = new Window();
const { document } = window;
Object.assign(globalThis, { window, document });
for (const name of [
  "Element",
  "customElements",
  "Node",
  "Text",
  "HTMLElement",
  "HTMLSelectElement",
  "HTMLInputElement",
  "MutationObserver",
  "Document",
  "DocumentFragment",
  "Comment",
])
  globalThis[name] = window[name];

function setup(data, prefs = new Map()) {
  const notices = [],
    commands = [],
    writes = [];
  const StudyFlow = loadPlugin({
    Plugin: class {},
    setIcon() {},
    Modal: class {
      constructor(app) {
        this.app = app;
        this.modalEl = document.createElement("div");
        this.contentEl = document.createElement("div");
        this.modalEl.append(this.contentEl);
      }
      setTitle() {}
      close() {
        this.onClose();
        this.modalEl.remove();
      }
      open() {
        this.opened = true;
        document.body.append(this.modalEl);
        this.onOpen();
      }
    },
    PluginSettingTab: class {},
    Notice: class {
      constructor(message) {
        notices.push(message);
      }
    },
  });
  const plugin = new StudyFlow();
  const on = () => ({});
  Object.assign(plugin, {
    app: {
      vault: {
        getAbstractFileByPath: (path) =>
          ["知识库.md", "92-数据库", "03-课程笔记"].includes(path) ? {} : null,
        getMarkdownFiles: () => [],
        on,
      },
      metadataCache: { on },
      loadLocalStorage: (key) => prefs.get(key),
      saveLocalStorage: (key, value) => prefs.set(key, value),
      workspace: {
        getActiveFile: () => ({ path: "02-专题知识/数学/分数.md" }),
      },
    },
    loadData: async () => data,
    saveData: async (value) => writes.push(value),
    addCommand: (command) => commands.push(command),
    addSettingTab() {},
    addRibbonIcon() {},
    registerMarkdownPostProcessor() {},
    registerDomEvent() {},
    registerEvent() {},
    register() {},
  });
  return { plugin, notices, commands, writes };
}

test("built plugin registers commands and opens a contextual draft from a selection", async () => {
  const { plugin, commands, writes } = setup(null);
  await plugin.onload();
  assert.deepEqual(
    commands.map((c) => c.id),
    [
      "import-study-zip",
      "quick-add",
      "example",
      "concept",
      "mistake",
      "selection",
      "materials",
      "mistakes",
      "today",
      "history",
      "dashboard",
      "vocabulary",
      "repair-links",
    ],
  );
  commands
    .find((c) => c.id === "selection")
    .editorCallback({ getSelection: () => "1/2" });
  const modal = plugin.active;
  assert.ok(modal.opened);
  assert.equal(modal.d.mode, 1);
  assert.equal(modal.d.subject, "数学");
  assert.equal(modal.d.topic, "分数");
  assert.equal(modal.d.text, "1/2");
  plugin.launch(2);
  assert.equal(plugin.active, modal);
  modal.contentEl.querySelector(".sfq-tabs button:last-child").click();
  modal.contentEl.querySelector(".sfq-subjects button:first-child").click();
  await Promise.resolve();
  assert.equal(modal.d.mode, 2);
  assert.equal(modal.d.subject, "语文");
  assert.equal(modal.d.topic, "");
  modal.close();
  plugin.drafts.close();
  assert.deepEqual(writes, []);
});

test("loading old settings migrates in memory without writing to the vault", async () => {
  const { plugin, writes } = setup({ legacy: false, zh: false, last: "Math" });
  await plugin.onload();
  assert.equal(plugin.config.schemaVersion, 1);
  assert.equal(plugin.config.home, "Study/Home");
  assert.equal(plugin.config.last, "Math");
  assert.deepEqual(writes, []);
});

test("newer settings are left intact and no capture commands are enabled", async () => {
  const { plugin, commands, notices, writes } = setup({ schemaVersion: 2 });
  await assert.rejects(plugin.onload(), /Unsupported/);
  assert.match(notices[0], /data\.json/);
  assert.deepEqual(commands, []);
  assert.deepEqual(writes, []);
});

test("close, reload, resume and explicit clear round-trip through capture UI", async () => {
  const prefs = new Map();
  const first = setup(null, prefs).plugin;
  await first.onload();
  first.launch(2, undefined, "Recovery");
  first.active.close();
  first.drafts.close();
  const next = setup(null, prefs).plugin;
  await next.onload();
  next.launch(1, undefined, "different selection");
  const root = next.active.contentEl;
  assert.equal(root.querySelector("textarea").value, "Recovery");
  assert.equal(next.active.d.mode, 2);
  root.querySelector(".sfq-reset").click();
  root.querySelector(".sfq-reset").click();
  next.active.close();
  next.drafts.close();
  const last = setup(null, prefs).plugin;
  await last.onload();
  assert.equal(last.draft, undefined);
  last.drafts.close();
});

test("Svelte material list renders live changes and filters by title", async () => {
  const { plugin, commands } = setup(null);
  await plugin.onload();
  commands.find((c) => c.id === "materials").callback();
  const root = plugin.library.contentEl;
  try {
    await new Promise((resolve) => setImmediate(resolve));
    plugin.app.vault.getMarkdownFiles = () => [
      { path: "Unit.md", basename: "Unit", stat: { mtime: 1 } },
    ];
    plugin.app.metadataCache.getFileCache = () => ({
      frontmatter: { 记录类型: "资料", 学科: "数学", 类别: "典型例题" },
    });
    plugin.index.rebuild();
    await Promise.resolve();
    assert.equal(root.querySelector(".sfq-result strong").textContent, "Unit");
    const search = root.querySelector("input");
    search.value = "Nothing";
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
    await Promise.resolve();
    assert.equal(root.querySelector(".sfq-result"), null);
  } finally {
    plugin.library.close();
    plugin.drafts.close();
  }
});

test("fresh subject-first vault recognizes numbered context and the relocated home", async () => {
  const { plugin, writes } = setup(null);
  plugin.app.vault.getAbstractFileByPath = (p) =>
    ["00-首页/知识库.md", "02-物理/课程笔记"].includes(p) ? {} : null;
  await plugin.onload();
  assert.equal(plugin.config.home, "00-首页/知识库");
  plugin.launch(0, "02-物理/教材单元/电学.md");
  assert.equal(plugin.active.d.unit, "电学");
  assert.equal(plugin.active.d.subject, "物理");
  plugin.active.close();
  plugin.drafts.close();
  assert.deepEqual(writes, []);
});
