<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { modes, words, dateKey, type Mode } from "../model";
  import { type Material, searchMaterials } from "../library";
  import { ratings, levels, causes, causeLabel, isDue } from "../review";
  import type StudyFlow from "../main";
  import { msg } from "./controls";
  import Dashboard from "./Dashboard.svelte";
  import Vocabulary from "./Vocabulary.svelte";
  import Practice from "./Practice.svelte";
  import type { Page } from "./library-modal";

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
  function go(next: Page, filter = "") {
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
    limit = 60;
    notice = "";
    pane.scrollTop = 0;
  }
  function practice(row: Material) {
    notice = "";
    selected = row;
    pane.scrollTop = 0;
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

<div class="sfq-nav" lang={zh ? "zh" : "en"}>
  {#each tabs as tab}<button
      aria-pressed={tab[0] === page}
      onclick={() => go(tab[0])}>{tab[1]}</button
    >{/each}
</div>
<div class="sfq-pane" bind:this={pane}>
  {#if selected}
    <Practice
      {owner}
      row={selected}
      {openNote}
      back={() => (selected = undefined)}
      done={(message) => {
        selected = undefined;
        notice = message;
        pane.scrollTop = 0;
      }}
    />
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
    {#if notice}<p class="sfq-success" role="status">{notice}</p>{/if}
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
        <select bind:value={cause} aria-label={t("错误原因", "Error category")}>
          <option value={undefined}>{t("所有原因", "All causes")}</option>
          {#each ["", ...causes] as key}<option value={key}
              >{causeLabel(key, zh)}</option
            >{/each}
        </select>
        <select
          class="sfq-span"
          bind:value={mastery}
          aria-label={t("掌握程度", "Mastery")}
          ><option value={undefined}>{t("所有掌握程度", "Any mastery")}</option>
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
        <span role="status">{filtered.length} / {rows.length}</span>
      </div>
      {#each filtered.slice(0, limit) as row (row.path)}
        <div class="sfq-entry">
          <button
            class="sfq-result"
            title={row.path}
            onclick={() =>
              page === "materials" ? openNote(row.path) : practice(row)}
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
          <button class="sfq-start" onclick={() => practice(row)}
            >{row.mode === 2 ? t("重做", "Retry") : t("复习", "Review")}</button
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
