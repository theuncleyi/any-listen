import { showNotify } from '@/components/apis/notify'
import { pause } from '@/modules/player/actions'
import { setPlayedStop } from '@/modules/player/store/commit'
import { playerEvent } from '@/modules/player/store/event'
import { i18n } from '@/plugins/i18n'

import { sleepTimerState } from './state.svelte'

let timer: ReturnType<typeof setTimeout> | null = null
let inited = false

const clearTimer = () => {
  if (timer != null) {
    clearTimeout(timer)
    timer = null
  }
}

const resetState = () => {
  sleepTimerState.mode = 'off'
  sleepTimerState.minutes = 0
  sleepTimerState.endAt = 0
}

export const initSleepTimer = () => {
  if (inited) return
  inited = true
  playerEvent.on('playerEnded', () => {
    if (sleepTimerState.mode !== 'song') return
    clearTimer()
    resetState()
    // 标记播完停止，让后续自动切歌逻辑直接停下（不能再调用 pause()，它会清掉该标记）
    setPlayedStop(true)
    showNotify(i18n.t('sleep_timer__song_ended'), 4)
  })
}

export const setSleepTimerMinutes = (minutes: number) => {
  clearTimer()
  if (minutes <= 0) {
    resetState()
    return
  }
  sleepTimerState.mode = 'minutes'
  sleepTimerState.minutes = minutes
  sleepTimerState.endAt = Date.now() + minutes * 60000
  timer = setTimeout(() => {
    timer = null
    resetState()
    pause()
    showNotify(i18n.t('sleep_timer__ended'), 4)
  }, minutes * 60000)
  showNotify(i18n.t('sleep_timer__set_minutes', { n: minutes }), 3)
}

export const setSleepTimerAfterCurrentSong = () => {
  clearTimer()
  sleepTimerState.mode = 'song'
  sleepTimerState.minutes = 0
  sleepTimerState.endAt = 0
  showNotify(i18n.t('sleep_timer__set_song'), 3)
}

export const clearSleepTimer = () => {
  clearTimer()
  resetState()
}
