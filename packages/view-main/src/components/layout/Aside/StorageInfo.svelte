<script lang="ts">
  import { getSystemStatus } from '@/shared/ipc/list'
  import { downloadActionEvent } from '@/shared/ipc/download/event'

  // 估算每首歌平均大小（当前曲库 597MB / 42 首 ≈ 14MB）
  const AVG_SONG_BYTES = 15 * 1024 * 1024

  let status = $state.raw<AnyListen.IPCList.SystemStatus | null>(null)

  const fmt = (bytes: number) => {
    const gb = bytes / 1024 ** 3
    return gb >= 100 ? `${Math.round(gb)}G` : `${gb.toFixed(1)}G`
  }
  const fmtSongs = (freeBytes: number) => {
    const n = Math.floor(freeBytes / AVG_SONG_BYTES)
    return n >= 100 ? Math.floor(n / 100) * 100 : n
  }
  const mismatch = $derived(
    status?.mac?.songCount != null && status.mac.songCount !== status.vps.songCount
  )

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
    <div
      class="row"
      title={`VPS 剩余 ${fmt(status.vps.free)}，曲库 ${status.vps.songCount} 首，还能下载约 ${fmtSongs(status.vps.free)} 首（按每首约 15MB 估算）`}
    >
      <span class="name">VPS</span>
      <span>{fmt(status.vps.free)}</span>
      <span class="dot">·</span>
      <span class:mismatch>{status.vps.songCount}首</span>
      <span class="dot">·</span>
      <span class="can">可下≈{fmtSongs(status.vps.free)}</span>
    </div>
    <div
      class="row"
      title={status.mac
        ? `Mac 剩余 ${fmt(status.mac.free)}，曲库 ${status.mac.songCount ?? '-'} 首，还能下载约 ${fmtSongs(status.mac.free)} 首（按每首约 15MB 估算）`
        : '尚未收到 Mac 磁盘信息'}
    >
      <span class="name">Mac</span>
      {#if status.mac}
        <span>{fmt(status.mac.free)}</span>
        <span class="dot">·</span>
        <span class:mismatch>{status.mac.songCount != null ? `${status.mac.songCount}首` : '-'}</span>
        <span class="dot">·</span>
        <span class="can">可下≈{fmtSongs(status.mac.free)}</span>
      {:else}
        <span>-</span>
      {/if}
    </div>
  </div>
{/if}

<style lang="less">
  .storage-info {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    gap: 1px;
    padding: 5px 8px 7px;
    font-size: 11px;
    line-height: 1.45;
    color: var(--color-font-label);
    border-top: 1px solid var(--color-primary-light-300-alpha-700);
    opacity: 0.72;
    user-select: none;
    .row {
      display: flex;
      flex-flow: row nowrap;
      align-items: center;
      justify-content: center;
      gap: 4px;
      overflow: hidden;
      white-space: nowrap;
    }
    .name {
      font-weight: 600;
    }
    .dot {
      opacity: 0.6;
    }
    .can {
      opacity: 0.85;
    }
    .mismatch {
      color: var(--color-font-error);
      font-weight: 600;
    }
    @media (max-width: 900px) {
      gap: 2px;
      padding: 5px 4px 7px;
      font-size: 10px;
    }
  }
</style>
