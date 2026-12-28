const test = require("node:test");
const assert = require("node:assert/strict");
const { loadModules } = require("./load.cjs");

const source = "连续两个数之间的差是常数。";
const suggestion = {
  subject: "数学",
  module: "数列",
  topic: "等差数列",
  title: "根据公差判断",
  questions: [
    {
      question: "怎么判断是否为等差数列？",
      summary: "检查相邻两项的差是否相同。",
      pitfall: "注意顺序。",
    },
  ],
};
const key = "session-example-only",
  base = "https://example.invalid/v1";
const ok = () => ({
  status: 200,
  json: { choices: [{ message: { content: JSON.stringify(suggestion) } }] },
});

class TFolder {
  constructor(path) {
    this.path = path;
  }
}
class TFile {
  constructor(path, raw) {
    this.path = path;
    this.raw = raw;
    this.extension = "md";
    this.basename = path.split("/").pop().slice(0, -3);
    this.parent = { path: path.slice(0, path.lastIndexOf("/")) };
  }
}
function fixture() {
  const files = new Map(),
    writes = [],
    requests = [],
    prefs = new Map(),
    secrets = new Map();
  function put(path, raw) {
    const f = new TFile(path, raw);
    files.set(path, f);
    return f;
  }
  const vault = {
    getMarkdownFiles: () =>
      [...files.values()].filter((f) => f instanceof TFile),
    getAbstractFileByPath: (path) => files.get(path) ?? null,
    adapter: { exists: async (path) => files.has(path) },
    read: async (f) => f.raw,
    async createFolder(path) {
      assert.ok(!files.has(path));
      files.set(path, new TFolder(path));
      writes.push(path);
    },
    async create(path, value) {
      assert.ok(!files.has(path));
      writes.push(path);
      return put(path, value);
    },
    async process(f, fn) {
      f.raw = fn(f.raw);
      writes.push(f.path);
    },
  };
  const app = {
    vault,
    loadLocalStorage: (k) => prefs.get(k),
    saveLocalStorage: (k, v) => prefs.set(k, v),
    secretStorage: {
      getSecret: (k) => secrets.get(k),
      setSecret: (k, v) => secrets.set(k, v),
    },
  };
  const transport = { reply: ok };
  const api = loadModules({
    TFile,
    TFolder,
    parseYaml: JSON.parse,
    stringifyYaml: JSON.stringify,
    requestUrl: async (request) => {
      requests.push(request);
      return transport.reply();
    },
  });
  const service = api.createService(app);
  return {
    app,
    vault,
    files,
    put,
    writes,
    requests,
    prefs,
    secrets,
    api,
    service,
    transport,
  };
}

test("session-only by default, explicit secret storage binds the key to the approved URL", async () => {
  const { app, service, api, prefs, secrets, requests } = fixture();
  for (const url of [
    "http://example.invalid",
    "https://test:pass@example.invalid",
    base + "?token=hidden",
    base + "#a",
    base + "/../x",
    base + "/a%2fb",
  ])
    assert.throws(() => api.endpoint(url));
  assert.equal(api.endpoint(base + "/chat/completions/"), base);
  service.saveService(base, "model", key, false);
  assert.equal(api.createService(app).settings.hasKey, false);
  assert.equal(secrets.size, 0);
  assert.throws(() =>
    service.saveService("https://other.invalid", "model", "", false),
  );
  service.saveService(base, "model", "", true);
  assert.equal(api.createService(app).settings.hasKey, true);
  assert.ok(!JSON.stringify([...prefs]).includes(key));
  const settings = prefs.get("studyflow-ai-service-v1");
  settings.base = "https://other.invalid";
  assert.equal(api.createService(app).settings.hasKey, false);
  service.clearKey();
  assert.equal(api.createService(app).settings.hasKey, false);
  assert.ok(!JSON.stringify([...secrets]).includes(key));
  const legacy = api.createService({});
  assert.throws(() => legacy.saveService(base, "model", key, true));
  legacy.saveService(base, "model", key, false);
  legacy.dispose();
  assert.equal(legacy.settings.hasKey, false);
  assert.equal(requests.length, 0);
});

