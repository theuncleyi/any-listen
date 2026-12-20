import { onRelease } from '@/modules/app/shared'
import {
  getErrorCode,
  getSrc,
  isAudioPaused,
  onCanplay,
  onEmptied,
  onEnded,
  onError,
  onLoadeddata,
  onLoadstart,
  onPause,
  onPlaying,
  onWaiting,
  setPlay,
} from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'

import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'
import { playerState } from '../store/state'

let unregistered = createUnsubscriptionSet()
export const initPlayerEvent = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    let resumeTimers: number[] = []
    const clearResumeTimers = () => {
      for (const id of resumeTimers) clearTimeout(id)
      resumeTimers = []
    }
    // iOS 锁屏/切后台时音频若被系统暂停（状态仍是“想播放”），尝试恢复播放
    const tryResumePlayback = () => {
      if (!playerState.playing || playerState.isPlayedStop) return
      if (!getSrc() || !isAudioPaused()) return
      console.log('try resume playback')
      setPlay()
    }
    const tryResumeBackgroundPlayback = () => {
      if (!document.hidden) return
      tryResumePlayback()
    }
    const scheduleBackgroundResume = () => {
      if (!document.hidden || !playerState.playing) return
      clearResumeTimers()
      for (const delay of [0, 250, 800, 1800]) {
        resumeTimers.push(
          window.setTimeout(() => {
            tryResumeBackgroundPlayback()
          }, delay)
        )
      }
    }
    const handleVisibilityChange = () => {
      if (document.hidden) scheduleBackgroundResume()
      else {
        clearResumeTimers()
        // 回到前台时若仍处于“想播放”但被系统暂停（如 iOS 锁屏/切后台后音频被打断），尝试恢复播放
        tryResumePlayback()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    // iOS Safari 要求 play() 必须在用户手势回调里调用；点电台/切歌后要等异步解析 URL（可能数秒），
    // 手势窗口已失效 → play() 被拒、音频永远不响。这里在全局触摸/点击里兜底：
    // 若状态是「想播放」但音频处于暂停，则借这次手势同步 setPlay()
    const handleGestureResume = () => {
      if (document.hidden) return
      tryResumePlayback()
    }
    document.addEventListener('touchend', handleGestureResume, { capture: true, passive: true })
    document.addEventListener('click', handleGestureResume, { capture: true, passive: true })
    unregistered.register((unregistered) => {
      unregistered.add(() => {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
        document.removeEventListener('touchend', handleGestureResume, { capture: true })
        document.removeEventListener('click', handleGestureResume, { capture: true })
        clearResumeTimers()
      })
      unregistered.add(
        onPlaying(() => {
          console.log('onPlaying')
          playerEvent.playerPlaying()
          playerEvent.play()
        })
      )
      unregistered.add(
        onPause(() => {
          console.log('onPause')
          playerEvent.playerPause()
          playerEvent.pause()
          if (document.hidden && playerState.playing) scheduleBackgroundResume()
        })
      )
      unregistered.add(
        onEnded(() => {
          console.log('onEnded')
          playerEvent.playerEnded()
          // playerEvent.pause()
        })
      )
      unregistered.add(
        onError(() => {
          console.log('onError')
          const errorCode = getErrorCode()
          playerEvent.error(errorCode)
          playerEvent.playerError(errorCode)
        })
      )
      unregistered.add(
        onLoadeddata(() => {
          console.log('onLoadeddata')
          playerEvent.playerLoadeddata()
        })
      )
      unregistered.add(
        onLoadstart(() => {
          console.log('onLoadstart')
          playerEvent.playerLoadstart()
        })
      )
      unregistered.add(
        onCanplay(() => {
          console.log('onCanplay')
          playerEvent.playerCanplay()
        })
      )
      unregistered.add(
        onEmptied(() => {
          console.log('onEmptied')
          playerEvent.playerEmptied()
          // playerEvent.stop()
        })
      )
      unregistered.add(
        onWaiting(() => {
          console.log('onWaiting')
          playerEvent.pause()
          playerEvent.playerWaiting()
        })
      )
    })
  })
}
