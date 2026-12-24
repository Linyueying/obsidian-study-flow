const test = require("node:test");
const assert = require("node:assert/strict");
const { loadModules } = require("./load.cjs");
class TFolder {}
const {
  preset,
  blank,
  render,
  material,
  schedule,
  readHistory,
  questionParts,
  assess,
  recordReview,
  isDue,
  statistics,
  parseWords,
  importWords,
  dateKey,
} = loadModules({
  TFolder,
  stringifyYaml: JSON.stringify,
  parseYaml: JSON.parse,
  getFrontMatterInfo(raw) {
    return {
      exists: raw.startsWith("---\n"),
      frontmatter: raw.split("\n")[1],
      contentStart: raw.indexOf("\n---\n") + 5,
    };
  },
});
const c = preset(),
  now = new Date(2026, 2, 8, 12),
  file = { path: "test.md", basename: "Test", stat: { mtime: 1 } };
const fields = () => ({
  record: "study",
  kind: "mistake",
  subject: "Math",
  topic: ["[[Study/Topics/Math/Fractions]]"],
  status: "retry",
});
const row = (fm) => material(c, file, { frontmatter: fm });

test("daily FSRS scheduling persists real card state, history and dates across reviews", () => {
  const results = [1, 2, 3, 4].map((g) => schedule(undefined, g, now));
  assert(results[0].due < results[3].due);
  for (const result of results) {
    const card = JSON.parse(result.card);
    assert.equal(card.reps, 1);
    assert(card.stability > 0);
    assert.equal(result.due, dateKey(card.scheduled_days, now));
    const second = schedule(result.card, 1, new Date(2026, 3, 1, 12));
    assert.equal(JSON.parse(second.card).reps, 2);
    assert.equal(JSON.parse(second.card).lapses, 1);
  }
  assert.throws(() => schedule('{"due":"bad"}', 3, now));
  assert.throws(() => schedule(null, 3, now));
});
test("ungraded edits change category and mastery only; review updates the configured date", () => {
  const config = preset(),
    fm = fields();
  config.keys[6] = "next";
  assert(isDue(row(fm), dateKey(0, now)));
  assess(fm, config, row(fm), { cause: "calculation", mastery: 4 }, now);
  assert(!isDue(row(fm), dateKey(0, now)));
  assert.equal(fm.sf_cause, "calculation");
  assert.equal(fm.sf_history, undefined);
  const stale = row(fm);
  assess(fm, config, stale, { grade: 2, cause: "memory" }, now);
  assert.equal(fm.sf_mastery, 2);
  assert.equal(fm.sf_cause, "memory");
  assert.equal(fm.next, readHistory(fm.sf_history)[0].due);
  assert.equal(fm.review, undefined);
  assert.throws(() => assess(fm, config, stale, { grade: 3 }, now));
});
test("review writes are atomic, protect concurrent edits and only reschedule the generated task", async () => {
  const fm = fields();
  const original =
    "---\n" +
    JSON.stringify(fm) +
    "\n---\n\nQuestion\n- [ ] Other\n- [ ] #retry Try again\n";
  let raw = original + "changed";
  const app = { vault: { process: async (f, fn) => (raw = fn(raw)) } };
  const commit = () =>
    recordReview(app, c, file, row(fm), original, {
      grade: 3,
      cause: "method",
    });
  await assert.rejects(commit(), /changed/);
  assert.equal(raw, original + "changed");
  raw = original;
  const saved = await commit();
  assert(raw.includes("#retry Try again 📅 " + saved.review));
  assert(raw.includes("Question\n- [ ] Other\n"));
  assert.equal(readHistory(saved.sf_history).length, 1);
  await assert.rejects(commit());
});
test("practice separates the question, images, pitfalls and folded answer", () => {
  const d = blank(2, "Math");
  d.text = "Q\nSolution: Answer";
  d.thought = "Hint";
  d.cause = "concept";
  const note = render(c, d, "Test", ["photo.png"]);
  assert.equal(note.fm.sf_cause, "concept");
  const parts = questionParts(note.body, row(note.fm));
  assert.equal(parts.question, "Q\n\n![[photo.png]]");
  assert.match(parts.answer, /Hint/);
  assert.match(parts.answer, /Answer/);
  assert(!parts.answer.includes("#retry"));
});
test("dashboard counts local days, groups by subject and limits weak topics to levels below familiar", () => {
  const a = fields(),
    b = { ...fields(), subject: "Physics", sf_mastery: 4 };
  assess(a, c, row(a), { grade: 1, cause: "concept" }, now);
  const summary = statistics(
    [
      row(a),
      row(b),
      row({ ...fields(), kind: "example", review: "2026-03-08" }),
    ],
    now,
  );
  assert.equal(summary.subjects.length, 2);
  assert.deepEqual(summary.subjects[0], {
    name: "Math",
    total: 2,
    mistakes: 1,
    mastered: 0,
    due: 1,
  });
  assert.equal(summary.days.length, 7);
  assert.equal(summary.days[6].count, 1);
  assert.deepEqual(summary.weak, [["Math · Fractions", 1]]);
});
test("vocabulary handles BOM, quoted commas, TSV, plain text and duplicates", () => {
  const result = parseWords(
    '\uFEFF单词,释义,例句\r\nadapt,适应,"Stay, adapt."\nADAPT,x,y\n,missing\nx,y,z,extra\nCat,猫',
    ["cat"],
  );
  assert.deepEqual(result.words, [
    { word: "adapt", meaning: "适应", example: "Stay, adapt." },
  ]);
  assert.equal(result.duplicates, 2);
  assert.deepEqual(result.bad, [4, 5]);
  assert.equal(
    parseWords("word\tmeaning\nlook up\t查找").words[0].word,
    "look up",
  );
  assert.equal(
    parseWords("study 学习\nbook  书\ncat").words[0].meaning,
    "学习",
  );
  assert.equal(parseWords('one,"two').error, true);
});
test("bulk writes are subject-specific, cancellable, retry-safe and skip failed words", async () => {
  const files = new Map(),
    rows = [];
  const index = {
    snapshot: () => rows,
    apply: (f, fm) => rows.push(material(c, f, { frontmatter: fm })),
  };
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.values()].filter((f) => f.path),
      getAbstractFileByPath: (p) => files.get(p),
      createFolder: async (p) => files.set(p, new TFolder()),
      create: async (path, raw) => {
        if (path.includes("broken")) throw Error("locked");
        assert(!files.has(path));
        const note = {
          path,
          basename: path.split("/").pop().slice(0, -3),
          stat: { mtime: 1 },
          raw,
        };
        files.set(path, note);
        return note;
      },
    },
  };
  const items = parseWords("book,书\nbroken,破损\ncat,猫").words;
  const run = (subject, fn = () => {}, abort = new AbortController()) =>
    importWords(app, c, index, subject, items, fn, abort.signal);
  const res = await run("English");
  assert.equal(res.created, 2);
  assert.equal(res.failures.length, 1);
  assert.equal((await run("English")).skipped, 2);
  assert.equal(rows[0].review, dateKey());
  assert.equal(rows[0].word, "book");
  assert.deepEqual(questionParts("", rows[0]), {
    question: "book",
    answer: "书",
  });
  const stop = new AbortController();
  const other = await run("Math", () => stop.abort(), stop);
  assert(other.stopped);
  assert.equal(other.created, 1);
  assert.equal(rows.length, 3);
});
