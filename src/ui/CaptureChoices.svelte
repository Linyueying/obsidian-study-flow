<script lang="ts">
  import { untrack } from "svelte";
  import { modes, words, type Mode } from "../model";
  import type { Config } from "../config";

  let {
    config,
    initialMode,
    initialSubject,
    change,
  }: {
    config: Config;
    initialMode: Mode;
    initialSubject: string;
    change: (mode: Mode, subject: string) => void;
  } = $props();
  // The surrounding modal keeps the chosen mode and subject across resets.
  let mode = $state<Mode>(untrack(() => initialMode));
  let subject = $state(untrack(() => initialSubject));
</script>

<div class="sfq-tabs">
  {#each modes as i}
    <button
      type="button"
      aria-pressed={i === mode}
      onclick={() => {
        mode = i;
        change(mode, subject);
      }}>{words(config.zh)[i]}</button
    >
  {/each}
</div>
<div class="sfq-subjects">
  {#each config.subjects as name, i}
    <button
      class={"sfq-s" + i}
      type="button"
      aria-pressed={subject === name}
      onclick={() => {
        subject = name;
        change(mode, subject);
      }}>{name}</button
    >
  {/each}
</div>
