<script lang="ts">
  import { onMount, onDestroy, untrack } from "svelte";
  import { Notice, setIcon } from "obsidian";
  import type { CaptureModal } from "./capture";
  import { blank, dateKey, splitAnswer, titleFor, type Draft } from "../model";
  import { imageTypes, maxBytes, maxImages } from "../drafts";
  import { choices } from "../store";
  import { causes, causeLabel } from "../review";
  import { msg } from "./controls";
  import CaptureChoices from "./CaptureChoices.svelte";

  let { modal }: { modal: CaptureModal } = $props();
  const c = $derived(modal.cfg);
  const t = $derived(msg(c.zh));
  let d = $state<Draft>(
    untrack(() => ({
      ...modal.d,
      answerImages: modal.d.answerImages ?? [],
      backlinks: modal.d.backlinks ?? modal.cfg.backlinks,
    })),
  );
  let busy = $state(false),
    armed = $state(false),
    answerOpen = $state(untrack(() => (modal.d.answerImages?.length ?? 0) > 0)),
    moreOpen = $state(false);
  let timer: ReturnType<typeof setTimeout>;
  let sc: HTMLDivElement,
    pictures: HTMLInputElement,
    answerPictures: HTMLInputElement,
    answerBox: HTMLDetailsElement,
    doc: HTMLInputElement;
  let topicVersion = $state(0);
  const topics = $derived.by(() => {
    void topicVersion;
    return choices(modal.app, c.folders.topics, d.subject);
  });
  function addTopic() {
    const subject = d.subject;
    modal.owner.newTopic(subject, (name) => {
      if (modal.owner.active === modal && d.subject === subject) {
        topicVersion++;
        d.topic = name;
        sync();
      }
    });
  }
  const units = $derived(choices(modal.app, c.folders.units, d.subject));
  const groups = $derived([
    ["topic", topics],
    ["unit", units],
  ] as const);
  const auto = $derived(!d.answer.trim() ? splitAnswer(d).answer : "");
  const placeholder = $derived(
    d.text.trim() || d.images.length
      ? titleFor({ ...d, title: "" }, c)
      : t("自动命名", "Automatic"),
  );
  const labels = $derived([d.topic, d.unit].filter(Boolean).join(" / "));
  function icon(node: HTMLElement, name: string) {
    setIcon(node, name);
  }
  function preview(node: HTMLImageElement, file: File) {
    const url = URL.createObjectURL(file);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }
  export function sync() {
    modal.sync({
      ...d,
      images: d.images.map(({ file, ext }) => ({ file, ext })),
      answerImages: d.answerImages.map(({ file, ext }) => ({ file, ext })),
    });
  }
  $effect(() => sync());
  onDestroy(() => clearTimeout(timer));
  function lock(value: boolean) {
    busy = modal.owner.writing = value;
  }
  function reset(keep: boolean) {
    const backlinks = keep ? d.backlinks : c.backlinks;
    d = {
      ...blank(d.mode, d.subject, keep ? d.topic : "", keep ? d.unit : ""),
      backlinks,
    };
    armed = answerOpen = moreOpen = false;
    sc.scrollTop = 0;
    sync();
  }
  function clear() {
    if (armed) {
      reset(false);
      return;
    }
    armed = true;
    clearTimeout(timer);
    timer = setTimeout(() => (armed = false), 3500);
  }
  async function submit(again: boolean) {
    if (busy) return;
    lock(true);
    try {
      sync();
      await modal.submit(again);
      if (again && modal.owner.active === modal) reset(true);
    } catch (error) {
      new Notice(String(error));
    } finally {
      lock(false);
    }
  }
  function add(
    files: FileList | null | undefined,
    target: "images" | "answerImages" = "images",
  ) {
    if (busy || !files) return;
    let skipped = false;
    for (const file of files) {
      const ext = imageTypes[file.type];
      if (
        typeof ext !== "string" ||
        !file.size ||
        file.size > maxBytes ||
        d.images.length + d.answerImages.length >= maxImages
      ) {
        skipped = true;
        continue;
      }
      d[target].push({ file, ext });
    }
    if (skipped)
      new Notice(
        t(
          "部分图片未添加。限 12 张，每张 25 MB，支持 JPG/PNG/GIF/WebP",
          "Some images skipped. Up to 12 JPG/PNG/GIF/WebP images, 25 MB each.",
        ),
      );
  }
  async function readFile() {
    const f = doc.files?.[0];
    doc.value = "";
    if (!f || busy) return;
    if (!/\.(md|txt)$/i.test(f.name) || f.size > 2097152) {
      new Notice(
        t("请选择 2 MB 以内的 MD/TXT", "Choose an MD/TXT file up to 2 MB"),
      );
      return;
    }
    lock(true);
    try {
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(
        await f.arrayBuffer(),
      );
      if (!d.title && !d.text) d.title = f.name.replace(/\.[^.]+$/, "");
      d.text = [d.text, raw].filter(Boolean).join("\n\n");
      sync();
    } catch {
      new Notice(t("请选择 UTF-8 文本", "Expected UTF-8 text"));
    } finally {
      lock(false);
    }
  }
  onMount(() => {
    const root = modal.contentEl;
    function inAnswer(target: EventTarget | null) {
      return !!(
        answerBox &&
        target instanceof Node &&
        answerBox.contains(target)
      );
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        void submit(false);
      }
    }
    function paste(e: ClipboardEvent) {
      if (e.clipboardData?.files.length) {
        e.preventDefault();
        add(
          e.clipboardData.files,
          inAnswer(e.target) ? "answerImages" : "images",
        );
      }
    }
    function over(e: DragEvent) {
      e.preventDefault();
    }
    function drop(e: DragEvent) {
      e.preventDefault();
      add(
        e.dataTransfer?.files,
        inAnswer(e.target) ? "answerImages" : "images",
      );
    }
    root.addEventListener("keydown", key);
    root.addEventListener("paste", paste);
    root.addEventListener("dragover", over);
    root.addEventListener("drop", drop);
    return () => {
      root.removeEventListener("keydown", key);
      root.removeEventListener("paste", paste);
      root.removeEventListener("dragover", over);
      root.removeEventListener("drop", drop);
    };
  });
