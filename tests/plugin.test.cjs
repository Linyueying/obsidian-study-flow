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
    writes = [],
    views = new Map(),
    leaves = [];
  class TFile {
    constructor(path, raw = "") {
      this.path = path;
      this.basename = path.split("/").pop().replace(/\.md$/, "");
      this.extension = path.split(".").pop();
      this.stat = { mtime: 1 };
      this.raw = raw;
    }
  }
  class ItemView {
    constructor(leaf) {
      this.leaf = leaf;
      this.app = leaf.app;
      this.contentEl = document.createElement("div");
      this.contentEl.empty = () => (this.contentEl.innerHTML = "");
      document.body.append(this.contentEl);
    }
    async setState() {}
    async onOpen() {}
    async onClose() {}
  }
  const StudyFlow = loadPlugin({
    Plugin: class {},
    TFile,
    ItemView,
    Component: class {
      load() {}
      unload() {}
    },
    MarkdownRenderer: {
      async render(_app, text, el) {
        el.textContent = text;
      },
    },
    stringifyYaml: JSON.stringify,
    parseYaml: JSON.parse,
    getFrontMatterInfo(raw) {
      return {
        exists: raw.startsWith("---\n"),
        frontmatter: raw.split("\n")[1],
        contentStart: raw.indexOf("\n---\n") + 5,
      };
    },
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
  const app = {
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
      getLeavesOfType: (type) => leaves.filter((l) => l.type === type),
      getLeaf: () => {
        const leaf = {
          app,
          type: "",
          view: null,
          updateHeader() {},
          async setViewState({ type, state }) {
            leaf.type = type;
            leaf.view = views.get(type)(leaf);
            await leaf.view.setState(state, {});
            await leaf.view.onOpen();
          },
          async openFile() {},
        };
        leaves.push(leaf);
        return leaf;
      },
      async revealLeaf() {},
    },
  };
  Object.assign(plugin, {
    app,
    loadData: async () => data,
    saveData: async (value) => writes.push(value),
    addCommand: (command) => commands.push(command),
    addSettingTab() {},
    addRibbonIcon() {},
    registerView: (type, creator) => views.set(type, creator),
    registerMarkdownPostProcessor() {},
    registerDomEvent() {},
    registerEvent() {},
    register() {},
  });
  return { plugin, notices, commands, writes, TFile };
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

test("damaged current-version settings enter safe recovery mode with a settings tab", async () => {
  const { plugin, commands, notices, writes } = setup({
    schemaVersion: 1,
    subjects: [],
  });
  const tabs = [];
  plugin.addSettingTab = (tab) => tabs.push(tab);
  await plugin.onload();
  assert.match(notices[0], /data\.json/);
  assert.ok(plugin.configError);
  assert.equal(tabs.length, 1);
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

test("StudyFlow ItemView renders live changes, switches tabs, runs review queue with shortcuts and undo", async () => {
  const { plugin, commands, TFile } = setup(null);
  await plugin.onload();
  await plugin.openWorkspace("materials");
  const root = plugin.library.contentEl;
  try {
    const f1 = new TFile(
      "Q1.md",
      '---\n{"记录类型":"资料","学科":"数学","类别":"错题与薄弱点","复习状态":"待重做"}\n---\n\n# Q1\n\nFirst Q\n\n> [!example]- 答案与解析\n> First A\n',
    );
    const f2 = new TFile(
      "Q2.md",
      '---\n{"记录类型":"资料","学科":"数学","类别":"错题与薄弱点","复习状态":"待重做"}\n---\n\n# Q2\n\nSecond Q\n\n> [!example]- 答案与解析\n> Second A\n',
    );
    const byPath = new Map([
      [f1.path, f1],
      [f2.path, f2],
    ]);
    plugin.app.vault.getMarkdownFiles = () => [f1, f2];
    plugin.app.vault.getAbstractFileByPath = (p) => byPath.get(p) ?? null;
    plugin.app.vault.read = async (f) => f.raw;
    plugin.app.vault.process = async (f, fn) => (f.raw = fn(f.raw));
    plugin.app.metadataCache.getFileCache = (f) => ({
      frontmatter: JSON.parse(f.raw.split("\n")[1]),
    });
    plugin.index.rebuild();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(root.querySelectorAll(".sfq-result").length, 2);
    const search = root.querySelector("input");
    search.value = "Nothing";
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
    await Promise.resolve();
    assert.equal(root.querySelector(".sfq-result"), null);
    commands.find((c) => c.id === "dashboard").callback();
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(root.querySelector(".sfq-metrics"));
    await plugin.openWorkspace("today");
    await new Promise((resolve) => setImmediate(resolve));
    root.querySelector(".sfq-session-btn").click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(root.querySelector(".sfq-progress").textContent, /1 \/ 2/);
    // Space reveals the answer, then key "3" rates Good and auto-advances to Q2.
    window.dispatchEvent(
      new window.KeyboardEvent("keydown", { code: "Space" }),
    );
    await Promise.resolve();
    assert.ok(root.querySelector(".sfq-solution"));
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "3" }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(root.querySelector(".sfq-progress").textContent, /2 \/ 2/);
    assert.ok(root.querySelector(".sfq-undo"));
    // Undo restores Q1 back to pre-rating state.
    root.querySelector(".sfq-undo").click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(root.querySelector(".sfq-progress").textContent, /1 \/ 2/);
    assert.match(f1.raw, /"复习状态":"待重做"/);
  } finally {
    await plugin.library.onClose();
    plugin.drafts.close();
  }
});

test("fresh subject-first vault recognizes numbered context and the relocated home", async () => {
  const { plugin, writes } = setup(null);
  let postProcessor;
  plugin.registerMarkdownPostProcessor = (fn) => (postProcessor = fn);
  plugin.app.vault.getAbstractFileByPath = (p) =>
    ["00-首页/知识库.md", "02-物理/课程笔记"].includes(p) ? {} : null;
  await plugin.onload();
  assert.equal(plugin.config.home, "00-首页/知识库");
  const section = document.createElement("div");
  section.innerHTML = "<p>Inline title note without H1</p>";
  postProcessor(section, {
    sourcePath: "00-首页/知识库.md",
    getSectionInfo: () => ({ lineStart: 0 }),
  });
  assert.equal(section.querySelectorAll(".sfq-bar").length, 1);
  plugin.launch(0, "02-物理/教材单元/电学.md");
  assert.equal(plugin.active.d.unit, "电学");
  assert.equal(plugin.active.d.subject, "物理");
  plugin.active.close();
  plugin.drafts.close();
  assert.deepEqual(writes, []);
});
