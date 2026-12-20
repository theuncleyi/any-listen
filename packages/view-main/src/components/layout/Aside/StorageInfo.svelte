<script lang="ts">
  import { getSystemStatus } from '@/shared/ipc/list'
  import { downloadActionEvent } from '@/shared/ipc/download/event'

  let status = $state.raw<AnyListen.IPCList.SystemStatus | null>(null)

  const fmt = (bytes: number) => {
    const gb = bytes / 1024 ** 3
    return gb >= 100 ? `${Math.round(gb)}G` : `${gb.toFixed(1)}G`
  }

  $effect(() => {
    let alive = true
    const load = async () => {
      try {
        const info = await getSystemStatus()
        if (alive) status = info
      } catch {}
    }
    void load()
    const timer = window.setInterval(load, 20000)
    const unsub = downloadActionEvent.on((action) => {
      if (action.action === 'complete' || action.action === 'remove' || action.action === 'clear') void load()
    })
    return () => {
      alive = false
      window.clearInterval(timer)
      unsub()
    }
  })
</script>

{#if status}
  <div class="storage-info" aria-label="存储信息">
    <span title="VPS 剩余空间">VPS {fmt(status.vps.free)}</span>
    <span class="dot">·</span>
    {#if status.mac}
      <span title="Mac 剩余空间">Mac {fmt(status.mac.free)}</span>
    {:else}
      <span title="Mac 剩余空间">Mac -</span>
    {/if}
    <span class="dot">·</span>
    <span title="已下载歌曲数量">已下载 {status.songCount} 首</span>
  </div>
{/if}

<style lang="less">
  .storage-info {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    align-items: center;
    justify-content: center;
    gap: 1px 5px;
    padding: 5px 8px 7px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--color-font-label);
    white-space: nowrap;
    border-top: 1px solid var(--color-primary-light-300-alpha-700);
    opacity: 0.7;
    user-select: none;
    .dot {
      opacity: 0.6;
    }
  }
</style>
