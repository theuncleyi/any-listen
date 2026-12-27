<script lang="ts">
  import {
    addHeartbeatCluesFromFavorites,
    cycleHeartbeatClueWeight,
    isHeartbeatAutoCluesEnabled,
    removeHeartbeatClue,
    setHeartbeatAutoCluesEnabled,
    setHeartbeatPrimaryClue,
  } from '@/modules/radio/actions'
  import { radioState } from '@/modules/radio/state.svelte'
  import { t } from '@/plugins/i18n'

  let { onclose }: { onclose: () => void } = $props()

  const clueContributions = $derived.by(() => {
    const counts: Record<string, number> = {}
    for (const reason of Object.values(radioState.reasons)) {
      if (reason.kind === 'heartbeatMatch' && reason.clue) {
        counts[reason.clue] = (counts[reason.clue] ?? 0) + 1
      } else if (reason.kind === 'heartbeatStyle' && reason.value) {
        counts[reason.value] = (counts[reason.value] ?? 0) + 1
      }
    }
    return counts
  })
  const clueMaxContribution = $derived.by(() => {
    let max = 1
    for (const count of Object.values(clueContributions)) {
      if (count > max) max = count
    }
    return max
  })
  const clueWeightPercent = (weight?: number) => Math.min(100, Math.max(10, ((weight ?? 1) / 2) * 100))
  const clueContribPercent = (name: string) => {
    const count = clueContributions[name] ?? 0
    return count ? Math.max(8, Math.round((count / clueMaxContribution) * 100)) : 0
  }
  const addClueFromFavorites = () => {
    void addHeartbeatCluesFromFavorites(2)
  }
  let autoCluesOn = $state(isHeartbeatAutoCluesEnabled())
  const toggleAutoClues = () => {
    autoCluesOn = !autoCluesOn
    setHeartbeatAutoCluesEnabled(autoCluesOn)
  }
</script>

<div class="overlay-panel clues-panel">
  <div class="panel-header">
    <span>{$t('radio__heartbeat_manage')}（{radioState.heartbeatClues.length}）</span>
    <div class="panel-header-actions">
      <button
        type="button"
        class="panel-action"
        class:active={autoCluesOn}
        aria-pressed={autoCluesOn}
        onclick={toggleAutoClues}
      >
        {$t('radio__heartbeat_auto_clues')}{autoCluesOn ? ' ✓' : ''}
      </button>
      <button type="button" class="panel-action" onclick={addClueFromFavorites}>
        {$t('radio__heartbeat_from_fav')}
      </button>
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    {#each radioState.heartbeatClues as clue (clue.id)}
      <div class="clue-card">
        <div class="clue-head">
          <span class="clue-title">
            <span class="clue-pulse" aria-hidden="true"></span>
            {clue.name}<span class="queue-singer"> · {clue.singer}</span>
            {#if clue.id === radioState.heartbeatSong?.id}
              <span class="clue-primary-tag">{$t('radio__heartbeat_primary')}</span>
            {/if}
          </span>
          <span class="queue-actions">
            <button
              type="button"
              class="clue-weight"
              title={$t('radio__heartbeat_weight')}
              onclick={() => cycleHeartbeatClueWeight(clue.id)}
            >
              ×{radioState.heartbeatClueWeights[clue.id] ?? 1}
            </button>
            {#if clue.id !== radioState.heartbeatSong?.id}
              <button type="button" class="panel-action" onclick={() => void setHeartbeatPrimaryClue(clue.id)}>
                {$t('radio__heartbeat_set_primary')}
              </button>
              <button
                type="button"
                class="queue-remove"
                aria-label={$t('radio__remove')}
                onclick={() => void removeHeartbeatClue(clue.id)}
              >
                ×
              </button>
            {/if}
          </span>
        </div>
        <div class="clue-viz">
          <div class="clue-bar-row">
            <span class="clue-viz-label">{$t('radio__clue_weight_label')}</span>
            <div class="clue-bar weight">
              <span style={`width:${clueWeightPercent(radioState.heartbeatClueWeights[clue.id])}%`}></span>
            </div>
            <span class="clue-viz-num">×{radioState.heartbeatClueWeights[clue.id] ?? 1}</span>
          </div>
          <div class="clue-bar-row">
            <span class="clue-viz-label">{$t('radio__clue_contrib_label')}</span>
            <div class="clue-bar contrib">
              <span style={`width:${clueContribPercent(clue.name)}%`}></span>
            </div>
            <span class="clue-viz-num">{$t('radio__heartbeat_contributed', { n: clueContributions[clue.name] ?? 0 })}</span>
          </div>
        </div>
      </div>
    {/each}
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
  .queue-actions {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
  }
  .clue-primary-tag {
    margin-left: 6px;
    padding: 1px 6px;
    font-size: 10px;
    color: var(--hb-accent);
    background: rgb(255 92 138 / 12%);
    border: 1px solid rgb(255 92 138 / 30%);
    border-radius: 999px;
  }
  .clue-weight {
    flex: none;
    height: 26px;
    padding: 0 8px;
    font-size: 12px;
    color: var(--color-font);
    cursor: pointer;
    background: var(--color-border);
    border: none;
    border-radius: 999px;
  }
  .queue-singer {
    color: var(--color-font-label);
  }
  .queue-remove {
    flex: none;
    width: 28px;
    height: 28px;
    font-size: 16px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .clue-card {
    padding: 12px 12px 10px;
    margin: 8px 0;
    background: color-mix(in srgb, var(--color-content-background) 66%, transparent);
    border: 1px solid color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 16px;
    box-shadow: 0 8px 20px rgb(0 0 0 / 8%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    backdrop-filter: blur(18px) saturate(150%);
  }
  .clue-head {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  .clue-title {
    display: flex;
    flex: 1;
    gap: 5px;
    align-items: center;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .clue-pulse {
    flex: none;
    width: 8px;
    height: 8px;
    background: #ff5c8a;
    border-radius: 50%;
    box-shadow: 0 0 0 0 rgb(255 92 138 / 55%);
    animation: clue-pulse 1.8s ease-out infinite;
  }
  @keyframes clue-pulse {
    0% {
      box-shadow: 0 0 0 0 rgb(255 92 138 / 55%);
    }
    100% {
      box-shadow: 0 0 0 8px rgb(255 92 138 / 0%);
    }
  }
  .clue-viz {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    margin-top: 9px;
  }
  .clue-bar-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .clue-viz-label {
    flex: none;
    width: 34px;
    font-size: 10px;
    color: var(--color-font-label);
    opacity: 0.8;
  }
  .clue-viz-num {
    flex: none;
    min-width: 40px;
    font-size: 10px;
    color: var(--color-font-label);
    text-align: right;
    opacity: 0.8;
  }
  .clue-bar {
    position: relative;
    flex: 1;
    height: 5px;
    overflow: hidden;
    background: color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 999px;
    > span {
      display: block;
      height: 100%;
      background: linear-gradient(90deg, #ff5c8a, #ff9bb8);
      border-radius: inherit;
      transition: width 0.4s cubic-bezier(0.22, 1, 0.36, 1);
    }
    &.contrib > span {
      background: linear-gradient(90deg, #a855f7, #d8b4fe);
    }
  }
  .panel-action.active {
    color: var(--color-primary);
  }
</style>
