<script lang="ts">
  import { exitThemeRadio } from '@/modules/radio/actions'
  import { RADIO_MOODS, startMoodRadio } from '@/modules/radio/moods'
  import { RADIO_SCENES, startSceneRadio } from '@/modules/radio/scenes'
  import { radioState } from '@/modules/radio/state.svelte'
  import { RADIO_STYLES, startStyleRadio } from '@/modules/radio/styles'
  import type { RadioThemeKind } from '@/modules/radio/themes'

  let { kind, onclose }: { kind: RadioThemeKind; onclose: () => void } = $props()

  const KIND_NAMES: Record<RadioThemeKind, string> = { style: '曲风电台', scene: '场景电台', mood: '心情电台' }
  const SHORT_NAMES: Record<RadioThemeKind, string> = { style: '曲风', scene: '场景', mood: '心情' }
  const DESCS: Record<RadioThemeKind, string> = {
    style: '挑一个曲风，整批歌单都限定在这个风格里',
    scene: '挑一个使用场景，整批歌单都贴着这个场合走',
    mood: '挑一种心情，整批歌单都贴着这个情绪走',
  }

  const handleExit = () => {
    onclose()
    void exitThemeRadio()
  }
  const pickStyle = (key: string) => {
    onclose()
    void startStyleRadio(key)
  }
  const pickScene = (key: string) => {
    onclose()
    void startSceneRadio(key)
  }
  const pickMood = (key: string) => {
    onclose()
    void startMoodRadio(key)
  }
</script>

<div class="overlay-panel theme-panel">
  <div class="panel-header">
    <span>{KIND_NAMES[kind]}</span>
    <div class="panel-header-actions">
      {#if radioState.theme?.kind === kind}
        <button type="button" class="panel-action" onclick={handleExit}>退出{SHORT_NAMES[kind]}</button>
      {/if}
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    <p class="theme-desc">{DESCS[kind]}</p>
    <div class="theme-grid">
      {#if kind === 'style'}
        {#each RADIO_STYLES as item (item.key)}
          <button
            type="button"
            class="theme-option"
            class:active={radioState.theme?.kind === 'style' && radioState.theme?.key === item.key}
            onclick={() => pickStyle(item.key)}
          >
            {item.label}
          </button>
        {/each}
      {:else if kind === 'scene'}
        {#each RADIO_SCENES as item (item.key)}
          <button
            type="button"
            class="theme-option"
            class:active={radioState.theme?.kind === 'scene' && radioState.theme?.key === item.key}
            onclick={() => pickScene(item.key)}
          >
            {item.label}
          </button>
        {/each}
      {:else}
        {#each RADIO_MOODS as item (item.key)}
          <button
            type="button"
            class="theme-option"
            class:active={radioState.theme?.kind === 'mood' && radioState.theme?.key === item.key}
            onclick={() => pickMood(item.key)}
          >
            {item.label}
          </button>
        {/each}
      {/if}
    </div>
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
  .theme-desc {
    margin: 4px 0 12px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .theme-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .theme-option {
    padding: 9px 4px;
    font-size: 13px;
    color: var(--color-font);
    white-space: nowrap;
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 10px;
    transition:
      color 0.2s ease,
      border-color 0.2s ease,
      background-color 0.2s ease;

    &:active {
      border-color: var(--color-primary-alpha-500);
    }
    &.active {
      color: var(--color-primary);
      background: color-mix(in srgb, var(--color-primary) 12%, transparent);
      border-color: var(--color-primary);
    }
  }
</style>
