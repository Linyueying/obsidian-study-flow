<script lang="ts">
  import { directory } from "../layout";
  import { onDestroy, onMount, untrack } from "svelte";
  import type StudyFlow from "../main";
  import { importWords, parseWords } from "../vocabulary";
  import { msg } from "./controls";
  const maxFileBytes = 2 * 1024 * 1024;
  let { owner, finished }: { owner: StudyFlow; finished: () => void } =
    $props();
  const c = $derived(owner.config);
  const t = $derived(msg(c.zh));
  let subject = $state(
    untrack(
      () =>
        c.subjects.find((s) => /^(英语|英文|english)$/i.test(s)) ??
        c.subjects[0],
    ),
  );
  let useSubfolder = $state(true);
  let text = $state("");
  let parsedText = $state("");
  let parseTimer: ReturnType<typeof setTimeout> | undefined;
  let existing = $state.raw(untrack(() => owner.index.snapshot()));
  let input = $state<HTMLInputElement>();
  let running = $state(false);
  let readError = $state("");
  let result = $state.raw<Awaited<ReturnType<typeof importWords>>>();
  let progress = $state(0);
  let total = $state(0);
  let controller = new AbortController();
  const subFolder = $derived(
    useSubfolder ? (c.zh ? "生词本" : "Vocabulary") : "",
  );
  const targetDir = $derived(
    directory(c.folders.concepts, subject) + (subFolder ? "/" + subFolder : ""),
  );
  onMount(() =>
    owner.index.subscribe(() => (existing = owner.index.snapshot())),
  );
  onDestroy(() => {
    clearTimeout(parseTimer);
    controller.abort();
  });
  function scheduleParse(next: string) {
    clearTimeout(parseTimer);
    if (next.length < 20000) {
      parsedText = next;
    } else {
      parseTimer = setTimeout(() => (parsedText = next), 120);
    }
  }
  const preview = $derived(
    parseWords(
      parsedText,
      existing
        .filter((r) => r.subject === subject && r.word)
        .map((r) => r.word),
    ),
  );
  async function read() {
    if (!input) return;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    readError = "";
    if (f.size > maxFileBytes) {
      readError = t(
        "请选择 2 MB 以内的 CSV/TSV/TXT 文件",
        "Choose a CSV/TSV/TXT file up to 2 MB",
      );
      return;
    }
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        await f.arrayBuffer(),
      );
      parsedText = text;
    } catch {
      readError = t("请选择 UTF-8 文本文件", "Choose a UTF-8 text file");
    }
  }
  async function run() {
    clearTimeout(parseTimer);
    parsedText = text;
    const batch = parseWords(
      text,
      existing
        .filter((r) => r.subject === subject && r.word)
        .map((r) => r.word),
    );
    if (running || !batch.words.length || owner.writing) return;
    running = owner.writing = true;
    controller = new AbortController();
    progress = 0;
    total = batch.words.length;
    try {
      result = await importWords(
        owner.app,
        c,
        owner.index,
        subject,
        batch.words,
        (n) => (progress = n),
        controller.signal,
        subFolder,
      );
    } catch (error) {
      readError = String(error);
    } finally {
      running = owner.writing = false;
    }
  }
</script>

{#if result}
  <h3>
    {result.stopped
      ? t("已停止导入", "Import stopped")
      : t("导入完成", "Import complete")}
  </h3>
  <p role="status">
    {t("新增", "Created")}
    {result.created} · {t("跳过重复", "Duplicates")}
    {preview.duplicates + result.skipped} · {t("无效", "Invalid")}
    {preview.bad.length} · {t("失败", "Failed")}
    {result.failures.length}
  </p>
  {#each result.failures as failure}<p class="sfq-error">{failure}</p>{/each}
  <div class="sfq-pair">
    <button
      onclick={() => {
        result = undefined;
        existing = owner.index.snapshot();
      }}>{t("返回导入", "Back to import")}</button
    ><button class="sfq-primary" onclick={finished}
      >{t("查看生词", "View words")}</button
    >
  </div>
{:else}
  <div class="sfq-pair">
    <select
      aria-label={t("学科", "Subject")}
      disabled={running}
      bind:value={subject}
      >{#each c.subjects as s}<option>{s}</option>{/each}</select
    >
    <input
      hidden
      type="file"
      accept=".csv,.tsv,.txt"
      bind:this={input}
      onchange={read}
    />
    <button disabled={running} onclick={() => input?.click()}
      >{t("选择文件", "Choose file")}</button
    >
  </div>
  <label class="sfq-check">
    <input type="checkbox" disabled={running} bind:checked={useSubfolder} />
    {t(
      "存入独立生词子目录（避免混入课程笔记）",
      "Save in a separate Vocabulary subfolder",
    )}
  </label>
  <p class="sfq-muted">
    {t(
      "粘贴表格或选择 2 MB 以内的 UTF-8 CSV、TSV、TXT。每行一个词，释义和例句可选。仅导入可信内容。",
      "Paste a table or load a UTF-8 CSV, TSV or TXT file up to 2 MB. One word per row, optional meaning and example.",
    )}
  </p>
  <textarea
    class="sfq-words"
    rows="6"
    disabled={running}
    aria-label={t("生词列表", "Word list")}
    bind:value={text}
    oninput={() => {
      readError = "";
      scheduleParse(text);
    }}
    placeholder={t(
      "单词,释义,例句\nadapt,适应,We adapt to change.",
      "word,meaning,example\nadapt,adjust,We adapt to change.",
    )}
  ></textarea>
  {#if readError}<p class="sfq-error">{readError}</p>{/if}
  {#if preview.error}<p class="sfq-error">
      {t("引号格式有误，请检查文件。", "Check the quoting in your file.")}
    </p>{/if}
  <p>
    {t("可导入", "Ready")}
    {preview.words.length} · {t("重复", "Duplicates")}
    {preview.duplicates} · {t("无效", "Invalid")}
    {preview.bad.length}
  </p>
  {#if preview.bad.length}<p class="sfq-error">
      {t("请检查行", "Check rows")}
      {preview.bad.slice(0, 20).join(", ")}
    </p>{/if}
  {#each preview.words.slice(0, 4) as entry}
    <div class="sfq-line">
      <strong>{entry.word}</strong><span>{entry.meaning}</span>
    </div>
  {/each}
  <p class="sfq-muted">
    {targetDir} · {t(
      "每词一篇笔记，今天开始复习",
      "One note per word, due today",
    )}
  </p>
  {#if running}
    <div class="sfq-pair">
      <span role="status">{progress} / {total}</span><button
        onclick={() => controller.abort()}>{t("停止", "Stop")}</button
      >
    </div>
  {:else}
    <button
      class="sfq-primary sfq-wide"
      disabled={!preview.words.length || !!readError}
      onclick={run}>{t("确认导入", "Import")} {preview.words.length}</button
    >
  {/if}
{/if}
