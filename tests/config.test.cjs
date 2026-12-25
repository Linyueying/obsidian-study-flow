const test = require("node:test");
const assert = require("node:assert/strict");
const { loadModules } = require("./load.cjs");
const { loadConfig, preset } = loadModules();

test("only a new installation selects a preset from the vault", () => {
  assert.deepEqual(loadConfig(null, true, false), preset(true));
  assert.deepEqual(loadConfig(undefined, false, true), preset(false, true));
  const original = preset(false, false);
  delete original.schemaVersion;
  assert.deepEqual(loadConfig(original, true, true), preset(false, false));
});

test("unversioned settings preserve custom values and fill missing folder defaults", () => {
  const raw = {
    zh: false,
    legacy: true,
    subjects: ["Art"],
    last: "Art",
    folders: { concepts: "My notes" },
    home: "My home",
    templates: ["Example {{content}}", "Note {{content}}", "Retry {{content}}"],
    keys: [...preset().keys.slice(0, 8), "references"],
    values: preset().values,
    backlinks: false,
  };
  const snapshot = structuredClone(raw);
  const config = loadConfig(raw, false, true);
  assert.deepEqual(raw, snapshot);
  assert.deepEqual(config, {
    ...preset(true),
    ...raw,
    schemaVersion: 1,
    folders: { ...preset(true).folders, concepts: "My notes" },
  });
  assert.deepEqual(
    loadConfig(JSON.parse(JSON.stringify(config)), false, false),
    config,
  );
});

test("damaged settings and unsupported versions are rejected before use", () => {
  for (const raw of [
    false,
    [],
    "text",
    { schemaVersion: 1 },
    { schemaVersion: null },
    { ...preset(), schemaVersion: 2 },
    { folders: null },
    { folders: [] },
    { folders: { examples: "../test" } },
    { home: 5 },
    { subjects: [1] },
    { keys: [null, ...preset().keys.slice(1)] },
    { values: "123456" },
    { templates: [false, 0, ""] },
    { backlinks: "false" },
    { last: 42 },
    { legacy: "true" },
    { zh: [] },
    { ...preset(), fsrs: null },
    {
      ...preset(),
      fsrs: { retention: 0.5, shortTerm: false, fuzz: false, maxInterval: 365 },
    },
    {
      ...preset(),
      fsrs: { retention: 0.9, shortTerm: false, fuzz: false, maxInterval: 0 },
    },
    {
      ...preset(),
      fsrs: { retention: 0.9, shortTerm: "yes", fuzz: false, maxInterval: 365 },
    },
  ]) {
    assert.throws(() => loadConfig(raw, false, false), { name: "Error" });
  }
  const customFsrs = {
    ...preset(),
    fsrs: { retention: 0.85, shortTerm: true, fuzz: true, maxInterval: 180 },
  };
  assert.deepEqual(loadConfig(customFsrs, false, false), customFsrs);
});
