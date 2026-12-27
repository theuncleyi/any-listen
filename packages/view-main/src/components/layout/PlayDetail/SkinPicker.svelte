<script lang="ts">
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'

  const SKIN_OPTIONS = [
    { id: 'gold', label: '黑金', bg: '#15110c', accent: '#d4a24c' },
    { id: 'noir', label: '暗夜', bg: '#0e1524', accent: '#6ea8ff' },
    { id: 'jade', label: '青玉', bg: '#0f1c18', accent: '#4cc9a4' },
    { id: 'rose', label: '玫瑰', bg: '#1d1018', accent: '#ff7eb6' },
    { id: 'dawn', label: '晨光', bg: '#211810', accent: '#ffb054' },
  ] as const
  // 隐藏皮肤入口：长按专辑封面弹出，点选即刻生效
  let skinPickerOpen = $state(false)
  const playerSkin = useSettingValue('player.skin')
  const currentSkin = $derived(playerSkin.val ?? 'gold')
  const selectSkin = (id: string) => {
    void updateSetting({ 'player.skin': id as AnyListen.AppSetting['player.skin'] })
  }
  $effect(() => {
    const open = () => {
      skinPickerOpen = true
    }
    window.addEventListener('anylisten-skin-picker-open', open)
    return () => {
      window.removeEventListener('anylisten-skin-picker-open', open)
    }
  })
</script>

{#if skinPickerOpen}
  <div class="skin-mask" role="presentation" onclick={() => (skinPickerOpen = false)}>
    <div class="skin-picker" role="dialog" aria-label="播放器皮肤" onclick={(event) => event.stopPropagation()}>
      <div class="skin-title">主题与皮肤</div>
      <div class="skin-options">
        {#each SKIN_OPTIONS as opt (opt.id)}
          <button
            type="button"
            class="skin-option"
            class:active={currentSkin === opt.id}
            style={`--sw-bg:${opt.bg}; --sw-accent:${opt.accent};`}
            onclick={() => selectSkin(opt.id)}
          >
            <span class="skin-swatch"></span>
            <span class="skin-name">{opt.label}</span>
          </button>
        {/each}
      </div>
      <div class="skin-tip">点按即刻生效，播放器与全站主色一起切换 · 点空白处关闭</div>
    </div>
  </div>
{/if}

<style lang="less">
  /* ---- 隐藏皮肤选择浮层（长按封面唤起，仅点按时出现，不影响布局） ---- */
  .skin-mask {
    position: absolute;
    inset: 0;
    z-index: 58;
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: flex-end;
    padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 118px);
  }
  .skin-picker {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    align-items: center;
    max-width: calc(100vw - 28px);
    padding: 12px 16px 10px;
    color: #efe8dc;
    background: rgb(20 18 15 / 95%);
    border: 1px solid rgb(255 255 255 / 14%);
    border-radius: 18px;
    box-shadow: 0 16px 40px rgb(0 0 0 / 42%);
    animation: skin-picker-in 0.2s ease both;
  }
  .skin-title {
    font-size: 12px;
    color: rgb(239 232 220 / 62%);
    letter-spacing: 0.08em;
  }
  .skin-options {
    display: flex;
    gap: 14px;
  }
  .skin-option {
    display: flex;
    flex-flow: column nowrap;
    gap: 5px;
    align-items: center;
    padding: 0;
    font-size: 11px;
    color: rgb(239 232 220 / 62%);
    cursor: pointer;
    background: none;
    border: none;
  }
  .skin-swatch {
    box-sizing: border-box;
    width: 30px;
    height: 30px;
    background: radial-gradient(circle at 34% 28%, var(--sw-accent), var(--sw-bg) 72%);
    border: 1px solid rgb(255 255 255 / 18%);
    border-radius: 50%;
    transition: box-shadow 0.2s ease;
  }
  .skin-option.active {
    .skin-name {
      color: var(--sw-accent, #e6c58a);
    }
    .skin-swatch {
      box-shadow:
        0 0 0 2px rgb(20 18 15 / 95%),
        0 0 0 4px var(--sw-accent, #e6c58a);
    }
  }
  .skin-tip {
    font-size: 10px;
    color: rgb(239 232 220 / 34%);
    letter-spacing: 0.04em;
  }
  @keyframes skin-picker-in {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
</style>
