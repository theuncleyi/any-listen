import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'

import {
  checkReplenishRadioQueue,
  inferStyleFromSinger,
  onRadioFastSkip,
  prefetchUpcomingRadioAudio,
  resetRadioRuntimeHeartbeat,
  showRadioFeedbackHint,
  startRadio,
  warmupRadio,
} from './actions'
import { recordRadioBanditOutcome } from './bandit'
import { getSongStyle, recordRecentPlayed, recordSongOutcome } from './feedback'
import { recordRadioPlayed } from './timeline'
import { initSessionSignals } from './sessionSignals'
import { radioState } from './state.svelte'

let prefetchTimer: number | null = null
let warmupWaitTimer: number | null = null
let warmupLoopTimer: number | null = null
// App 启动预热：等播放器连接就绪后后台预热曲库缓存/探源/候选池，之后每 8 分钟刷新一次
const startWarmup = () => {
  let tries = 0
  warmupWaitTimer = window.setInterval(() => {
    tries++
    if (playerState.inited) {
      if (warmupWaitTimer != null) window.clearInterval(warmupWaitTimer)
      warmupWaitTimer = null
      void warmupRadio()
      warmupLoopTimer = window.setInterval(() => {
        if (!playerState.inited) return
        void warmupRadio()
      }, 8 * 60 * 1000)
    } else if (tries > 120 && warmupWaitTimer != null) {
      window.clearInterval(warmupWaitTimer)
      warmupWaitTimer = null
    }
  }, 1000)
}
export const initRadio = () => {
  startWarmup()
  // 听歌反馈闭环：记录每首歌实际播放了多久（完整听完→加权，几秒切走→降权）
  let lastTrack: AnyListen.Music.MusicInfo | null = null
  let lastProgress = 0
  let lastMaxTime = 0
  // 正常播放的进度走 progressChanged（setProgress 只在切歌/seek 时发），用前者才能拿到真实播放时长
  playerEvent.on('progressChanged', (progress) => {
    lastProgress = progress.nowPlayTime
    if (progress.maxPlayTime > 0) lastMaxTime = progress.maxPlayTime
  })
  // 用户切到别的列表/歌曲播放后，退出电台状态；电台内切歌时检查队列剩余并触发补给
  playerEvent.on('musicChanged', () => {
    // 结算上一首歌的听歌反馈；快跳的负反馈立刻作用到待播队列（同歌手歌移出）并提示
    let outcome: ReturnType<typeof recordSongOutcome> = 'ignored'
    if (lastTrack && lastMaxTime > 0 && lastProgress > 0) {
      outcome = recordSongOutcome(lastTrack, lastProgress, lastMaxTime)
    }
    if (
      lastTrack &&
      String(playerState.playInfo.listId ?? '').startsWith('radio_') &&
      (outcome === 'skip' || outcome === 'finished')
    ) {
      // 老虎机学习：完播=赢、快跳=输，更新风格（按时段）/ 歌手后验
      const playedStyle = getSongStyle(lastTrack) || inferStyleFromSinger(lastTrack.singer)
      recordRadioBanditOutcome(lastTrack, playedStyle, outcome)
      if (outcome === 'skip') {
        showRadioFeedbackHint(`已记下：跳过「${(lastTrack.name ?? '').slice(0, 12)}」，同类会变少`)
        onRadioFastSkip(lastTrack)
      } else {
        showRadioFeedbackHint(`已记下：完整听完「${lastTrack.singer || lastTrack.name}」，同类会更多`)
      }
    }
    lastTrack = playerState.playMusicInfo?.musicInfo ?? null
    lastProgress = 0
    lastMaxTime = 0
    // 近期已听保护：电台里放过的歌 24 小时内不再推荐
    if (lastTrack && String(playerState.playInfo.listId ?? '').startsWith('radio_')) {
      recordRecentPlayed(lastTrack)
      recordRadioPlayed(lastTrack)
      // 首首秒开：切歌后尽快把后面几首音频预热进 VPS 缓存（快切也不怕，预取已并行且不中止）
      if (prefetchTimer != null) window.clearTimeout(prefetchTimer)
      prefetchTimer = window.setTimeout(() => {
        prefetchTimer = null
        void prefetchUpcomingRadioAudio()
      }, 400)
    }
    // 玩家初始化时恢复上次曲目触发的 musicChanged 不是用户操作，不能据此关掉刚启动的电台
    if (!playerState.inited) return
    if (!radioState.active) return
    if (String(playerState.playInfo.listId ?? '').startsWith('radio_')) {
      checkReplenishRadioQueue()
      return
    }
    console.log('[radio] deactivate by musicChanged', playerState.playInfo.listId)
    radioState.active = false
    radioState.open = false
    radioState.building = false
    radioState.heartbeat = false
    radioState.heartbeatSong = null
    radioState.heartbeatClues = []
    resetRadioRuntimeHeartbeat()
  })
  // 放在后面注册：先让上面的监听更新 active 状态，再让会话信号记录逻辑判断
  initSessionSignals()
  // 手机端打开 App 默认自动进入电台（桌面端不触发；每次启动/登录后只尝试一次）
  playerEvent.on('inited', (inited) => {
    if (!inited || radioState.active) return
    let isMobile = false
    try {
      isMobile =
        /iPhone|iPod|Android/i.test(navigator.userAgent) ||
        (window.matchMedia('(max-width: 900px)').matches && navigator.maxTouchPoints > 0)
    } catch {}
    if (!isMobile) return
    window.setTimeout(() => {
      if (radioState.active || !playerState.inited) return
      console.log('[radio] auto enter on mobile open')
      void startRadio()
    }, 400)
  })
}
