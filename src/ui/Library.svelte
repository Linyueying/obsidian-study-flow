<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { Notice, type TFile } from "obsidian";
  import { modes, words, dateKey, type Mode } from "../model";
  import { type Material, searchMaterials } from "../library";
  import {
    ratings,
    levels,
    causes,
    causeLabel,
    isDue,
    undoReview,
    type ReviewSnapshot,
  } from "../review";
  import type StudyFlow from "../main";
  import { msg } from "./controls";
  import Dashboard from "./Dashboard.svelte";
  import Vocabulary from "./Vocabulary.svelte";
  import Practice, { type PracticeResult } from "./Practice.svelte";
  import type { Page } from "./library-view";

  let {
    owner,
    initial,
    openNote,
    title: setTitle,
  }: {
    owner: StudyFlow;
    initial: Page;
    title: (page: Page) => void;
    openNote: (path: string) => void;
  } = $props();
  const index = $derived(owner.index),
    zh = $derived(owner.config.zh),
    t = $derived(msg(zh));
  const tabs = $derived([
    ["materials", t("资料", "Library")],
    ["mistakes", t("错题", "Errors")],
    ["today", t("今日", "Today")],
    ["history", t("记录", "History")],
    ["dashboard", t("统计", "Stats")],
    ["vocabulary", t("导入", "Import")],
  ] as const);
  let page = $state<Page>(untrack(() => initial));
  let rows = $state.raw(untrack(() => index.snapshot()));
  let today = $state(dateKey());
  let subject = $state(""),
    mode = $state<Mode | "words" | undefined>(),
    due = $state(false),
    query = $state("");
  let mastery = $state<number | undefined>(),
    cause = $state<string | undefined>();
  let selected = $state.raw<Material>();
  let queue = $state.raw<Material[]>([]);
  let sessionDone = $state(0),
    sessionTotal = $state(0),
    step = $state(0);
  let retried = new Set<string>();
  let lastUndo = $state.raw<{
    file: TFile;
    row: Material;
    snapshot: ReviewSnapshot;
  }>();
  let limit = $state(60),
    notice = $state("");
  let pane: HTMLDivElement;
  const subjects = $derived([...new Set(rows.map((r) => r.subject))].sort());
  const filtered = $derived.by(() => {
    const results = searchMaterials(
      rows,
      {
        subject,
        mode: page === "mistakes" ? 2 : mode === "words" ? undefined : mode,
        due,
        query,
      },
      today,
    ).filter(
      (row) =>
        (mode !== "words" || row.word) &&
        (page !== "today" || isDue(row, today)) &&
        (mastery === undefined || row.mastery === mastery) &&
        (cause === undefined || row.cause === cause),
    );
    return page === "today"
      ? results.sort((a, b) =>
          (a.review || today).localeCompare(b.review || today),
        )
      : results;
  });
  const history = $derived(
    filtered
      .flatMap((row) => row.history.map((event) => ({ row, event })))
      .sort((a, b) => b.event.at.localeCompare(a.event.at)),
  );
  export function go(next: Page, filter = "") {
    if (owner.writing) return;
    page = next;
    setTitle(next);
    subject = filter;
    mode = undefined;
    due = false;
    query = "";
    cause = undefined;
    mastery = undefined;
    selected = undefined;
    queue = [];
    sessionDone = 0;
    sessionTotal = 0;
    retried = new Set();
    lastUndo = undefined;
    limit = 60;
    notice = "";
    if (pane) pane.scrollTop = 0;
  }
  function fresh(item: Material) {
    return owner.index.snapshot().find((r) => r.path === item.path) ?? item;
  }
  function startSession(items: Material[]) {
    if (!items.length) return;
    notice = "";
    lastUndo = undefined;
    selected = fresh(items[0]);
    queue = items.slice(1);
    sessionDone = 0;
    sessionTotal = items.length;
    retried = new Set();
    step++;
    if (pane) pane.scrollTop = 0;
  }
  function practice(row: Material, fromList = false) {
    if (fromList) {
      const idx = filtered.findIndex((r) => r.path === row.path);
      if (idx >= 0) {
        startSession(filtered.slice(idx));
        return;
      }
    }
    startSession([row]);
  }
  function advance(result: PracticeResult) {
    const current = selected;
    if (current && result.file && result.snapshot) {
      lastUndo = { file: result.file, row: current, snapshot: result.snapshot };
    }
    sessionDone++;
    let nextQueue = queue;
    let extra = "";
    if (
      current &&
      result.grade === 1 &&
      nextQueue.length > 0 &&
      !retried.has(current.path)
    ) {
      retried.add(current.path);
      nextQueue = [...nextQueue, fresh(current)];
      sessionTotal++;
      extra = t("（已加入本轮末尾再练一次）", " (re-queued at end)");
    }
    if (nextQueue.length > 0) {
      selected = fresh(nextQueue[0]);
      queue = nextQueue.slice(1);
      step++;
      notice = result.message + extra;
    } else {
      selected = undefined;
      queue = [];
      notice =
        sessionTotal > 1
          ? t(
              `本轮已完成 ${sessionDone} 题 · `,
              `Session done (${sessionDone}) · `,
            ) + result.message
          : result.message;
    }
    if (pane) pane.scrollTop = 0;
  }
  function skipCurrent() {
    if (!queue.length) {
      selected = undefined;
      return;
    }
    selected = fresh(queue[0]);
    queue = queue.slice(1);
    step++;
    notice = "";
    if (pane) pane.scrollTop = 0;
  }
  async function performUndo() {
    if (!lastUndo || owner.writing) return;
    const undo = lastUndo;
    owner.writing = true;
    try {
      const restored = await undoReview(
        owner.app,
        owner.config,
        undo.file,
        undo.snapshot,
      );
      owner.index.apply(undo.file, restored);
      const restoredRow = fresh(undo.row);
      if (selected) queue = [selected, ...queue];
      selected = restoredRow;
      sessionDone = Math.max(0, sessionDone - 1);
      lastUndo = undefined;
      step++;
      notice = t("已撤销上次评分", "Undid last rating");
      if (pane) pane.scrollTop = 0;
    } catch (error) {
      new Notice(String(error));
    } finally {
      owner.writing = false;
    }
  }
  onMount(() => {
    const unsubscribe = index.subscribe(() => {
      rows = index.snapshot();
      if (!subjects.includes(subject)) subject = "";
    });
    const timer = setInterval(() => (today = dateKey()), 60000);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  });
