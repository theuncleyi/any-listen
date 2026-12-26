// 跨端播放接力：定期上报本端播放状态（歌曲/进度/是否在播），并拉取其他端的会话，
// 供 UI 展示「另一台设备正在播放 · 继续听」。
import { onRelease } from '@/modules/app/shared'
import { onPlayerCreated } from '@/modules/player/shared'
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'
import { createUnsubscriptionSet } from '@/shared'
import { getPlaybackSessions, reportPlaybackSession } from '@/shared/ipc/sync'

import { handoffState } from './state.svelte'

const DEVICE_ID_STORAGE_KEY = 'anylisten-play-device-id'

const getDeviceId = (): string => {
  try {
    let id = localStorage.getItem(DEVICE_ID_STORAGE_KEY)
    if (!id) {
      id = Math.random().toString(36).slice(2, 10)
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, id)
    }
    return id
  } catch {
    return 'web'
  }
}

const getDeviceName = (): string => {
  const ua = navigator.userAgent
  if (/iPhone/i.test(ua)) return 'iPhone'
  if (/iPad/i.test(ua)) return 'iPad'
  if (/Android/i.test(ua)) return 'Android'
  if (/Macintosh/i.test(ua)) return 'Mac'
  if (/Windows/i.test(ua)) return 'Windows'
  return 'Web'
}

let lastReportAt = 0
let lastReportSignature = ''

const reportSession = (force = false) => {
  const info = playerState.playMusicInfo
  if (!info?.musicInfo?.id || !handoffState.myDeviceId) return
  const now = Date.now()
  if (!force && now - lastReportAt < 3500) return
  const playing = !!playerState.playing
  const signature = `${info.musicInfo.id}|${playing ? 1 : 0}|${info.listId ?? ''}`
  // 暂停时状态没变化就不重复上报，避免空转
  if (!force && !playing && signature === lastReportSignature) return
  lastReportAt = now
  lastReportSignature = signature
  void reportPlaybackSession({
    deviceId: handoffState.myDeviceId,
    deviceName: getDeviceName(),
    musicInfo: info.musicInfo,
    listId: info.listId ?? null,
    source: info.source,
    playing,
    progress: Math.round(playerState.progress.nowPlayTime),
    duration: Math.round(playerState.progress.maxPlayTime),
    updatedAt: now,
  }).catch(() => {})
}

const pollSessions = async () => {
  try {
    handoffState.sessions = await getPlaybackSessions()
  } catch {}
}

let unregistered = createUnsubscriptionSet()
export const initPlaybackHandoff = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    // 播放器重建时先清掉上一次注册的 interval / 监听，避免重复注册泄漏
    unregistered.clear()
    handoffState.myDeviceId = getDeviceId()
    unregistered.register((unregistered) => {
      const reportTimer = window.setInterval(() => {
        reportSession()
      }, 4000)
      const pollTimer = window.setInterval(() => {
        void pollSessions()
      }, 8000)
      const handleVisible = () => {
        if (document.hidden) return
        void pollSessions()
        reportSession(true)
      }
      window.addEventListener('focus', handleVisible)
      document.addEventListener('visibilitychange', handleVisible)
      unregistered.add(() => {
        window.clearInterval(reportTimer)
        window.clearInterval(pollTimer)
        window.removeEventListener('focus', handleVisible)
        document.removeEventListener('visibilitychange', handleVisible)
      })
      unregistered.add(
        playerEvent.on('playStatusChanged', () => {
          reportSession(true)
        })
      )
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          reportSession(true)
        })
      )
      reportSession(true)
      void pollSessions()
    })
  })
}
