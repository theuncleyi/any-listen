import { onRelease } from '@/modules/app/shared'
import { i18n } from '@/plugins/i18n'
import {
  forceAudioSessionPlayback,
  getAudioContext,
  getCurrentTime,
  getErrorCode,
  getOutputAnalyser,
  getSrc,
  isAudioPaused,
  isWebAudioRouted,
  resumeAudioContext,
  setCurrentTime,
  setResource,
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
    // 注意：切后台/被系统（来电、其他 App）打断时绝不要自动重试 play()：
    // 否则会不停抢 iOS 音频焦点——别的 App（如微信视频号）一播就被我们抢回去导致对方秒暂停，
    // 蓝牙断开重连后还会把音频路由/会话搞乱（时间轴在跑却没声音）。
    // 只在回到前台或用户触摸时恢复播放。
    const tryResumePlayback = () => {
      if (!playerState.playing || playerState.isPlayedStop) return
      // 切歌/取链接/缓冲中不要误恢复上一首
      if (playerState.statusText !== i18n.t('player__playing')) return
      if (!getSrc() || !isAudioPaused()) return
      console.log('try resume playback')
      setPlay()
    }
    const handleVisibilityChange = () => {
      if (document.hidden) return
      // 回到前台时重新声明 audioSession=playback（强制刷新，修复后台久了音频会话被重置成 ambient），
      // 并尝试恢复被系统暂停的播放/被挂起的 AudioContext
      forceAudioSessionPlayback()
      void resumeAudioContext()
      tryResumePlayback()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    // iOS Safari 要求 play() 必须在用户手势回调里调用；点电台/切歌后要等异步解析 URL（可能数秒），
    // 手势窗口已失效 → play() 被拒、音频永远不响。这里在全局触摸/点击里兜底：
    // 若状态是「想播放」但音频处于暂停，则借这次手势同步 setPlay()
    const handleGestureResume = () => {
      if (document.hidden) return
      // AudioContext 被系统挂起/打断（suspended / interrupted）后会导致无声音，手势内必须恢复；
      // 同时强制刷新 audioSession 类别，处理切后台/被其他 App 抢占后会话被打回 ambient 的情况
      forceAudioSessionPlayback()
      void resumeAudioContext()
      tryResumePlayback()
    }
    document.addEventListener('touchstart', handleGestureResume, { capture: true, passive: true })
    document.addEventListener('touchend', handleGestureResume, { capture: true, passive: true })
    document.addEventListener('click', handleGestureResume, { capture: true, passive: true })
    // 播放看门狗：① 时间轴超过 12 秒不动（流卡死）→ 软重载；② iOS 前台播放中但输出能量持续为零（路由丢失）→ 软重载
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    let stallLastTime = -1
    let stallSince = Date.now()
    let silentSamples = 0
    let lastSoftReloadAt = 0
    let recoveryAttempts = 0
    const softReload = (pos: number) => {
      if (Date.now() - lastSoftReloadAt < 20000) return
      const src = getSrc()
      if (!src) return
      lastSoftReloadAt = Date.now()
      console.warn('[player] soft reload to recover audio route')
      forceAudioSessionPlayback()
      setResource(src)
      setPlay()
      // setResource 会重置进度；部分浏览器在元数据加载前设置 currentTime 不生效，
      // 若发现回到了开头就在加载后补一次定位（只纠正「回到开头」，不干扰正常前进）
      const reapply = () => {
        if (!playerState.playing) return
        if (getCurrentTime() < pos - 1.5) {
          setCurrentTime(pos)
          setPlay()
        }
      }
      setCurrentTime(pos)
      window.setTimeout(reapply, 500)
      window.setTimeout(reapply, 1800)
    }
    // 自动恢复多次仍无声：弹出「重新连接音频」提示（手动兜底重建路由）
    const triggerRecovery = (pos: number) => {
      softReload(pos)
      recoveryAttempts++
      if (recoveryAttempts >= 2) {
        recoveryAttempts = 0
        window.dispatchEvent(new Event('anylisten-audio-stuck'))
      }
    }
    const forceReconnect = () => {
      forceAudioSessionPlayback()
      void resumeAudioContext()
      const ctx = getAudioContext()
      if (isWebAudioRouted() && ctx && ctx.state !== 'running') {
        // 音频元素已绑进 WebAudio 图时，重载媒体源救不了卡死的 AudioContext，只能整页重建
        void resumeAudioContext().then(() => {
          window.setTimeout(() => {
            if (ctx.state !== 'running') location.reload()
          }, 400)
        })
        return
      }
      const src = getSrc()
      if (!src) return
      lastSoftReloadAt = 0
      softReload(getCurrentTime())
    }
    window.addEventListener('anylisten-audio-reconnect', forceReconnect)
    // 音频路由恢复：蓝牙/耳机断连重连、切后台回来、系统打断后，
    // 音频元素可能还在「播放」但路由已经失效（没声音），强制重载一次重新协商路由
    const handleRouteChange = () => {
      forceAudioSessionPlayback()
      void resumeAudioContext()
      if (document.hidden || !playerState.playing || playerState.isPlayedStop) return
      window.setTimeout(() => {
        if (!playerState.playing || playerState.isPlayedStop) return
        void resumeAudioContext()
        softReload(getCurrentTime())
      }, 400)
    }
    try {
      navigator.mediaDevices?.addEventListener?.('devicechange', handleRouteChange)
    } catch {}
    const stallWatchdog = window.setInterval(() => {
      if (document.hidden || !playerState.playing || playerState.isPlayedStop) {
        stallSince = Date.now()
        stallLastTime = -1
        silentSamples = 0
        recoveryAttempts = 0
        return
      }
      if (isAudioPaused()) {
        // 音频元素被系统悄悄暂停（UI 仍是「播放中」）：前台借当前时机尝试恢复
        if (playerState.statusText === i18n.t('player__playing')) tryResumePlayback()
        stallSince = Date.now()
        stallLastTime = -1
        silentSamples = 0
        recoveryAttempts = 0
        return
      }
      // 只在「正常播放中」做卡死/静音检测：切歌取链、缓冲加载时时间轴不走是正常的，
      // 不能因此软重载（会打断正在连接的新歌）或误报无声提示
      if (playerState.statusText !== i18n.t('player__playing')) {
        stallSince = Date.now()
        stallLastTime = -1
        silentSamples = 0
        recoveryAttempts = 0
        return
      }
      const time = getCurrentTime()
      const advanced = Math.abs(time - stallLastTime) > 0.05
      if (advanced) {
        stallLastTime = time
        stallSince = Date.now()
      } else if (Date.now() - stallSince > 12000) {
        stallSince = Date.now()
        softReload(time)
      }
      // 时间轴没在走（缓冲/卡顿）时不做静音能量判定
      if (!advanced) {
        silentSamples = 0
        return
      }
      if (!isIOS || playerState.volume <= 0 || playerState.volumeMute) return
      // 只有音频真的被路由进 WebAudio 图时，AudioContext 的状态才影响出声。
      // 未路由时绝不能调用 getOutputAnalyser()：它会创建 MediaElementAudioSource，把音频元素
      // 永久绑进 AudioContext——系统打断（锁屏/来电/其他 App 出声等）后 context 卡在挂起状态，
      // 就会「元素在播、时间在走、却没声音」，且只有整页重启（重建 context）才能恢复
      if (!isWebAudioRouted()) return
      // AudioContext 状态检查：iOS 可能进入非标准 'interrupted'，只要不是 running 就没有声音
      const ctx = getAudioContext()
      if (ctx && ctx.state !== 'running') {
        void resumeAudioContext()
        silentSamples++
        if (silentSamples >= 3) {
          silentSamples = 0
          triggerRecovery(time)
        }
        return
      }
      // 静音能量检测（仅 WebAudio 路由 + AudioContext 正常运行时）
      if (ctx && ctx.state === 'running') {
        const analyser = getOutputAnalyser()
        if (analyser) {
          try {
            const buf = new Uint8Array(analyser.fftSize)
            analyser.getByteTimeDomainData(buf)
            let maxDev = 0
            for (let i = 0; i < buf.length; i++) {
              const dev = Math.abs((buf[i] ?? 128) - 128)
              if (dev > maxDev) maxDev = dev
            }
            if (maxDev < 2) silentSamples++
            else {
              silentSamples = 0
              recoveryAttempts = 0
              // 确认有声音了：通知无声提示自动消失
              window.dispatchEvent(new Event('anylisten-audio-ok'))
            }
            if (silentSamples >= 3) {
              silentSamples = 0
              triggerRecovery(time)
            }
          } catch {}
        }
      }
    }, 2500)
    unregistered.register((unregistered) => {
      unregistered.add(() => {
        window.clearInterval(stallWatchdog)
      })
      unregistered.add(() => {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
        document.removeEventListener('touchstart', handleGestureResume, { capture: true })
        document.removeEventListener('touchend', handleGestureResume, { capture: true })
        document.removeEventListener('click', handleGestureResume, { capture: true })
        window.removeEventListener('anylisten-audio-reconnect', forceReconnect)
        try {
          navigator.mediaDevices?.removeEventListener?.('devicechange', handleRouteChange)
        } catch {}
      })
      unregistered.add(
        onPlaying(() => {
          console.log('onPlaying')
          playerEvent.playerPlaying()
          playerEvent.play()
          window.dispatchEvent(new Event('anylisten-audio-ok'))
        })
      )
      unregistered.add(
        onPause(() => {
          console.log('onPause')
          playerEvent.playerPause()
          playerEvent.pause()
          if (
            !document.hidden &&
            playerState.playing &&
            // 只在「正常播放中被打断」时恢复；切歌/取链接/缓冲中（statusText 非 playing）不恢复旧音频
            playerState.statusText === i18n.t('player__playing')
          ) {
            // 前台被系统（如音频路由变化）暂停：短暂延迟后尝试恢复（只在前台，绝不后台抢音频焦点）
            window.setTimeout(() => {
              if (!document.hidden && playerState.statusText === i18n.t('player__playing')) tryResumePlayback()
            }, 150)
          }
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
