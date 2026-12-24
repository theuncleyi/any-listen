<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '@/plugins/i18n'

  let visible = $state(false)

  onMount(() => {
    const handler = () => {
      visible = true
    }
    window.addEventListener('anylisten-audio-stuck', handler)
    return () => {
      window.removeEventListener('anylisten-audio-stuck', handler)
    }
  })

  const reconnect = () => {
    visible = false
    window.dispatchEvent(new Event('anylisten-audio-reconnect'))
  }
</script>

{#if visible}
  <div class="audio-recover" role="status">
    <span class="recover-text">{$t('audio_recover__stuck')}</span>
    <button type="button" class="recover-btn" onclick={reconnect}>{$t('audio_recover__action')}</button>
    <button type="button" class="recover-close" aria-label={$t('radio__remove')} onclick={() => (visible = false)}>×</button>
  </div>
{/if}

<style lang="less">
  .audio-recover {
    position: fixed;
    top: calc(56px + env(safe-area-inset-top, 0px));
    left: 50%;
    z-index: 96;
    display: flex;
    gap: 10px;
    align-items: center;
    max-width: calc(100vw - 24px);
    padding: 9px 10px 9px 14px;
    font-size: 12px;
    color: #f4ead8;
    background: rgb(20 17 13 / 96%);
    border: 1px solid rgb(212 162 76 / 34%);
    border-radius: 999px;
    box-shadow: 0 12px 32px rgb(0 0 0 / 32%);
    transform: translateX(-50%);
    animation: recover-in 0.24s ease both;
  }
  .recover-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recover-btn {
    flex: none;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: #14110d;
    white-space: nowrap;
    cursor: pointer;
    background: #d4a24c;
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
    color: #b7a68a;
    cursor: pointer;
    background: transparent;
    border: none;
  }
  @keyframes recover-in {
    from {
      opacity: 0;
      transform: translate(-50%, -8px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }
</style>
