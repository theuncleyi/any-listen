const LONG_PRESS_DELAY = 500

export const initTouchContextMenu = () => {
  let timer: number | null = null
  let startX = 0
  let startY = 0
  let target: EventTarget | null = null
  let triggered = false
  let clickBlocker: ((event: Event) => void) | null = null

  const removeClickBlocker = () => {
    if (!clickBlocker) return
    document.removeEventListener('click', clickBlocker, true)
    clickBlocker = null
  }

  const clear = () => {
    if (timer != null) {
      window.clearTimeout(timer)
      timer = null
    }
    target = null
    triggered = false
  }

  const handleTouchStart = (event: TouchEvent) => {
    clear()
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    target = event.target
    startX = touch.clientX
    startY = touch.clientY
    timer = window.setTimeout(() => {
      timer = null
      if (!target) return
      triggered = true
      const el = target as Element
      el.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: startX,
          clientY: startY,
          button: 2,
        })
      )
    }, LONG_PRESS_DELAY)
  }

  const handleTouchMove = (event: TouchEvent) => {
    if (!event.touches.length) return
    const touch = event.touches[0]
    if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) clear()
  }

  const handleTouchEnd = (event: TouchEvent) => {
    if (triggered) {
      event.preventDefault()
      removeClickBlocker()
      clickBlocker = (e: Event) => {
        e.stopPropagation()
        e.preventDefault()
      }
      document.addEventListener('click', clickBlocker, true)
      window.setTimeout(removeClickBlocker, 400)
    }
    clear()
  }

  document.addEventListener('touchstart', handleTouchStart, { passive: true })
  document.addEventListener('touchmove', handleTouchMove, { passive: true })
  document.addEventListener('touchend', handleTouchEnd, { passive: false })
  document.addEventListener('touchcancel', clear, { passive: true })
}