test("the request contains only reviewed text and optional names, never other note bodies", async () => {
  const { api, vault, put, service, requests, writes } = fixture();
  put("01-数学/专题知识/测试专题.md", "existing body");
  put("00-首页/知识模块/数学 · 测试模块.md", "another body");
  service.saveService(base, "model", key, false);
  const names = api.catalog(vault, api.subjectPreset());
  for (const value of [
    "",
    key,
    "API key: example-key",
    "![[image.png]]",
    "<iframe>",
    "x".repeat(12001),
  ])
    await assert.rejects(service.analyze(value, undefined, true));
  assert.equal(requests.length, 0);
  const result = await service.analyze(source, undefined, true);
  assert.equal(result.title, suggestion.title);
  assert.equal(requests[0].url, base + "/chat/completions");
  assert.equal(requests[0].headers.Authorization, "Bearer " + key);
  assert.deepEqual(
    JSON.parse(JSON.parse(requests[0].body).messages[1].content),
    { note: source },
  );
  assert.doesNotMatch(requests[0].body, /测试专题|测试模块/);
  await service.analyze(source, names, true);
  assert.match(requests[1].body, /测试专题/);
  assert.match(requests[1].body, /测试模块/);
  assert.doesNotMatch(
    requests[1].body,
    /existing body|another body|session-example-only/,
  );
  assert.equal(writes.length, 0);
});

test("redact provider errors, reject stale responses and prevent duplicate requests", async () => {
  const { service, transport, writes } = fixture();
  service.saveService(base, "model", key, false);
  for (const reply of [
    () => {
      throw Error(key);
    },
    () => ({ status: 401, json: { message: key } }),
    () => ({ status: 200, json: { choices: [{ message: { content: key } }] } }),
    () => ({ status: 429 }),
    () => ({ status: 200, json: {} }),
  ]) {
    transport.reply = reply;
    await assert.rejects(
      service.analyze(source),
      (e) => !e.message.includes(key),
    );
  }
  let release;
  transport.reply = () => new Promise((r) => (release = r));
  const pending = service.analyze(source);
  await assert.rejects(service.analyze(source), /已有请求/);
  service.clearKey();
  release(ok());
  await assert.rejects(pending, /变更/);
  assert.equal(writes.length, 0);
});

test("validate every field and refuse unsafe destinations or unrelated files before creating folders", async () => {
  const { api, vault, writes, put } = fixture();
  const c = api.subjectPreset();
  const q = suggestion.questions[0];
  for (const patch of [
    { subject: "未配置" },
    { topic: "../anything" },
    { module: ".." },
    { title: "x|y" },
    { title: "NUL" },
    { uncertain: true },
    { questions: [] },
    { questions: [q, q] },
    { questions: [{ ...q, summary: "[[Other]]" }] },
    { questions: [{ ...q, pitfall: "<% command %>" }] },
    { moduleSummary: "![a](https://example.invalid)" },
  ]) {
    await assert.rejects(
      api.prepare(vault, c, { ...suggestion, ...patch }, source),
    );
  }
  put(
    "01-数学/专题知识/等差数列.md",
    '---\n{"记录类型":"资料","学科":"数学"}\n---\n# Example',
  );
  await assert.rejects(api.prepare(vault, c, suggestion, source), /类型/);
  assert.equal(writes.length, 0);
});

test("subject-first templates, full paths, questions, local reuse and collision protection", async () => {
  const { api, vault, writes, put } = fixture();
  const c = api.subjectPreset();
  put("91-模板/新知识点.md", '---\n{"下次复习":null}\n---\n## 一句话结论\n');
  put("91-模板/新专题.md", '---\n{"自定义":"保留"}\n---\n# {{title}}\n');
  const plan = await api.prepare(vault, c, suggestion, source);
  assert.equal(writes.length, 0);
  assert.equal(plan.changes.length, 4);
  assert.equal(plan.note.path, "01-数学/课程笔记/知识点｜根据公差判断.md");
  assert.equal(plan.map.path, "00-首页/专题地图.md");
  assert.equal(plan.module.path, "00-首页/知识模块/数学 · 数列.md");
  await api.commit(vault, plan, () => {});
  const fm = JSON.parse(plan.note.file.raw.split("\n")[1]);
  assert.equal(fm.下次复习, null);
  assert.equal(fm.复习状态, "待学习");
  assert.deepEqual(fm.关联专题, ["[[01-数学/专题知识/等差数列]]"]);
  assert.ok(plan.note.file.raw.includes(source));
  assert.match(plan.topic.file.raw, /自定义.*保留/);
  assert.match(plan.topic.file.raw, /01-数学\/课程笔记\/知识点｜根据公差判断/);
  assert.match(plan.module.file.raw, /\[!question\]- 怎么判断/);
  assert.match(plan.map.file.raw, /数学 · 数列/);
  await assert.rejects(api.prepare(vault, c, suggestion, source), /同名/);
  const next = await api.prepare(
    vault,
    c,
    { ...suggestion, title: "第二篇", module: "数 列" },
    source,
  );
  assert.equal(next.changes.length, 3);
  assert.equal(next.module.path, plan.module.path);
  assert.equal(next.module.after.split("[!question]").length, 2);
  assert.ok(next.module.after.startsWith(plan.module.after));
  assert.match(api.insertions(next.module.before, next.module.after), /第二篇/);
  assert.equal(next.map.after, plan.map.after);
});

