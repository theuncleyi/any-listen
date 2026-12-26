<script lang="ts">
  import { playHandoffSession } from '@/modules/player/actions'
  import { playMusicInfo, playing } from '@/modules/player/reactive.svelte'
  import { handoffState } from '@/modules/playbackHandoff/state.svelte'

  let dismissedKey = $state('')

  // 另一台设备 2 分钟内仍在播放、且本端没有在放同一首歌时，展示「继续听」接力条
  const session = $derived.by(() => {
    const now = Date.now()
    const mine = handoffState.myDeviceId
    const list = handoffState.sessions
      .filter((s) => s && s.deviceId && s.deviceId !== mine && s.playing && now - s.updatedAt < 120_000)
      .sort((a, b) => b.updatedAt - a.updatedAt)
    const target = list[0]
    if (!target) return null
    if ($playing && $playMusicInfo?.musicInfo.id === target.musicInfo.id) return null
    if (`${target.deviceId}|${target.musicInfo.id}` === dismissedKey) return null
    return target
  })

  const handleContinue = () => {
    // 先取出当前会话再改 dismissedKey：赋值后会立刻让派生的 session 变成 null
    const target = session
    if (!target) return
    dismissedKey = `${target.deviceId}|${target.musicInfo.id}`
    void playHandoffSession(target)
  }
  const handleDismiss = () => {
    if (!session) return
    dismissedKey = `${session.deviceId}|${session.musicInfo.id}`
  }
</script>

{#if session}
  <div class="handoff-pill" role="status">
    <span class="handoff-text">
      <span class="handoff-device">{session.deviceName}</span>
      正在播放 · {session.musicInfo.name}
    </span>
    <button type="button" class="handoff-btn" onclick={handleContinue}>继续听</button>
    <button type="button" class="handoff-close" aria-label="关闭" onclick={handleDismiss}>×</button>
  </div>
{/if}

<style lang="less">
  .handoff-pill {
    position: fixed;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 168px);
    left: 50%;
    z-index: 94;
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
    animation: handoff-in 0.22s ease both;
  }
  .handoff-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .handoff-device {
    margin-right: 2px;
    font-weight: 600;
    color: var(--color-primary);
  }
  .handoff-btn {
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
  .handoff-close {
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
  @keyframes handoff-in {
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
