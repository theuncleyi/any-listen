// 电台生命周期：启动/退出/切模式/刷新/退出心动/退出主题（从 actions.ts 拆出，行为不变）
import { play, stop } from '@/modules/player/actions'
import { playerState } from '@/modules/player/store/state'
import { updateSetting } from '@/modules/setting/store/action'
import { clearAudioPriming, primeAudioElement } from '@/plugins/player'

import { setHeartbeatLearningContext } from './feedback'
import { playRadioQueue } from './queue'
import { getPlayMethod, radioRuntime, sessionOnlineSingers, syncHeartbeatState } from './runtime'
import { resetSessionSignals } from './sessionSignals'
import { radioState, saveRadioMode, type RadioMode } from './state.svelte'
import type { RadioThemeKind } from './themes'

/** 切出电台 / 普通列表时清掉心动运行时状态（init.ts 调用） */
export const resetRadioRuntimeHeartbeat = () => {
  radioRuntime.heartbeatMode = false
  radioRuntime.heartbeatSongClue = null
  radioRuntime.heartbeatExtraClues = []
  radioRuntime.themeKind = null
  radioRuntime.themeKey = null
  setHeartbeatLearningContext('')
  radioState.heartbeatSong = null
  radioState.heartbeatClues = []
  radioState.theme = null
  radioState.skipPrompt = null
  radioRuntime.skipSingerCounts.clear()
  radioRuntime.skipPromptedSingers.clear()
}

export const startRadio = async (
  options: {
    heartbeat?: boolean
    heartbeatSong?: AnyListen.Music.MusicInfo
    heartbeatSongs?: AnyListen.Music.MusicInfo[]
    /** 曲风/场景/心情电台主题（与心动模式互斥） */
    theme?: { kind: RadioThemeKind; key: string }
  } = {}
) => {
  // 在用户点击的手势回调栈内同步激活 <audio> 元素（静音占位），解析完 URL 后即可自动播放，无需再点一次屏幕
  primeAudioElement()
  console.log('[radio] startRadio', {
    heartbeat: !!options.heartbeat,
    clue: options.heartbeatSong?.name,
    theme: options.theme,
  })
  const prevState = {
    active: radioState.active,
    open: radioState.open,
    heartbeat: radioState.heartbeat,
    heartbeatSong: radioState.heartbeatSong,
    heartbeatClues: radioState.heartbeatClues,
    mode: radioRuntime.heartbeatMode,
    clue: radioRuntime.heartbeatSongClue,
    extraClues: radioRuntime.heartbeatExtraClues,
    themeKind: radioRuntime.themeKind,
    themeKey: radioRuntime.themeKey,
    themeState: radioState.theme,
  }
  radioRuntime.heartbeatMode = !!options.heartbeat
  radioRuntime.themeKind = radioRuntime.heartbeatMode ? null : (options.theme?.kind ?? null)
  radioRuntime.themeKey = radioRuntime.heartbeatMode ? null : (options.theme?.key ?? null)
  const allClues = radioRuntime.heartbeatMode ? [options.heartbeatSong, ...(options.heartbeatSongs ?? [])].filter((c): c is AnyListen.Music.MusicInfo => !!c) : []
  radioRuntime.heartbeatSongClue = allClues[0] ?? null
  const seenClueIds = new Set<string>()
  if (radioRuntime.heartbeatSongClue) seenClueIds.add(radioRuntime.heartbeatSongClue.id)
  radioRuntime.heartbeatExtraClues = allClues.filter((clue) => {
    if (seenClueIds.has(clue.id)) return false
    seenClueIds.add(clue.id)
    return true
  }).slice(0, 4)
  resetSessionSignals()
  sessionOnlineSingers.clear()
  if (radioRuntime.prevPlayMethod == null) radioRuntime.prevPlayMethod = getPlayMethod()
  radioState.active = true
  radioState.open = true
  radioState.heartbeat = radioRuntime.heartbeatMode
  radioState.theme = radioRuntime.themeKind && radioRuntime.themeKey ? { kind: radioRuntime.themeKind, key: radioRuntime.themeKey } : null
  syncHeartbeatState()
  radioState.building = true
  radioState.lastDislike = null
  radioState.skipPrompt = null
  let ok = false
  // 并发/被取代保护：build 期间用户可能已经退出或又发起了新的 startRadio，
  // 旧调用结束时不能回滚新会话的状态，也不能提前把 building 清掉
  let myBuildSeq = -1
  try {
    const task = playRadioQueue()
    myBuildSeq = radioRuntime.radioBuildSeq
    ok = await task
  } catch (err) {
    console.warn('[radio] build queue failed', err)
  } finally {
    if (radioRuntime.radioBuildSeq === myBuildSeq) radioState.building = false
  }
  if (radioRuntime.radioBuildSeq !== myBuildSeq) return
  if (!ok) {
    clearAudioPriming()
    // 失败时恢复上一状态（比如电台本来在播，只是切换心动模式失败，不应把电台整个掐掉）
    radioRuntime.heartbeatMode = prevState.mode
    radioRuntime.heartbeatSongClue = prevState.clue
    radioRuntime.heartbeatExtraClues = prevState.extraClues
    radioRuntime.themeKind = prevState.themeKind
    radioRuntime.themeKey = prevState.themeKey
    setHeartbeatLearningContext('')
    radioState.active = prevState.active
    radioState.open = prevState.open
    radioState.heartbeat = prevState.heartbeat
    radioState.heartbeatSong = prevState.heartbeatSong
    radioState.heartbeatClues = prevState.heartbeatClues
    radioState.theme = prevState.themeState
  }
}

