<script lang="ts">
  import { settingState } from '@/modules/setting/store/state'
  import CoverCD from './CoverCD.svelte'
  import CoverSquare from './CoverSquare.svelte'

  // 隐藏皮肤入口：长按封面弹出皮肤选择浮层（不占布局）
  let pressTimer: number | null = null
  let startX = 0
  let startY = 0
  const clearPressTimer = () => {
    if (pressTimer != null) {
      window.clearTimeout(pressTimer)
      pressTimer = null
    }
  }
  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    clearPressTimer()
    startX = event.clientX
    startY = event.clientY
    pressTimer = window.setTimeout(() => {
      pressTimer = null
      try {
        navigator.vibrate?.(6)
      } catch {}
      window.dispatchEvent(new Event('anylisten-skin-picker-open'))
    }, 550)
  }
  const handlePointerMove = (event: PointerEvent) => {
    if (pressTimer == null) return
    if (Math.abs(event.clientX - startX) > 10 || Math.abs(event.clientY - startY) > 10) clearPressTimer()
  }
</script>

<span
  class="cover-skin-trigger"
  role="presentation"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={clearPressTimer}
  onpointercancel={clearPressTimer}
  onpointerleave={clearPressTimer}
>
  {#if settingState.setting['playDetail.coverStyle'] === 'square'}
    <CoverSquare />
  {:else}
    <CoverCD />
  {/if}
</span>

<style lang="less">
  .cover-skin-trigger {
    display: contents;
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
</style>
