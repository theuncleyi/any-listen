// 播放详情手势：从顶部/专辑区域向下拖拽收起 + 左右滑快进/快退 15 秒
import { fromStore } from 'svelte/store'

import { seekTo } from '@/modules/player/actions'
import { playerState } from '@/modules/player/store/state'
import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
import { setShowPlayDetail } from '@/modules/playDetail/store/action'

export const usePlayDetailDrag = () => {
  const showStore = fromStore(isShowPlayDetail)
  let domContainer = $state<HTMLElement | null>(null)

  let dragTracking = false
  let dragActive = false
  let dragStartY = 0
  let dragStartX = 0
  let dragDy = 0
  let dragLastY = 0
  let dragLastTime = 0
  let dragVelocity = 0
  let hSwipeTracking = false
  let hSwipeDx = 0

  const handleDetailTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('button, a, input, textarea')) return
    if (!target.closest('.header, .left-info')) return
    const touch = event.touches[0]
    dragStartX = touch.clientX
    dragStartY = touch.clientY
    dragLastY = touch.clientY
    dragLastTime = performance.now()
    dragVelocity = 0
    dragDy = 0
    dragActive = false
    dragTracking = true
    hSwipeTracking = false
    hSwipeDx = 0
  }

  const handleDetailTouchMove = (event: TouchEvent) => {
    if (!dragTracking || event.touches.length !== 1 || !domContainer) return
    const touch = event.touches[0]
    const dy = touch.clientY - dragStartY
    const dx = touch.clientX - dragStartX
    if (!dragActive) {
      if (!hSwipeTracking && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.25) hSwipeTracking = true
      if (hSwipeTracking) {
        hSwipeDx = dx
        return
      }
      if (dy < 8 || dy < Math.abs(dx)) return
      dragActive = true
      domContainer.style.transition = 'none'
    }
    if (event.cancelable) event.preventDefault()
    const now = performance.now()
    const dt = now - dragLastTime
    if (dt > 0) dragVelocity = (touch.clientY - dragLastY) / dt
    dragLastY = touch.clientY
    dragLastTime = now
    dragDy = Math.max(0, dy)
    domContainer.style.transform = `translateY(${dragDy}px)`
  }

  const handleDetailTouchEnd = () => {
    if (!dragTracking) return
    dragTracking = false
    if (hSwipeTracking) {
      hSwipeTracking = false
      const dx = hSwipeDx
      hSwipeDx = 0
      // 左右滑快进 / 快退 15 秒
      if (Math.abs(dx) > 50) {
        const { nowPlayTime, maxPlayTime } = playerState.progress
        const target = nowPlayTime + (dx < 0 ? 15 : -15)
        seekTo(maxPlayTime ? Math.min(Math.max(0, maxPlayTime - 0.2), Math.max(0, target)) : Math.max(0, target))
      }
      return
    }
    if (!dragActive || !domContainer) return
    dragActive = false
    const el = domContainer
    const shouldClose = dragDy > 90 || (dragVelocity > 0.5 && dragDy > 40)
    if (shouldClose) {
      // 清掉内联过渡，交给 out:fly 从当前位置继续缓动滑出
      el.style.transition = ''
      setShowPlayDetail(false)
    } else {
      el.style.transition = 'transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1)'
      el.style.transform = 'translateY(0px)'
      el.addEventListener(
        'transitionend',
        () => {
          el.style.transition = ''
          el.style.transform = ''
        },
        { once: true }
      )
    }
  }

  // Svelte 的 ontouchmove 是 passive，preventDefault 无效，会带着底层页面一起滚动；这里用非 passive 监听
  $effect(() => {
    const el = domContainer
    if (!el || !showStore.current) return
    el.addEventListener('touchmove', handleDetailTouchMove, { passive: false })
    return () => {
      el.removeEventListener('touchmove', handleDetailTouchMove)
    }
  })

  return {
    get domContainer() {
      return domContainer
    },
    set domContainer(el: HTMLElement | null) {
      domContainer = el
    },
    handleDetailTouchStart,
    handleDetailTouchEnd,
  }
}
