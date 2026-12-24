<script lang="ts">
  import { statistics } from "../review";
  import type { Material } from "../library";
  import { msg } from "./controls";
  let {
    rows,
    zh,
    today,
    go,
  }: {
    rows: Material[];
    zh: boolean;
    today: string;
    go: (subject: string) => void;
  } = $props();
  const t = $derived(msg(zh));
  const stats = $derived(statistics(rows, new Date(today + "T12:00:00")));
  const maximum = $derived(Math.max(1, ...stats.days.map((d) => d.count)));
  const due = $derived(stats.subjects.reduce((sum, s) => sum + s.due, 0));
</script>

<div class="sfq-metrics">
  <button onclick={() => go("")}
    ><strong>{due}</strong>{t("今日待复习", "Due now")} →</button
  >
  <div>
    <strong>{stats.days[6].count}</strong>{t("今日复习次数", "Reviews today")}
  </div>
  <div><strong>{rows.length}</strong>{t("全部资料", "Materials")}</div>
</div>
<h3>{t("近 7 天复习次数", "Reviews in the last 7 days")}</h3>
<div class="sfq-chart">
  {#each stats.days as d}
    <div title={d.date}>
      <span>{d.count}</span>
      <div class="sfq-track">
        <div style:height={(d.count / maximum) * 100 + "%"}></div>
      </div>
      <small>{d.date.slice(5).replace("-", "/")}</small>
    </div>
  {/each}
</div>
<h3>{t("学科统计", "Subjects")}</h3>
<table class="sfq-table">
  <thead
    ><tr
      >{#each zh ? ["学科", "资料", "错题", "掌握", "待复习"] : ["Subject", "Notes", "Errors", "Known", "Due"] as name}<th
          >{name}</th
        >{/each}</tr
    ></thead
  >
  <tbody>
    {#each stats.subjects as group}<tr
        ><td>{group.name}</td><td>{group.total}</td><td>{group.mistakes}</td><td
          >{group.mastered}</td
        ><td
          ><button disabled={!group.due} onclick={() => go(group.name)}
            >{group.due}</button
          ></td
        ></tr
      >{/each}
  </tbody>
</table>
<h3>{t("薄弱知识点", "Weak topics")}</h3>
<p class="sfq-muted">
  {t(
    "统计未达到「熟悉」的错题及已评估资料。优先按专题汇总，没有专题时使用单元。",
    "Mistakes and rated notes below Familiar, grouped by topic or unit.",
  )}
</p>
{#each stats.weak as [label, count]}
  <div class="sfq-line"><span>{label}</span><strong>{count}</strong></div>
{:else}<p>
    {t(
      "暂无薄弱项。可为错题关联专题或单元。",
      "No weak topics yet. Link mistakes to topics or units.",
    )}
  </p>{/each}
