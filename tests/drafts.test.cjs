const test = require("node:test");
const assert = require("node:assert/strict");
require("fake-indexeddb/auto");
const { loadModules } = require("./load.cjs");
const { blank, DraftStore } = loadModules();

function vault() {
  const prefs = new Map();
  return {
    loadLocalStorage: (key) => prefs.get(key),
    saveLocalStorage: (key, value) => prefs.set(key, value),
  };
}
function draft() {
  const d = blank(2, "数学", "概率", "习题");
  Object.assign(d, {
    title: "概率题",
    answer: "1/2",
    text: "Q",
    source: "A",
    thought: "B",
    date: "2028-04-02",
    backlinks: false,
  });
  d.images = ["one", "two"].map((s) => ({
    file: new File([s], s + ".png", { type: "image/png" }),
    ext: "png",
  }));
  d.answerImages = [
    { file: new File(["sol"], "sol.png", { type: "image/png" }), ext: "png" },
  ];
  return d;
}

test("pending draft flushes on close with ordered binary images, options and fields isolated by vault", async () => {
  const app = vault(),
    store = new DraftStore(assert.fail),
    d = draft();
  assert.equal(await store.open(app), undefined);
  await store.write(d);
  d.text = "Updated";
  store.schedule(d);
  store.close();
  const next = new DraftStore(assert.fail);
  const recovered = await next.open(app);
  assert.deepEqual(
    { ...recovered, images: [], answerImages: [] },
    { ...d, images: [], answerImages: [] },
  );
  assert.deepEqual(
    await Promise.all(recovered.images.map((i) => i.file.text())),
    ["one", "two"],
  );
  assert.equal(recovered.images[1].file.name, "two.png");
  assert.deepEqual(
    await Promise.all(recovered.answerImages.map((i) => i.file.text())),
    ["sol"],
  );
  assert.equal(recovered.answerImages[0].file.name, "sol.png");
  const other = new DraftStore(assert.fail);
  assert.equal(await other.open(vault()), undefined);
  next.close();
  other.close();
});

test("checkpoint survives interrupted editing, and clear wins over queued writes", async () => {
  const app = vault(),
    store = new DraftStore(assert.fail),
    d = draft();
  await store.open(app);
  store.schedule(d);
  await new Promise((resolve) => setTimeout(resolve, 450));
  const second = new DraftStore(assert.fail);
  assert.equal((await second.open(app)).text, d.text);
  second.close();
  const pending = store.write(d);
  store.schedule(d);
  await store.write();
  await pending;
  store.close();
  const last = new DraftStore(assert.fail);
  assert.equal(await last.open(app), undefined);
  last.close();
});

test("a failed attachment write retains the last complete checkpoint", async () => {
  const app = vault(),
    warnings = [],
    store = new DraftStore((w) => warnings.push(w)),
    d = draft();
  await store.open(app);
  await store.write(d);
  d.text = "unfinished";
  d.images[0].file = {
    slice() {
      throw Error("image unreadable");
    },
  };
  await store.write(d);
  assert.deepEqual(warnings, ["write"]);
  store.close();
  const next = new DraftStore(assert.fail);
  const restored = await next.open(app);
  assert.equal(restored.text, "Q");
  assert.equal(restored.images.length, 2);
  next.close();
});

test("invalid images are skipped with warning while preserving the rest of the draft", async () => {
  const app = vault(),
    warnings = [],
    store = new DraftStore(assert.fail),
    d = draft();
  await store.open(app);
  d.images[0].file = new File(["x"], "bad", { type: "text/html" });
  await store.write(d);
  store.close();
  const next = new DraftStore((w) => warnings.push(w));
  const recovered = await next.open(app);
  assert.equal(recovered.images.length, 1);
  assert.equal(recovered.text, d.text);
  assert.deepEqual(warnings, ["damaged"]);
  next.close();
});

test("unavailable storage reports degraded mode without blocking capture", async () => {
  const warnings = [],
    store = new DraftStore((w) => warnings.push(w));
  assert.equal(
    await store.open({
      loadLocalStorage() {
        throw Error("disabled");
      },
    }),
    undefined,
  );
  await store.write(draft());
  store.close();
  assert.deepEqual(warnings, ["unavailable"]);
});
