<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '@/plugins/i18n'

  let visible = $state(false)
  let hideTimer: number | null = null

  const clearHideTimer = () => {
    if (hideTimer != null) {
      window.clearTimeout(hideTimer)
      hideTimer = null
    }
  }
  const hide = () => {
    visible = false
    clearHideTimer()
  }
  const show = () => {
    visible = true
    clearHideTimer()
    // 声音恢复时由 audio-ok 事件立即隐藏；兜底最多停留 12 秒自动消失
    hideTimer = window.setTimeout(() => {
      hideTimer = null
      visible = false
    }, 12000)
  }

  onMount(() => {
    const onStuck = () => show()
    const onOk = () => hide()
    window.addEventListener('anylisten-audio-stuck', onStuck)
    window.addEventListener('anylisten-audio-ok', onOk)
    return () => {
      window.removeEventListener('anylisten-audio-stuck', onStuck)
      window.removeEventListener('anylisten-audio-ok', onOk)
      clearHideTimer()
    }
  })

  const reconnect = () => {
    hide()
    window.dispatchEvent(new Event('anylisten-audio-reconnect'))
  }
</script>

{#if visible}
  <div class="audio-recover" role="status">
    <span class="recover-text">{$t('audio_recover__stuck')}</span>
    <button type="button" class="recover-btn" onclick={reconnect}>{$t('audio_recover__action')}</button>
    <button type="button" class="recover-close" aria-label={$t('radio__remove')} onclick={hide}>×</button>
  </div>
{/if}

<style lang="less">
  .audio-recover {
    position: fixed;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 122px);
    left: 50%;
    z-index: 96;
    display: flex;
    gap: 8px;
    align-items: center;
    max-width: calc(100vw - 28px);
    padding: 8px 8px 8px 14px;
    font-size: 13px;
    color: var(--color-font);
    background: var(--color-content-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 14px;
    box-shadow: 0 10px 30px rgb(0 0 0 / 26%);
    transform: translateX(-50%);
    animation: recover-in 0.22s ease both;
  }
  .recover-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recover-btn {
    flex: none;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-button-font);
    white-space: nowrap;
    cursor: pointer;
    background: var(--color-primary);
    border: none;
    border-radius: 999px;
  }
  .recover-close {
    flex: none;
    width: 22px;
    height: 22px;
    padding: 0;
    font-size: 15px;
    line-height: 1;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  @keyframes recover-in {
    from {
      opacity: 0;
      transform: translate(-50%, 8px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }
</style>
