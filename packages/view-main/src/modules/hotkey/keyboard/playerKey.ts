import { skipNext, skipPrev, togglePlay } from '@/modules/player/actions'
import { MODAL_CLASSNAMES } from '@/shared/constants'

const DOUBLE_PRESS_INTERVAL = 400

const isInputTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tagName = target.tagName
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT'
}

let lastLeftTime = 0
let lastRightTime = 0

const handleKeyDown = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.repeat) return
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (isInputTarget(event.target)) return
  if (document.getElementById('root')?.classList.contains(MODAL_CLASSNAMES.modal)) return

  switch (event.code) {
    case 'Space':
      event.preventDefault()
      void togglePlay()
      break
    case 'ArrowLeft': {
      const now = Date.now()
      if (now - lastLeftTime <= DOUBLE_PRESS_INTERVAL) {
        lastLeftTime = 0
        event.preventDefault()
        void skipPrev()
      } else {
        lastLeftTime = now
      }
      break
    }
    case 'ArrowRight': {
      const now = Date.now()
      if (now - lastRightTime <= DOUBLE_PRESS_INTERVAL) {
        lastRightTime = 0
        event.preventDefault()
        void skipNext()
      } else {
        lastRightTime = now
      }
      break
    }
  }
}

export const registerPlayerKeyEvent = () => {
  document.addEventListener('keydown', handleKeyDown)
  return () => {
    document.removeEventListener('keydown', handleKeyDown)
  }
}