</script>

<div class="sfq-scroll" bind:this={sc} inert={busy}>
  <CaptureChoices
    config={c}
    initialMode={d.mode}
    initialSubject={d.subject}
    change={(mode, subject) => {
      d.mode = mode;
      if (subject !== d.subject) {
        d.subject = subject;
        d.topic = d.unit = "";
      }
      sync();
    }}
  />
  {#if d.mode === 2}
    <label class="sfq-field"
      ><span class="sfq-label">{t("错误原因", "Error category")}</span>
      <select bind:value={d.cause}
        ><option value="">{causeLabel("", c.zh)}</option>
        {#each causes as cause}<option value={cause}
            >{causeLabel(cause, c.zh)}</option
          >{/each}
      </select>
    </label>
  {/if}
  <label class="sfq-field"
    ><span class="sfq-label">{t("标题 · 可留空", "Title · optional")}</span>
    <input {placeholder} bind:value={d.title} /></label
  >
  <label class="sfq-field"
    ><span class="sfq-label">{t("正文", "Content")}</span>
    <textarea
      rows="4"
      placeholder={t(
        "粘贴文字、公式或直接添加图片",
        "Paste notes, formulas or add a photo",
      )}
      bind:value={d.text}
    ></textarea>
  </label>
  <div class="sfq-tools">
    <button onclick={() => pictures.click()}
      ><span class="sfq-icon" {@attach (node) => icon(node, "image-plus")}
      ></span>{t("添加图片", "Images")}</button
    >
    <button onclick={() => doc.click()}
      ><span class="sfq-icon" {@attach (node) => icon(node, "file-text")}
      ></span>{t("导入文档", "MD / TXT")}</button
    >
  </div>
  <input
    class="sfq-file"
    type="file"
    multiple
    accept="image/jpeg,image/png,image/webp,image/gif"
    bind:this={pictures}
    onchange={() => {
      add(pictures.files, "images");
      pictures.value = "";
    }}
  />
  <input
    class="sfq-file"
    type="file"
    multiple
    accept="image/jpeg,image/png,image/webp,image/gif"
    bind:this={answerPictures}
    onchange={() => {
      add(answerPictures.files, "answerImages");
      answerPictures.value = "";
    }}
  />
  <input
    class="sfq-file"
    type="file"
    accept=".md,.txt,text/markdown,text/plain"
    bind:this={doc}
    onchange={readFile}
  />
  {#if d.images.length}
    <div class="sfq-thumbs">
      {#each d.images as image, i (image)}
        <div class="sfq-pic">
          <img
            {@attach (node) => preview(node, image.file)}
            alt={image.file.name}
          />
          <button
            aria-label={t("移除图片", "Remove image") + " " + (i + 1)}
            onclick={() => d.images.splice(i, 1)}>×</button
          >
        </div>
      {/each}
    </div>
  {/if}
  <details class="sfq-group" bind:this={answerBox} bind:open={answerOpen}>
    <summary
      >{d.mode === 1
        ? t("补充", "Details")
        : auto
          ? t("已识别解析 · 自动折叠", "Detected solution · folded")
          : t("答案与解析", "Solution")}{d.answerImages.length
        ? ` · ${d.answerImages.length}${t(" 图", " img")}`
        : ""}</summary
    >
    {#if auto}<div class="sfq-extracted">{auto}</div>{/if}
    <label class="sfq-field"
      ><span class="sfq-label"
        >{t(
          "单独填写会保留上方完整正文",
          "Manual entry keeps the full original text",
        )}</span
      ><textarea rows="3" bind:value={d.answer}></textarea></label
    >
    <div class="sfq-tools">
      <button onclick={() => answerPictures.click()}
        ><span class="sfq-icon" {@attach (node) => icon(node, "image-plus")}
        ></span>{d.mode === 1
          ? t("添加补充图片", "Detail images")
          : t("添加解析图片", "Solution images")}</button
      >
    </div>
    {#if d.answerImages.length}
      <div class="sfq-thumbs">
        {#each d.answerImages as image, i (image)}
          <div class="sfq-pic">
            <img
              {@attach (node) => preview(node, image.file)}
              alt={image.file.name}
            />
            <button
              aria-label={t("移除解析图片", "Remove solution image") +
                " " +
                (i + 1)}
              onclick={() => d.answerImages.splice(i, 1)}>×</button
            >
          </div>
        {/each}
      </div>
    {/if}
  </details>
  <details class="sfq-group" bind:open={moreOpen}>
    <summary
      >{labels || t("关联、来源与复习", "Links, source and review")}</summary
    >
    {#each groups as [key, items], i}
      <label class="sfq-field"
        ><span class="sfq-label"
          >{i ? t("单元", "Unit") : t("专题", "Topic")}</span
        >
        <select bind:value={d[key]} disabled={!items.length && !d[key]}>
          <option value="">—</option>
          {#if d[key] && !items.some((f) => f.basename === d[key])}<option
              value={d[key]}
              disabled>{d[key]} · {t("已失效", "Missing")}</option
            >{/if}
          {#each items as f}<option value={f.basename}>{f.basename}</option
            >{/each}
        </select>
      </label>
      {#if key === "topic" && c.legacy}
        <div class="sfq-tools">
          <button type="button" disabled={!d.subject} onclick={addTopic}
            >{t("新建专题", "New topic")}</button
          >
        </div>
      {/if}
    {/each}
    {#if labels}<label class="sfq-check"
        ><input type="checkbox" bind:checked={d.backlinks} />{t(
          "同时更新关联页",
          "Also update linked pages",
        )}</label
      >{/if}
    <label class="sfq-field"
      ><span class="sfq-label">{t("思路与易错点", "Notes and pitfalls")}</span
      ><textarea rows="2" bind:value={d.thought}></textarea></label
    >
    <label class="sfq-field"
      ><span class="sfq-label">{t("来源", "Source")}</span><input
        bind:value={d.source}
      /></label
    >
    <label class="sfq-field"
      ><span class="sfq-label">{t("下次复习", "Review date")}</span><input
        type="date"
        bind:value={d.date}
      /></label
    >
    <div class="sfq-tools">
      {#each [1, 3, 7, 0] as n}<button
          onclick={() => (d.date = n ? dateKey(n) : "")}
          >{n ? "+" + n + t(" 天", "d") : t("清除", "None")}</button
        >{/each}
    </div>
  </details>
</div>
<div class="sfq-foot">
  <div class="sfq-info" role="status">
    {d.subject
      ? [d.subject, c.values[d.mode + 1], d.date].filter(Boolean).join(" / ")
      : t("请选择学科", "Choose a subject")}
  </div>
  <div class="sfq-actions">
    <button class="sfq-reset" disabled={busy} onclick={clear}
      >{armed ? t("确认", "Sure?") : t("清空", "Clear")}</button
    >
    <button class="sfq-again" disabled={busy} onclick={() => submit(true)}
      >{t("保存并继续", "Save + next")}</button
    >
    <button class="sfq-save" disabled={busy} onclick={() => submit(false)}
      ><span class="sfq-icon" {@attach (node) => icon(node, "check")}></span>{t(
        "保存并打开",
        "Save & open",
      )}</button
    >
  </div>
</div>
