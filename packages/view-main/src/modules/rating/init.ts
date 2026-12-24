import { onConnected } from '@/modules/app/shared'

import { loadMusicRatings } from './actions'

export const initRating = () => {
  let connected = false
  onConnected(() => {
    connected = true
    void loadMusicRatings()
  })
  const refresh = () => {
    if (!connected) return
    void loadMusicRatings()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh()
  })
  window.addEventListener('focus', refresh)
}
