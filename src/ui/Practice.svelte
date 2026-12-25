<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    Component,
    MarkdownRenderer,
    TFile,
    getFrontMatterInfo,
  } from "obsidian";
  import type StudyFlow from "../main";
  import type { Material } from "../library";
  import {
    grades,
    ratings,
    levels,
    causes,
    causeLabel,
    recordReview,
    questionParts,
    type ReviewSnapshot,
  } from "../review";
  import { msg } from "./controls";

  export interface PracticeResult {
    message: string;
    grade?: 1 | 2 | 3 | 4;
    file?: TFile;
    snapshot?: ReviewSnapshot;
  }

  let {
    owner,
    row,
    back,
    done,
    openNote,
    position,
    onSkip,
    notice = "",
    canUndo = false,
    onUndo,
  }: {
    owner: StudyFlow;
    row: Material;
    back: () => void;
    done: (result: PracticeResult) => void;
    openNote: (path: string) => void;
    position?: { current: number; total: number; done: number };
    onSkip?: () => void;
    notice?: string;
    canUndo?: boolean;
    onUndo?: () => void;
  } = $props();
  const c = $derived(owner.config),
    t = $derived(msg(c.zh));
  let file: TFile;
  let raw = "";
  let parts = $state<{ question: string; answer: string }>();
  let cause = $state(untrack(() => row.cause));
  let mastery = $state(untrack(() => row.mastery));
  let revealed = $state(false),
    busy = $state(false),
    error = $state("");
  let attempt = $state("");
  onMount(() => {
    const target = owner.app.vault.getAbstractFileByPath(row.path);
    if (!(target instanceof TFile)) {
      error = t("文件已移动", "File moved");
      return;
    }
    file = target;
    void owner.app.vault
      .read(file)
      .then((source) => {
        raw = source;
        parts = questionParts(
          raw.slice(getFrontMatterInfo(raw).contentStart),
          row,
        );
      })
      .catch((e) => (error = String(e)));

    function onKeydown(e: KeyboardEvent) {
      if (busy || !parts || e.isComposing || e.altKey) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const editing =
        tag === "TEXTAREA" ||
        tag === "INPUT" ||
        tag === "SELECT" ||
        !!el?.isContentEditable;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        if (!revealed) {
          e.preventDefault();
          revealed = true;
        }
        return;
      }
      if (editing || e.ctrlKey || e.metaKey) return;
      if (!revealed && (e.code === "Space" || e.key === "Enter")) {
        if (tag === "BUTTON" || tag === "A") return;
        e.preventDefault();
        revealed = true;
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        void commit(Number(e.key) as 1 | 2 | 3 | 4);
      }
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  });
  function markdown(node: HTMLElement, text: string) {
    const component = new Component();
    component.load();
    void MarkdownRenderer.render(
      owner.app,
      text,
      node,
      row.path,
      component,
    ).catch(() => (node.textContent = text));
    return () => component.unload();
  }
  async function commit(grade?: 1 | 2 | 3 | 4) {
    if (!parts || busy || owner.writing) return;
    busy = owner.writing = true;
    error = "";
    try {
      let snapshot: ReviewSnapshot | undefined;
      const fm = await recordReview(
        owner.app,
        c,
        file,
        row,
        raw,
        {
          cause,
          mastery,
          grade,
        },
        (snap) => (snapshot = snap),
      );
      owner.index.apply(file, fm);
      done({
        message: grade
          ? t("已记录 · 下次复习 ", "Recorded · Next review ") + fm[c.keys[6]]
          : t("已更新掌握程度和分类", "Updated mastery and category"),
        grade,
        file,
        snapshot,
      });
    } catch (e) {
      error = String(e);
    } finally {
      busy = owner.writing = false;
    }
  }
</script>

<div class="sfq-summary">
  <div class="sfq-inline-actions">
    <button disabled={busy} onclick={back}>‹ {t("返回", "Back")}</button>
    {#if onSkip && position && position.total > 1}
      <button disabled={busy} onclick={onSkip}>{t("跳过", "Skip")}</button>
    {/if}
  </div>
  {#if position && position.total > 1}
    <span class="sfq-progress" role="status">
      {position.current} / {position.total} · {t("已完成", "Done")}
      {position.done}
    </span>
  {/if}
  <button disabled={busy} onclick={() => openNote(row.path)}
    >{t("打开原笔记", "Open note")} ↗</button
  >
</div>
{#if notice || canUndo}
  <div class="sfq-success sfq-banner" role="status">
    <span>{notice}</span>
    {#if canUndo && onUndo}
      <button class="sfq-undo" disabled={busy} onclick={onUndo}
        >{t("撤销上次评分", "Undo last")}</button
      >
    {/if}
  </div>
{/if}
<p class="sfq-muted">{row.subject} · {row.word || row.title}</p>
{#if error}<p class="sfq-error" role="alert">{error}</p>{/if}
{#if parts}
  <div class="sfq-question">
    {#if row.word}<h2>{row.word}</h2>{:else}<div
        {@attach (node) => markdown(node, parts?.question ?? "")}
      ></div>{/if}
  </div>
  <textarea
    rows="3"
    placeholder={t(
      "先独立作答（仅本次练习可见，Ctrl/Cmd+Enter 查看答案）",
      "Try first (temporary, Ctrl/Cmd+Enter to reveal)",
    )}
    aria-label={t("我的作答", "My attempt")}
    bind:value={attempt}
  ></textarea>
  {#if !revealed}
    <button class="sfq-primary sfq-wide" onclick={() => (revealed = true)}
      >{parts.answer
        ? t("查看答案并评分", "Reveal and rate")
        : t("完成自测并评分", "Rate my recall")}
      <kbd class="sfq-kbd">Space</kbd></button
    >
  {:else}
    {#if parts.answer}
      <div class="sfq-solution">
        {#if row.word}<strong>{row.meaning}</strong>
          <p>{row.example}</p>{:else}<div
            {@attach (node) => markdown(node, parts?.answer ?? "")}
          ></div>{/if}
      </div>
    {/if}
    <p class="sfq-muted">
      {t(
        "按本次回忆情况评分（快捷键 1–4），FSRS 会更新掌握程度并安排下次复习。",
        "Rate recall (keys 1–4) to update mastery and schedule the next review with FSRS.",
      )}
    </p>
    <div class="sfq-grades">
      {#each grades as grade}<button
          disabled={busy}
          onclick={() => commit(grade)}
          >{ratings(c.zh)[grade - 1]} <kbd class="sfq-kbd">{grade}</kbd></button
        >{/each}
    </div>
  {/if}
  <div class="sfq-pair">
    {#if row.mode === 2}
      <label
        >{t("错误原因", "Error category")}
        <select bind:value={cause}
          ><option value="">{causeLabel("", c.zh)}</option>
          {#each causes as key}<option value={key}
              >{causeLabel(key, c.zh)}</option
            >{/each}
        </select>
      </label>
    {/if}
    <label
      >{t("掌握程度", "Mastery")}
      <select bind:value={mastery}
        >{#each levels(c.zh) as title, i}<option value={i}>{title}</option
          >{/each}</select
      >
    </label>
  </div>
  <button class="sfq-wide" disabled={busy} onclick={() => commit()}
    >{t("仅保存分类和掌握程度", "Save details without scheduling")}</button
  >
  <h3>{t("复习记录", "History")} · {row.history.length}</h3>
  {#each [...row.history].reverse() as event}
    <div class="sfq-line">
      <span>{event.day}</span><strong>{ratings(c.zh)[event.grade - 1]}</strong
      ><span>→ {event.due}</span>
    </div>
  {/each}
{/if}