export const openRadioPage = () => {
  if (!radioState.active) return
  console.log('[radio] openRadioPage', { listId: playerState.playInfo.listId, hasInfo: !!playerState.playMusicInfo, stop: playerState.isPlayedStop })
  radioState.open = true
  const listId = String(playerState.playInfo.listId ?? '')
  if (!playerState.playMusicInfo || playerState.isPlayedStop || !listId.startsWith('radio_')) {
    // 电台队列已失效（切过别的列表/定时停止等），重新生成队列并播放
    radioState.building = true
    void playRadioQueue().finally(() => {
      radioState.building = false
    })
    return
  }
  // 电台仍激活但处于暂停或后台被系统打断的状态时，重新进入电台页即恢复播放
  if (!playerState.playing || !playerState.playerPlaying) play()
}

export const closeRadioPage = () => {
  radioState.open = false
}

export const exitRadio = () => {
  resetSessionSignals()
  // 退出电台 = 真正关闭：立即停止播放（收起是 RadioPage 的返回键，保持播放）
  stop()
  radioState.active = false
  radioState.open = false
  radioState.building = false
  radioState.heartbeat = false
  radioState.heartbeatSong = null
  radioState.heartbeatClues = []
  radioState.theme = null
  radioState.lastDislike = null
  radioRuntime.heartbeatMode = false
  radioRuntime.heartbeatSongClue = null
  radioRuntime.heartbeatExtraClues = []
  radioRuntime.themeKind = null
  radioRuntime.themeKey = null
  radioState.skipPrompt = null
  radioRuntime.skipSingerCounts.clear()
  radioRuntime.skipPromptedSingers.clear()
  setHeartbeatLearningContext('')
  if (radioRuntime.prevPlayMethod != null) {
    const method = radioRuntime.prevPlayMethod
    radioRuntime.prevPlayMethod = null
    if (getPlayMethod() !== method) void updateSetting({ 'player.togglePlayMethod': method })
  }
}

export const setRadioMode = async (mode: RadioMode) => {
  if (radioState.mode === mode) return
  saveRadioMode(mode)
  if (!radioState.active) return
  radioRuntime.heartbeatMode = false
  radioRuntime.heartbeatSongClue = null
  radioRuntime.heartbeatExtraClues = []
  radioRuntime.themeKind = null
  radioRuntime.themeKey = null
  setHeartbeatLearningContext('')
  radioState.heartbeat = false
  radioState.heartbeatSong = null
  radioState.heartbeatClues = []
  radioState.theme = null
  radioState.lastDislike = null
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

/** 换一批：按当前模式 / 心动线索重新生成一批歌 */
export const refreshRadioQueue = async () => {
  if (!radioState.active) return
  radioState.lastDislike = null
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

/** 退出心动模式，回到普通电台（私人推荐/随机按当前模式） */
export const exitHeartbeatMode = async () => {
  if (!radioState.heartbeat) return
  radioRuntime.heartbeatMode = false
  radioRuntime.heartbeatSongClue = null
  radioRuntime.heartbeatExtraClues = []
  setHeartbeatLearningContext('')
  radioState.heartbeat = false
  radioState.heartbeatSong = null
  radioState.heartbeatClues = []
  radioState.lastDislike = null
  if (!radioState.active) return
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

/** 退出曲风/场景/心情电台，回到普通电台 */
export const exitThemeRadio = async () => {
  if (!radioState.theme) return
  radioRuntime.themeKind = null
  radioRuntime.themeKey = null
  radioState.theme = null
  radioState.lastDislike = null
  if (!radioState.active) return
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}
