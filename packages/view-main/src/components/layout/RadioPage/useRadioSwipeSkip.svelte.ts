// 手机左右滑切歌（在封面/信息区，垂直滑动不拦截）
import { skipNext, skipPrev } from '@/modules/player/actions'

export const useRadioSwipeSkip = () => {
  let swipeDx = $state(0)
  let swiping = $state(false)
  let touchStart: { x: number; y: number; active: boolean } | null = null
  let swipeBlocked = false
  const onSwipeStart = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    touchStart = { x: touch.clientX, y: touch.clientY, active: false }
    swipeBlocked = false
    swiping = false
    swipeDx = 0
  }
  const onSwipeMove = (event: TouchEvent) => {
    if (!touchStart || swipeBlocked) return
    const touch = event.touches[0]
    if (!touch) return
    const dx = touch.clientX - touchStart.x
    const dy = touch.clientY - touchStart.y
    if (!touchStart.active) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      if (Math.abs(dx) <= Math.abs(dy) * 1.2) {
        swipeBlocked = true
        return
      }
      touchStart.active = true
      swiping = true
    }
    swipeDx = Math.max(-130, Math.min(130, dx))
  }
  const onSwipeEnd = () => {
    if (!touchStart) return
    const wasActive = touchStart.active
    const dx = swipeDx
    touchStart = null
    swiping = false
    swipeDx = 0
    if (wasActive && Math.abs(dx) > 66) {
      if (dx < 0) void skipNext()
      else void skipPrev()
    }
  }
  return {
    get swipeDx() {
      return swipeDx
    },
    get swiping() {
      return swiping
    },
    onSwipeStart,
    onSwipeMove,
    onSwipeEnd,
  }
}
