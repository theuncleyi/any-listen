<script lang="ts">
  import { t } from '@/plugins/i18n'
  import Portal from '@/components/base/Portal.svelte'

  let {
    value = 0,
    onchange,
    size = '16px',
  }: {
    value?: number
    onchange?: (value: number) => void
    size?: string
  } = $props()

  let hoverValue = $state<number | null>(null)
  let domContainer: HTMLDivElement | null = $state(null)

  // 触屏长按调分（放大镜）：短按不提交，避免误触把分打出去
  let adjusting = $state(false)
  let adjustValue = $state(0)
  let magLeft = $state(0)
  let magTop = $state(0)
  let longPressTimer: number | null = null
  let touchStartX = 0
  let touchStartY = 0
  let touchLastX = 0
  let touchLastY = 0
  let touchMoved = false

  const displayValue = $derived(adjusting ? adjustValue : (hoverValue ?? value))
  const fillPercent = $derived(`${(Math.min(5, Math.max(0, displayValue)) / 5) * 100}%`)
  const adjustFillPercent = $derived(`${(Math.min(5, Math.max(0, adjustValue)) / 5) * 100}%`)

  const computeValue = (clientX: number) => {
    if (!domContainer) return 0
    const rect = domContainer.getBoundingClientRect()
    if (!rect.width) return 0
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return Math.max(0.5, Math.ceil(ratio * 10) / 2)
  }

  const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches

  const handleMouseMove = (event: MouseEvent) => {
    if (!onchange || isCoarsePointer()) return
    hoverValue = computeValue(event.clientX)
  }

  const handleMouseLeave = () => {
    hoverValue = null
  }

  let lastTouchTime = 0
  const clearLongPressTimer = () => {
    if (longPressTimer != null) {
      window.clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }
  const updateMagnifier = (clientX: number) => {
    if (!domContainer) return
    const rect = domContainer.getBoundingClientRect()
    const pad = 104
    magLeft = Math.min(Math.max(clientX, pad), window.innerWidth - pad)
    const preferAbove = rect.top - 66
    magTop = preferAbove > 78 ? preferAbove : rect.bottom + 12
  }
  const updateAdjustFromTouch = (clientX: number) => {
    if (!domContainer) return
    const rect = domContainer.getBoundingClientRect()
    adjustValue = clientX < rect.left - 6 ? 0 : computeValue(clientX)
    updateMagnifier(clientX)
  }
  const enterAdjust = () => {
    if (!onchange) return
    adjusting = true
    hoverValue = null
    updateAdjustFromTouch(touchLastX)
    try {
      navigator.vibrate?.(8)
    } catch {}
  }
  const handleTouchStart = (event: TouchEvent) => {
    if (!onchange || event.touches.length !== 1) return
    const touch = event.touches[0]!
    touchStartX = touchLastX = touch.clientX
    touchStartY = touchLastY = touch.clientY
    touchMoved = false
    adjusting = false
    hoverValue = null
    clearLongPressTimer()
    longPressTimer = window.setTimeout(() => {
      longPressTimer = null
      if (touchMoved) return
      enterAdjust()
    }, 260)
  }
  const handleTouchMove = (event: TouchEvent) => {
    if (!onchange || event.touches.length !== 1) return
    const touch = event.touches[0]!
    touchLastX = touch.clientX
    touchLastY = touch.clientY
    if (adjusting) {
      if (event.cancelable) event.preventDefault()
      updateAdjustFromTouch(touch.clientX)
      return
    }
    if (Math.abs(touch.clientX - touchStartX) > 12 || Math.abs(touch.clientY - touchStartY) > 12) {
      touchMoved = true
      clearLongPressTimer()
    }
  }
  const handleTouchEnd = () => {
    if (!onchange) return
    clearLongPressTimer()
    lastTouchTime = performance.now()
    if (!adjusting) {
      // 短按不提交：避免误触改分
      hoverValue = null
      return
    }
    adjusting = false
    const next = adjustValue
    hoverValue = null
    if (next !== value) onchange(next)
  }
  const handleTouchCancel = () => {
    clearLongPressTimer()
    adjusting = false
    hoverValue = null
  }

  const handleClick = (event: MouseEvent) => {
    event.stopPropagation()
    if (!onchange) return
    // 触屏的点击已在 touchend 里处理
    if (performance.now() - lastTouchTime < 600) {
      hoverValue = null
      return
    }
    const next = computeValue(event.clientX)
    hoverValue = null
    if (isCoarsePointer() && next === value) return
    onchange(next === value ? 0 : next)
  }

  const handleContextMenu = (event: MouseEvent) => {
    if (!onchange || !isCoarsePointer()) return
    event.preventDefault()
    event.stopPropagation()
    if (adjusting) return
    hoverValue = null
    onchange(0)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!onchange) return
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        event.preventDefault()
        event.stopPropagation()
        onchange(Math.max(0, value - 0.5))
        break
      case 'ArrowRight':
      case 'ArrowUp':
        event.preventDefault()
        event.stopPropagation()
        onchange(Math.min(5, value + 0.5))
        break
    }
  }
