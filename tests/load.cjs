const { buildSync } = require("esbuild");
const { readFileSync } = require("node:fs");
const { strictEqual } = require("node:assert");

function evaluate(text, obsidian) {
  const m = { exports: {} };
  new Function("module", "require", text)(m, (name) => {
    strictEqual(name, "obsidian");
    return obsidian;
  });
  return m.exports;
}

function loadModules(obsidian = {}) {
  const text = buildSync({
    stdin: {
      contents:
        "export * from './src/pack-layout'; export * from './src/study-pack'; export * from './src/config'; export * from './src/model'; export * from './src/store'; export * from './src/drafts'; export * from './src/library'; export * from './src/review'; export * from './src/vocabulary'; export * from './src/ai/protocol'; export * from './src/ai/service'; export * from './src/ai/notes'; export * from './src/ai/changes'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "cjs",
    external: ["obsidian"],
    write: false,
  }).outputFiles[0].text;
  return evaluate(text, obsidian);
}

function loadPlugin(obsidian) {
  return evaluate(readFileSync("main.js", "utf8"), obsidian).default;
}

module.exports = { loadModules, loadPlugin };