</script>

<div class="sfq-shell">
  <div class="sfq-nav" lang={zh ? "zh" : "en"}>
    {#each tabs as tab}<button
        aria-pressed={tab[0] === page}
        onclick={() => go(tab[0])}>{tab[1]}</button
      >{/each}
  </div>
  <div class="sfq-pane" bind:this={pane}>
    {#if selected}
      {#key selected.path + ":" + step}
        <Practice
          {owner}
          row={selected}
          {openNote}
          {notice}
          position={{
            current: Math.min(sessionDone + 1, Math.max(1, sessionTotal)),
            total: sessionTotal,
            done: sessionDone,
          }}
          onSkip={skipCurrent}
          canUndo={!!lastUndo}
          onUndo={() => void performUndo()}
          back={() => {
            selected = undefined;
            queue = [];
          }}
          done={advance}
        />
      {/key}
    {:else if page === "dashboard"}
      <Dashboard {rows} {today} {zh} go={(s) => go("today", s)} />
    {:else if page === "vocabulary"}
      <Vocabulary
        {owner}
        finished={() => {
          go("materials");
          mode = "words";
        }}
      />
    {:else}
      {#if notice || lastUndo}
        <div class="sfq-success sfq-banner" role="status">
          <span>{notice}</span>
          {#if lastUndo}
            <button class="sfq-undo" onclick={() => void performUndo()}
              >{t("撤销上次评分", "Undo last")}</button
            >
          {/if}
        </div>
      {/if}
      <div class="sfq-filters">
        <input
          type="search"
          placeholder={t(
            "搜索标题、专题、来源或生词",
            "Search titles, topics, sources or words",
          )}
          aria-label={t("搜索资料", "Search materials")}
          bind:value={query}
        />
        <select bind:value={subject} aria-label={t("学科", "Subject")}>
          <option value="">{t("全部学科", "All subjects")}</option>
          {#each subjects as name}<option value={name}>{name}</option>{/each}
        </select>
        {#if page === "mistakes"}
          <select
            bind:value={cause}
            aria-label={t("错误原因", "Error category")}
          >
            <option value={undefined}>{t("所有原因", "All causes")}</option>
            {#each ["", ...causes] as key}<option value={key}
                >{causeLabel(key, zh)}</option
              >{/each}
          </select>
          <select
            class="sfq-span"
            bind:value={mastery}
            aria-label={t("掌握程度", "Mastery")}
            ><option value={undefined}
              >{t("所有掌握程度", "Any mastery")}</option
            >
            {#each levels(zh) as title, i}<option value={i}>{title}</option
              >{/each}
          </select>
        {:else}
          <select bind:value={mode} aria-label={t("类别", "Type")}>
            <option value={undefined}>{t("全部类别", "All types")}</option>
            {#each modes as i}<option value={i}>{words(zh)[i]}</option>{/each}
            <option value="words">{t("生词", "Vocabulary")}</option>
          </select>
        {/if}
      </div>
      {#if page === "history"}
        <h3>{t("复习记录", "Review history")} · {history.length}</h3>
        {#each history.slice(0, limit) as { row, event }}
          <button class="sfq-result" onclick={() => practice(row)}
            ><strong>{row.word || row.title}</strong><span
              >{event.day} · {ratings(zh)[event.grade - 1]}</span
            ><time>→ {event.due}</time></button
          >
        {:else}<p>{t("暂无复习记录", "No reviews yet")}</p>{/each}
      {:else}
        <div class="sfq-summary">
          {#if page === "today"}<strong
              >{t("今日任务", "Due today")} · {today}</strong
            >
          {:else}<label
              ><input type="checkbox" bind:checked={due} />
              {t("仅看今天及逾期", "Due today or overdue")}</label
            >{/if}
          <div class="sfq-inline-actions">
            {#if filtered.length > 0}
              <button
                class="sfq-primary sfq-session-btn"
                onclick={() => startSession(filtered)}
                >{t("开始连续复习", "Start session")} ({filtered.length})</button
              >
            {/if}
            <span role="status">{filtered.length} / {rows.length}</span>
          </div>
        </div>
        {#each filtered.slice(0, limit) as row (row.path)}
          <div class="sfq-entry">
            <button
              class="sfq-result"
              title={row.path}
              onclick={() =>
                page === "materials" ? openNote(row.path) : practice(row, true)}
            >
              <strong>{row.word || row.title}</strong>
              <span
                >{[
                  row.subject,
                  row.word ? t("生词", "Word") : words(zh)[row.mode],
                  row.mode === 2 ? causeLabel(row.cause, zh) : "",
                  row.mastery || row.mode === 2
                    ? levels(zh)[row.mastery]
                    : row.status,
                ]
                  .filter(Boolean)
                  .join(" · ")}</span
              >
              {#if row.review}<time
                  class={row.review <= today ? "sfq-due" : ""}
                  datetime={row.review}>{row.review}</time
                >{/if}
            </button>
            <button class="sfq-start" onclick={() => practice(row, true)}
              >{row.mode === 2
                ? t("重做", "Retry")
                : t("复习", "Review")}</button
            >
          </div>
        {:else}
          <p>
            {page === "today"
              ? t(
                  "当前筛选下没有待复习任务。",
                  "No reviews due with these filters.",
                )
              : rows.length
                ? t("没有匹配的资料。", "No matching notes.")
                : t(
                    "使用快速录入或导入生词开始学习。",
                    "Use Quick capture or import words to begin.",
                  )}
          </p>
        {/each}
      {/if}
      {#if (page === "history" ? history.length : filtered.length) > limit}
        <button class="sfq-more" onclick={() => (limit += 60)}
          >{t("加载更多", "Show more")}</button
        >
      {/if}
    {/if}
  </div>
</div>