</script>

<div
  class="star-rating"
  class:editable={!!onchange}
  class:adjusting
  bind:this={domContainer}
  style={`--star-size: ${size};`}
  role="slider"
  tabindex="0"
  aria-label={$t('music_rating')}
  aria-valuemin={0}
  aria-valuemax={5}
  aria-valuenow={value}
  onmousemove={handleMouseMove}
  onmouseleave={handleMouseLeave}
  onclick={handleClick}
  oncontextmenu={handleContextMenu}
  onkeydown={handleKeyDown}
  ontouchstart={handleTouchStart}
  ontouchmove={handleTouchMove}
  ontouchend={handleTouchEnd}
  ontouchcancel={handleTouchCancel}
>
  <div class="stars-wrap">
    <div class="stars-row bg">
      {#each Array(5) as _, index (index)}
        <svg class="star" viewBox="0 0 24 24"><use xlink:href="#icon-star" /></svg>
      {/each}
    </div>
    <div class="stars-row fg" style={`width: ${fillPercent};`}>
      {#each Array(5) as _, index (index)}
        <svg class="star" viewBox="0 0 24 24"><use xlink:href="#icon-star" /></svg>
      {/each}
    </div>
  </div>
</div>

{#if adjusting}
  <Portal>
    <div class="rating-magnifier" style={`left:${magLeft}px; top:${magTop}px;`} role="presentation">
      <div class="mag-stars">
        <div class="mag-row bg">
          {#each Array(5) as _, index (index)}
            <svg viewBox="0 0 24 24"><use xlink:href="#icon-star" /></svg>
          {/each}
        </div>
        <div class="mag-row fg" style={`width:${adjustFillPercent};`}>
          {#each Array(5) as _, index (index)}
            <svg viewBox="0 0 24 24"><use xlink:href="#icon-star" /></svg>
          {/each}
        </div>
        <div class="mag-marker" style={`left:${adjustFillPercent};`}></div>
      </div>
      <span class="mag-value">{adjustValue > 0 ? `${adjustValue} 星` : '松手清除评分'}</span>
    </div>
  </Portal>
{/if}

<style lang="less">
  .star-rating {
    position: relative;
    display: inline-block;
    flex: none;
    --star-gap: 2px;
    line-height: 0;
    vertical-align: middle;
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }

  .editable {
    cursor: pointer;
  }

  .stars-wrap {
    position: relative;
  }

  @media (pointer: coarse) {
    .star-rating {
      padding: 8px 0;
      margin: -8px 0;
      touch-action: none;
    }
  }

  .stars-row {
    display: flex;
    flex-flow: row nowrap;
    gap: var(--star-gap);
    width: max-content;
  }

  .star {
    flex: none;
    width: var(--star-size);
    height: var(--star-size);
  }

  .bg {
    color: var(--color-400);
    opacity: 0.45;
  }

  .fg {
    position: absolute;
    top: 0;
    left: 0;
    height: 100%;
    overflow: hidden;
    color: #f6b73c;
    pointer-events: none;
  }

  .rating-magnifier {
    position: fixed;
    z-index: 1300;
    display: flex;
    flex-direction: column;
    gap: 5px;
    align-items: center;
    padding: 10px 12px 7px;
    pointer-events: none;
    background: rgb(20 17 13 / 94%);
    border: 1px solid rgb(255 255 255 / 14%);
    border-radius: 14px;
    box-shadow:
      0 12px 32px rgb(0 0 0 / 45%),
      0 0 0 1px rgb(255 255 255 / 5%) inset;
    transform: translateX(-50%);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
    animation: mag-in 0.14s ease both;
  }
  .mag-stars {
    position: relative;
  }
  .mag-row {
    display: flex;
    flex-flow: row nowrap;
    gap: 4px;
    width: max-content;

    svg {
      flex: none;
      width: 30px;
      height: 30px;
    }
  }
  .mag-row.bg {
    color: rgb(255 255 255 / 22%);
    opacity: 1;
  }
  .mag-row.fg {
    position: absolute;
    top: 0;
    left: 0;
    height: 100%;
    overflow: hidden;
    color: #f6b73c;
    pointer-events: none;
  }
  .mag-marker {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    pointer-events: none;
    background: #fff;
    border-radius: 1px;
    box-shadow: 0 0 6px rgb(255 255 255 / 80%);
    transform: translateX(-50%);
  }
  .mag-value {
    font-size: 11px;
    line-height: 1.2;
    color: rgb(255 255 255 / 68%);
    letter-spacing: 0.02em;
  }
  @keyframes mag-in {
    from {
      opacity: 0;
      transform: translate(-50%, 4px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0) scale(1);
    }
  }
</style>