test("general custom folders and fields work without templates or topic writeback", async () => {
  const { api, vault, put } = fixture();
  const c = api.preset();
  c.folders.concepts = "Notes/{subject}/Ideas";
  c.keys[1] = "class";
  c.templates[1] = "### {{title}}\n\n{{content}}";
  const existing = put("Study/Topics/Math/Sequences.md", "# Sequences\n");
  const entry = {
    ...suggestion,
    subject: "Math",
    module: "Numbers",
    topic: "Sequences",
    title: "Differences",
  };
  const plan = await api.prepare(
    vault,
    c,
    entry,
    "The difference stays constant.",
  );
  assert.equal(plan.note.path, "Notes/Math/Ideas/Concept｜Differences.md");
  assert.match(plan.note.after, /### Concept｜Differences/);
  assert.match(plan.note.after, /"class":"Math"/);
  assert.equal(plan.map.path, "Study/Index/Topic map.md");
  assert.equal(plan.changes.length, 3);
  await api.commit(vault, plan, () => {});
  assert.equal(existing.raw, "# Sequences\n");
});

test("preflight blocks stale files, edits preserve YAML and fenced headings, retry skips completed creates", async () => {
  const { api, vault, put, writes } = fixture();
  const c = api.preset(true);
  const text =
    '---\r\n{"记录类型":"专题","学科":"数学","掌握状态":"保留"}\r\n---\r\n# 示例\r\n~~~md\r\n## 相关资料\r\n~~~\r\n';
  const topic = put("02-专题知识/数学/等差数列.md", text);
  const old = await api.prepare(vault, c, suggestion, source);
  topic.raw += "\r\n本机编辑\r\n";
  await assert.rejects(
    api.commit(vault, old, () => {}),
    /变动/,
  );
  assert.equal(writes.length, 0);
  const plan = await api.prepare(vault, c, suggestion, source);
  assert.ok(plan.topic.after.startsWith(topic.raw));
  assert.ok(
    plan.topic.after.endsWith(
      "- [[03-课程笔记/数学/知识点｜根据公差判断]]\r\n",
    ),
  );
  const process = vault.process;
  vault.process = async () => {
    throw Error("disk full");
  };
  await assert.rejects(
    api.commit(vault, plan, () => {}),
    /disk full/,
  );
  assert.ok(plan.note.done && !plan.topic.done);
  vault.process = process;
  plan.note.file.raw += "edited elsewhere";
  await assert.rejects(
    api.commit(vault, plan, () => {}),
    /变动/,
  );
  plan.note.file.raw = plan.note.after;
  await api.commit(vault, plan, () => {});
  assert.equal(writes.filter((p) => p === plan.note.path).length, 1);
  assert.equal(topic.raw, plan.topic.after);
});
test("storage failures do not orphan new keys and failed removal can be retried", async () => {
  const { service, app, secrets, requests } = fixture();
  const write = app.saveLocalStorage;
  app.saveLocalStorage = () => {
    throw Error("write failed");
  };
  assert.throws(() => service.saveService(base, "model", key, true));
  assert.equal(secrets.size, 0);
  app.saveLocalStorage = write;
  service.saveService(base, "model", key, true);
  const setSecret = app.secretStorage.setSecret;
  app.secretStorage.setSecret = () => {
    throw Error("unavailable");
  };
  assert.throws(() => service.clearKey());
  assert.equal(service.settings.hasKey, false);
  await assert.rejects(service.analyze(source), /密钥/);
  assert.equal(requests.length, 0);
  app.secretStorage.setSecret = setSecret;
  service.clearKey();
  assert.ok(!JSON.stringify([...secrets]).includes(key));
});
