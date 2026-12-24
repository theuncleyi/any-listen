<script lang="ts">
  import { t } from '@/plugins/i18n'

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

  const displayValue = $derived(hoverValue ?? value)
  const fillPercent = $derived(`${(Math.min(5, Math.max(0, displayValue)) / 5) * 100}%`)

  const computeValue = (event: { clientX: number }) => {
    if (!domContainer) return 0
    const rect = domContainer.getBoundingClientRect()
    if (!rect.width) return 0
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    return Math.max(0.5, Math.ceil(ratio * 10) / 2)
  }

  const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches

  const handleMouseMove = (event: MouseEvent) => {
    if (!onchange || isCoarsePointer()) return
    hoverValue = computeValue(event)
  }

  const handleMouseLeave = () => {
    hoverValue = null
  }

  let lastTouchTime = 0
  const handleTouchStart = (event: TouchEvent) => {
    if (!onchange || event.touches.length !== 1) return
    hoverValue = computeValue(event.touches[0])
  }
  const handleTouchMove = (event: TouchEvent) => {
    if (!onchange || event.touches.length !== 1) return
    hoverValue = computeValue(event.touches[0])
  }
  const handleTouchEnd = () => {
    if (!onchange || hoverValue == null) return
    lastTouchTime = performance.now()
    const next = hoverValue
    hoverValue = null
    // 触屏上重复点同一档保持原值，避免点两下把评分清掉；清除评分改为长按
    if (next === value) return
    onchange(next)
  }
  const handleTouchCancel = () => {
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
    const next = computeValue(event)
    hoverValue = null
    if (isCoarsePointer() && next === value) return
    onchange(next === value ? 0 : next)
  }

  const handleContextMenu = (event: MouseEvent) => {
    if (!onchange || !isCoarsePointer()) return
    event.preventDefault()
    event.stopPropagation()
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

<style lang="less">
  .star-rating {
    position: relative;
    display: inline-block;
    flex: none;
    --star-gap: 2px;
    line-height: 0;
    vertical-align: middle;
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
</style>
