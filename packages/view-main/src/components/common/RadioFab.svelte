<script lang="ts">
  import { onMount } from 'svelte'

  import { useShowLogin } from '@/modules/app/reactive.svelte'
  import { playing } from '@/modules/player/reactive.svelte'
  import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
  import { openRadioPage, startRadio } from '@/modules/radio/actions'
  import { radioState } from '@/modules/radio/state.svelte'
  import { t } from '@/plugins/i18n'

  const SIZE = 56
  const EDGE = 6
  const STORAGE_KEY = 'radioFabPos'
  const DRAG_THRESHOLD = 6

  const showLogin = useShowLogin()

  let x = $state(0)
  let y = $state(0)
  let ready = $state(false)
  let dragging = $state(false)

  let pointerId: number | null = null
  let moved = false
  let startX = 0
  let startY = 0
  let originX = 0
  let originY = 0

  const clamp = (nx: number, ny: number) => {
    const maxX = Math.max(EDGE, window.innerWidth - SIZE - EDGE)
    const maxY = Math.max(EDGE, window.innerHeight - SIZE - EDGE)
    return {
      x: Math.min(Math.max(EDGE, nx), maxX),
      y: Math.min(Math.max(EDGE, ny), maxY),
    }
  }

  const loadPosition = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const pos = JSON.parse(raw) as { x?: unknown; y?: unknown }
        if (typeof pos.x === 'number' && typeof pos.y === 'number') return clamp(pos.x, pos.y)
      }
    } catch {}
    return clamp(window.innerWidth - SIZE - 14, Math.round(window.innerHeight * 0.6))
  }

  onMount(() => {
    const pos = loadPosition()
    x = pos.x
    y = pos.y
    ready = true
    const handleResize = () => {
      const next = clamp(x, y)
      x = next.x
      y = next.y
    }
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
    }
  })

  const openRadio = () => {
    console.log('[radio] fab click', { active: radioState.active })
    if (radioState.active) openRadioPage()
    else void startRadio()
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    pointerId = event.pointerId
    startX = event.clientX
    startY = event.clientY
    originX = x
    originY = y
    moved = false
    dragging = true
    try {
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    } catch {}
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== pointerId) return
    const dx = event.clientX - startX
    const dy = event.clientY - startY
    if (!moved && Math.sqrt(dx * dx + dy * dy) < DRAG_THRESHOLD) return
    moved = true
    const next = clamp(originX + dx, originY + dy)
    x = next.x
    y = next.y
  }

  const handlePointerUp = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== pointerId) return
    dragging = false
    pointerId = null
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {}
    if (moved) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ x, y }))
      } catch {}
      return
    }
    openRadio()
  }

  const handlePointerCancel = () => {
    dragging = false
    pointerId = null
    moved = false
  }

  const handleClick = (event: MouseEvent) => {
    // 键盘触发（Enter/Space）不会经过指针抬起，这里单独处理
    if (event.detail === 0) openRadio()
  }

  const isSpinning = $derived(radioState.active && $playing)
  const showFab = $derived(ready && !showLogin.showLogin && !$isShowPlayDetail && !radioState.open)
</script>

{#if showFab}
  <button
    type="button"
    class="radio-fab"
    class:dragging
    class:active={radioState.active}
    class:spinning={isSpinning}
    style={`left: ${x}px; top: ${y}px;`}
    aria-label={$t('radio__title')}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerCancel}
    onclick={handleClick}
    oncontextmenu={(event) => event.preventDefault()}
  >
    <span class="disc" aria-hidden="true">
      <span class="label">
        <span class="hole"></span>
      </span>
    </span>
    {#if radioState.active}
      <span class="pulse" class:paused={!isSpinning} aria-hidden="true"></span>
    {/if}
  </button>
{/if}

<style lang="less">
  .radio-fab {
    position: fixed;
    z-index: 8;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    padding: 0;
    margin: 0;
    cursor: pointer;
    touch-action: none;
    user-select: none;
    background: transparent;
    border: none;
    -webkit-touch-callout: none;
    transition: transform 0.16s ease;

    &.dragging {
      cursor: grabbing;
      transition: none;
      transform: scale(1.08);

      .disc {
        animation-play-state: paused;
      }
    }
    &:not(.dragging):active {
      transform: scale(0.94);
    }
    @media (hover: hover) and (pointer: fine) {
      &:hover:not(.dragging) {
        transform: scale(1.06);
      }
    }
  }

  .disc {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background:
      repeating-radial-gradient(circle at 50% 50%, rgb(255 255 255 / 0%) 0 2px, rgb(25 35 90 / 9%) 2px 3.5px),
      conic-gradient(
        from 20deg,
        #eef0ff 0deg,
        #b9c2f7 50deg,
        #fbfcff 110deg,
        #aeb8f5 170deg,
        #eff1ff 230deg,
        #c3cbf8 290deg,
        #eef0ff 360deg
      );
    box-shadow:
      0 6px 16px rgb(28 38 110 / 34%),
      0 2px 5px rgb(0 0 0 / 16%),
      inset 0 0 0 1px rgb(255 255 255 / 60%);
  }
  .spinning .disc {
    animation: radio-fab-spin 5.5s linear infinite;
  }
  @keyframes radio-fab-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  .label {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 23px;
    height: 23px;
    background: linear-gradient(140deg, var(--color-primary-dark-100), var(--color-primary) 55%, #8a8ff2);
    border: 1.5px solid rgb(255 255 255 / 75%);
    border-radius: 50%;
    box-shadow: 0 1px 3px rgb(20 30 90 / 30%);
  }
  .hole {
    width: 8px;
    height: 8px;
    background: #f5f6ff;
    border: 1.5px solid rgb(29 39 110 / 45%);
    border-radius: 50%;
  }

  .pulse {
    position: absolute;
    inset: -4px;
    pointer-events: none;
    border: 2px solid var(--color-primary);
    border-radius: 50%;
    animation: radio-fab-pulse 2.2s ease-out infinite;

    &.paused {
      opacity: 0.35;
      animation: none;
    }
  }
  @keyframes radio-fab-pulse {
    0% {
      opacity: 0.65;
      transform: scale(0.95);
    }
    100% {
      opacity: 0;
      transform: scale(1.3);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinning .disc {
      animation: none;
    }
    .pulse {
      display: none;
    }
  }
</style>
