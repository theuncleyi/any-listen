<script lang="ts">
  import { fade } from 'svelte/transition'
  import LyricPlayer from './LyricPlayer.svelte'
  let { introend }: { introend: boolean } = $props()

  const openLyricZen = () => {
    window.dispatchEvent(new Event('anylisten-lyric-zen-open'))
  }
</script>

<div class="right-lyric">
  {#if introend}
    <div in:fade={{ delay: 5 }} class="right-lyric-content">
      <LyricPlayer />
      <button type="button" class="zen-entry" aria-label="纯享歌词" onclick={openLyricZen}>纯享歌词</button>
    </div>
  {/if}
</div>

<style lang="less">
  .right-lyric {
    position: relative;
    flex: auto;
    contain: strict;
  }
  .right-lyric-content {
    position: absolute;
    inset: 0;
    // margin-right: 20px;
  }
  .zen-entry {
    position: absolute;
    top: 6px;
    right: 10px;
    z-index: 3;
    padding: 4px 10px;
    font-size: 12px;
    line-height: 1.3;
    color: var(--color-font-label);
    letter-spacing: 0.02em;
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 999px;
    opacity: 0.78;
    transition:
      opacity 0.2s ease,
      color 0.2s ease;

    &:hover,
    &:active {
      color: var(--color-primary);
      opacity: 1;
    }
  }
  @media (max-width: 900px) {
    .zen-entry {
      top: 2px;
      right: 8px;
      padding: 4px 11px;
      font-size: 12px;
      opacity: 0.9;
    }
  }
</style>
