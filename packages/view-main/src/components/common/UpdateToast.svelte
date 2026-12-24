<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '@/plugins/i18n'

  let visible = $state(false)

  onMount(() => {
    const handler = () => {
      visible = true
    }
    window.addEventListener('anylisten-update-ready', handler)
    return () => {
      window.removeEventListener('anylisten-update-ready', handler)
    }
  })

  const reload = () => {
    window.location.reload()
  }
</script>

{#if visible}
  <div class="update-toast" role="status">
    <span class="update-text">{$t('app_update__ready')}</span>
    <button type="button" class="update-reload" onclick={reload}>{$t('app_update__reload')}</button>
    <button type="button" class="update-close" aria-label={$t('radio__remove')} onclick={() => (visible = false)}>×</button>
  </div>
{/if}

<style lang="less">
  .update-toast {
    position: fixed;
    bottom: calc(92px + env(safe-area-inset-bottom, 0px));
    left: 50%;
    z-index: 95;
    display: flex;
    gap: 10px;
    align-items: center;
    max-width: calc(100vw - 24px);
    padding: 9px 10px 9px 14px;
    font-size: 12px;
    color: var(--color-font);
    background: var(--color-content-background);
    border: 1px solid var(--color-border);
    border-radius: 999px;
    box-shadow: 0 12px 32px rgb(0 0 0 / 26%);
    transform: translateX(-50%);
    animation: update-in 0.24s ease both;
  }
  .update-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .update-reload {
    flex: none;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-button-font);
    white-space: nowrap;
    cursor: pointer;
    background: var(--color-primary);
    border: none;
    border-radius: 999px;
  }
  .update-close {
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
  @keyframes update-in {
    from {
      opacity: 0;
      transform: translate(-50%, 10px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }
</style>
