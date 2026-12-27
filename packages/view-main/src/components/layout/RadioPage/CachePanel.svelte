<script lang="ts">
  import { onMount } from 'svelte'
  import { showNotify } from '@/components/apis/notify'
  import { clearOfflineTracks, listOfflineTracks } from '@/modules/offlineCache/audioCache'
  import { t } from '@/plugins/i18n'

  let { onclose }: { onclose: () => void } = $props()

  let cacheLoading = $state(true)
  let cacheEntries = $state<Array<{ url: string; size: number; name?: string; singer?: string }>>([])
  const loadCache = async () => {
    cacheLoading = true
    try {
      const tracks = await listOfflineTracks()
      cacheEntries = tracks.map((track) => ({
        url: track.id,
        size: track.size,
        name: track.name,
        singer: track.singer,
      }))
    } finally {
      cacheLoading = false
    }
  }
  onMount(() => {
    void loadCache()
  })
  const cacheTotalMb = $derived.by(() => {
    const total = cacheEntries.reduce((sum, entry) => sum + entry.size, 0)
    return (total / 1024 / 1024).toFixed(1)
  })
  const clearAudioCache = async () => {
    try {
      await clearOfflineTracks()
    } catch {}
    cacheEntries = []
    showNotify($t('radio__cache_cleared'), 2)
  }
</script>

<div class="overlay-panel cache-panel">
  <div class="panel-header">
    <span>{$t('radio__cache_title')}</span>
    <div class="panel-header-actions">
      <button type="button" class="panel-action" onclick={() => void clearAudioCache()}>
        {$t('radio__cache_clear')}
      </button>
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    {#if cacheLoading}
      <p class="panel-empty">…</p>
    {:else if cacheEntries.length}
      <p class="report-line">{$t('radio__cache_summary', { n: cacheEntries.length, size: cacheTotalMb })}</p>
      {#each cacheEntries as entry (entry.url)}
        <div class="queue-row">
          <span class="queue-name"
            >{entry.name || entry.url}{#if entry.singer}<span class="queue-singer"> · {entry.singer}</span>{/if}</span
          >
          <span class="queue-actions">
            <span class="clue-viz-num">{(entry.size / 1024 / 1024).toFixed(1)} MB</span>
          </span>
        </div>
      {/each}
      <p class="cache-hint">{$t('radio__cache_hint')}</p>
    {:else}
      <p class="panel-empty">{$t('radio__cache_empty')}</p>
    {/if}
  </div>
</div>

<style lang="less">
  .overlay-panel {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-flow: column nowrap;
    background-color: var(--color-content-background);
  }
  .panel-header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: calc(12px + env(safe-area-inset-top, 0px)) 16px 8px;
    font-size: 15px;
    font-weight: 600;
    border-bottom: 1px solid var(--color-border);
  }
  .panel-close {
    width: 32px;
    height: 32px;
    font-size: 20px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .panel-header-actions {
    display: flex;
    flex: none;
    gap: 4px;
    align-items: center;
  }
  .panel-action {
    padding: 4px 10px;
    font-size: 12px;
    color: var(--color-primary);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary);
    border-radius: 999px;

    &:disabled {
      cursor: default;
      opacity: 0.5;
    }
  }
  .queue-actions {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
  }
  .panel-body {
    flex: auto;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
  }
  .queue-row {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: 9px 2px;
    border-bottom: 1px solid var(--color-border);
  }
  .cache-hint {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .clue-viz-num {
    flex: none;
    min-width: 40px;
    font-size: 10px;
    color: var(--color-font-label);
    text-align: right;
    opacity: 0.8;
  }
  .queue-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .queue-singer {
    color: var(--color-font-label);
  }
  .panel-empty {
    padding: 20px 0;
    font-size: 13px;
    color: var(--color-font-label);
    text-align: center;
  }
  .report-line {
    margin: 10px 0;
    font-size: 13px;
    line-height: 1.6;
  }
</style>
