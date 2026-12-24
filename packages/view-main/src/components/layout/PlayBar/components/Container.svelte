<script lang="ts">
  import type { Snippet } from 'svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'

  let {
    children,
    padding,
  }: {
    children: Snippet
    padding?: boolean
  } = $props()

  // 手机端：在播放条上向上滑动，展开完整播放器
  let touchStartY = 0
  let touchStartX = 0
  let swipedUp = false
  const handleTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) return
    touchStartY = event.touches[0].clientY
    touchStartX = event.touches[0].clientX
    swipedUp = false
  }
  const handleTouchMove = (event: TouchEvent) => {
    if (swipedUp || event.touches.length !== 1) return
    const dy = event.touches[0].clientY - touchStartY
    const dx = Math.abs(event.touches[0].clientX - touchStartX)
    if (dy < -42 && Math.abs(dy) > dx * 1.3) {
      swipedUp = true
      setShowPlayDetail(true)
    }
  }
  const handleTouchEnd = () => {
    swipedUp = false
  }
</script>

<div
  class="player"
  ontouchstart={handleTouchStart}
  ontouchmove={handleTouchMove}
  ontouchend={handleTouchEnd}
  ontouchcancel={handleTouchEnd}
>
  <div class="bg"></div>
  <div class="player-inner" class:padding>
    {@render children()}
  </div>
</div>

<style lang="less">
  .player {
    position: relative;
    // padding: 6px;
    z-index: 2;
    height: @height-player;
    // border-top: 3px solid var(--color-border);
    // display: flex;
    // flex-flow: row nowrap;
    // align-items: center;
    contain: size layout style;
    // box-shadow: 0 0 6px rgba(0, 0, 0, 0.12);
    // border-top-left-radius: 8px;
    // border-top-right-radius: 8px;
    // backdrop-filter: blur(4px);
    // * {
    //   box-sizing: border-box;
    // }

    // &:before {
    //   .mixin-after();
    //   left: 0;
    //   top: 0;
    //   width: 100%;
    //   height: 100%;
    //   box-shadow: 0 0 6px rgba(0, 0, 0, 0.12);
    //   border-top-left-radius: 8px;
    //   border-top-right-radius: 8px;
    //   // background-color: var(--color-main-background);
    //   // opacity: 0.9;
    //   z-index: -1;
    //   backdrop-filter: blur(4px);
    //   transition: @transition-normal;
    //   transition-property: opacity;
    // }
  }
  .bg {
    width: 100%;
    height: 100%;
    background:
      linear-gradient(180deg, color-mix(in srgb, var(--color-content-background) 92%, transparent), var(--color-content-background));
    border-top: 1px solid color-mix(in srgb, var(--color-primary) 16%, transparent);
    border-top-left-radius: 12px;
    border-top-right-radius: 12px;
    box-shadow: 0 0 6px var(--color-primary-dark-200-alpha-800);
    opacity: 0.8;
    // border-top: 1px solid var(--color-primary-light-300-alpha-800);
    // z-index: -1;
    backdrop-filter: blur(4px);
    transition: @transition-normal;
    transition-property: opacity;
  }
  .player-inner {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    width: 100%;
    height: 100%;
    contain: strict;
    transition: @transition-normal;
    transition-property: opacity;
    &.padding {
      padding-right: 10px;
    }
  }
</style>
