<script lang="ts">
  import { onMount } from 'svelte'
  import showDiagnosticsModal from '@/components/apis/diagnosticsModal'
  import showTasteProfileModal from '@/components/apis/tasteProfileModal'
  import { getExtensionConfigValues } from '@/shared/ipc/extension'
  import { runSourceProbeNow } from '@/modules/radio/platformHealth'
  import { t } from '@/plugins/i18n'

  let { onclose }: { onclose: () => void } = $props()

  interface SourceRow {
    id: string
    name: string
    platform: string
    subscription: string
    enabled: boolean
    searchOk: boolean
    mediaOk: boolean
    mediaMs?: number
    error?: string
  }
  let sourcesLoading = $state(true)
  let probing = $state(false)
  let sourceEntries = $state<SourceRow[]>([])
  const loadSourcesPanel = async () => {
    sourcesLoading = true
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [
        'subscribedSources',
        'enabledSubscriptionSources',
      ])) as {
        subscribedSources?: Array<{
          id?: string
          name?: string
          platform?: string
          displayName?: string
          subscriptionName?: string
          health?: { searchOk?: boolean; mediaOk?: boolean; mediaMs?: number; mediaError?: string; searchError?: string }
        }>
        enabledSubscriptionSources?: string[]
      }
      const enabled = new Set(cfg.enabledSubscriptionSources ?? [])
      sourceEntries = (cfg.subscribedSources ?? []).map((src) => ({
        id: src.id ?? '',
        name: src.displayName ?? src.name ?? src.platform ?? src.id ?? '',
        platform: src.platform ?? '',
        subscription: src.subscriptionName ?? '',
        enabled: enabled.has(src.id ?? ''),
        searchOk: !!src.health?.searchOk,
        mediaOk: !!src.health?.mediaOk,
        mediaMs: src.health?.mediaMs,
        error: src.health?.mediaError ?? src.health?.searchError ?? '',
      }))
      sourceEntries.sort((a, b) => Number(b.enabled) - Number(a.enabled) || Number(b.mediaOk) - Number(a.mediaOk))
    } catch {
      sourceEntries = []
    } finally {
      sourcesLoading = false
    }
  }
  onMount(() => {
    void loadSourcesPanel()
  })
  const reprobeSources = async () => {
    if (probing) return
    probing = true
    try {
      await runSourceProbeNow()
    } catch {}
    probing = false
    await loadSourcesPanel()
  }
</script>

<div class="overlay-panel sources-panel">
  <div class="panel-header">
    <span>{$t('radio__sources_title')}</span>
    <div class="panel-header-actions">
      <button type="button" class="panel-action" onclick={() => void showTasteProfileModal()}>口味画像</button>
      <button type="button" class="panel-action" onclick={() => void showDiagnosticsModal()}>诊断</button>
      <button type="button" class="panel-action" disabled={probing} onclick={() => void reprobeSources()}>
        {probing ? $t('radio__sources_probing') : $t('radio__sources_reprobe')}
      </button>
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    {#if sourcesLoading}
      <p class="panel-empty">…</p>
    {:else if sourceEntries.length}
      {#each sourceEntries as src (src.id)}
        <div class="source-row">
          <span class="source-name">
            <span class="source-platform">{src.name}</span>
            <span class="source-sub">{src.subscription}</span>
          </span>
          <span class="source-badges">
            <span class="badge" class:ok={src.enabled} class:off={!src.enabled}>
              {src.enabled ? $t('radio__sources_enabled') : $t('radio__sources_disabled')}
            </span>
            <span class="badge" class:ok={src.searchOk} class:off={!src.searchOk}>
              {$t('radio__sources_search')}{src.searchOk ? ' ✓' : ' ✗'}
            </span>
            <span class="badge" class:ok={src.mediaOk} class:off={!src.mediaOk} title={src.error || ''}>
              {$t('radio__sources_media')}{src.mediaOk ? (src.mediaMs != null ? ` ${src.mediaMs}ms` : ' ✓') : ' ✗'}
            </span>
          </span>
        </div>
        {#if src.error && !src.mediaOk}
          <p class="source-error">{src.error}</p>
        {/if}
      {/each}
    {:else}
      <p class="panel-empty">{$t('radio__sources_disabled')}</p>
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
  .panel-body {
    flex: auto;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
  }
  .source-row {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 8px 2px;
  }
  .source-name {
    display: flex;
    flex: 1;
    flex-flow: column nowrap;
    min-width: 0;
  }
  .source-platform {
    overflow: hidden;
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .source-sub {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .source-badges {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: flex-end;
  }
  .badge {
    padding: 1px 6px;
    font-size: 10px;
    white-space: nowrap;
    border-radius: 999px;

    &.ok {
      color: #16a34a;
      background: rgb(22 163 74 / 12%);
    }
    &.off {
      color: var(--color-font-label);
      background: rgb(128 128 128 / 12%);
      opacity: 0.75;
    }
  }
  .source-error {
    margin: -4px 0 8px;
    font-size: 11px;
    color: var(--color-font-label);
    word-break: break-all;
    opacity: 0.8;
  }
  .panel-empty {
    padding: 20px 0;
    font-size: 13px;
    color: var(--color-font-label);
    text-align: center;
  }
</style>
