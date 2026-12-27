import { get } from 'svelte/store'

import { LIST_IDS } from '@any-listen/common/constants'
import { createPlayMusicInfoList } from '@any-listen/common/tools'

import { showNotify } from '@/components/apis/notify'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { play, skipNext, stop } from '@/modules/player/actions'
import { clearAudioPriming, primeAudioElement } from '@/plugins/player'
import { addPlayListMusic, playList, removePlayListMusic } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'
import { search } from '@/modules/resource/search/music/actions'
import { updateSetting } from '@/modules/setting/store/action'
import { i18n } from '@/plugins/i18n'

import {
  getAdaptiveMmrLambda,
  getSingerFeedbackMultiplier,
  getSongStyle,
  bumpStyleFeedback,
  recordHeartbeatDislike,
  recordSingerCoPenalty,
  revertHeartbeatDislike,
  setHeartbeatLearningContext,
  syncFeedbackWithCloud,
} from './feedback'
import { recordStyleBandit } from './bandit'
import { removeDiscoveredThemeArtist } from './themeArtistPool'
import { loadCandidatePool, loadLocalCandidatePool, saveCandidatePool } from './candidatePool'
import { mmrOrder } from './similarity'
import { getExtensionConfigValues } from '@/shared/ipc/extension'
import { ensureRadioSourceProbe } from './platformHealth'
import { ignoreNextFastSkip, resetSessionSignals } from './sessionSignals'
import {
  addSoftSignal,
  appendDislikeLog,
  getVersionKey,
  isSingerTempMuted,
  muteSingerTemp,
  removeSoftSignal,
  unmuteSingers,
} from './softReduce'
import { getMoodLabel, getSceneLabel, getStyleLabel, type RadioThemeKind } from './themes'
import {
  radioState,
  saveRadioMode,
  type RadioDislikeReason,
  type RadioLastDislike,
  type RadioMode,
  type RadioReason,
} from './state.svelte'
import {
  getActiveHeartbeatClues,
  getPlayMethod,
  heartbeatContextKey,
  radioRuntime,
  rememberQuerySinger,
  sessionOnlineSingers,
  syncHeartbeatState,
  themeContextKey,
  themeIdOf,
} from './runtime'
import {
  inferStyleFromSinger,
  interleaveOrderedStreams,
  isSameSinger,
  isSameTitleNorm,
  normalizeSingerKey,
  normalizeSingerParts,
  normalizeTag,
  normalizeTitle,
  pickRandom,
  splitSingers,
  weightShuffleOrder,
} from './queueRules'
export { inferStyleFromSinger }
import { collectRadioDataCached, type RadioData } from './radioData'
import {
  getRadioMusicSearchSources,
  isUsableOnlineSong,
  SEARCH_TASK_WAIT,
  searchOnlineSongs,
  waitWithFallback,
} from './songSearch'
import {
  applyFolderStyleOverridesFromCloud,
  buildSearchQueries,
  computeTasteStyleWeights,
  detectSongLang,
  getSongLang,
  inferStyleFromFolder,
  markStyleRejected,
  pickExploreArtistFrom,
  resolveClueFolder,
  styleRejectUntil,
} from './tasteQueries'
export { getFolderStyleOverrides, setFolderStyleOverrides } from './tasteQueries'
import {
  isSongPreflightCached,
  isSongPreflightOk,
  loadPreflightCloud,
  preflightMusicUrl,
  warmPoolPreflight,
} from './preflight'
import { buildWeights } from './weights'
import { checkReplenishRadioQueue, collectStreamPools, playRadioQueue, showRadioFeedbackHint } from './queue'
export {
  checkReplenishRadioQueue,
  getRadioQueueHistory,
  prefetchUpcomingRadioAudio,
  requestMoreRadioSongs,
  showRadioFeedbackHint,
  type RadioHistoryEntry,
} from './queue'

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
  skipSingerCounts.clear()
  skipPromptedSingers.clear()
}

/** 快跳负反馈即时作用于待播队列：把待播里同歌手的歌移出（最多 3 首），空位交给补给 */
// ---- 同会话连续快跳同一歌手 2 首 → 主动询问「以后少推这个歌手？」----
const skipSingerCounts = new Map<string, number>()
const skipPromptedSingers = new Set<string>()
const trackSkipPrompt = (skipped: AnyListen.Music.MusicInfo) => {
  for (const raw of splitSingers(skipped.singer ?? '')) {
    const key = normalizeTag(raw)
    if (!key || isSingerTempMuted(raw)) continue
    const count = (skipSingerCounts.get(key) ?? 0) + 1
    skipSingerCounts.set(key, count)
    if (count >= 2 && !skipPromptedSingers.has(key)) {
      skipPromptedSingers.add(key)
      radioState.skipPrompt = { singer: raw, count }
      break
    }
  }
}
export const dismissSkipPrompt = () => {
  radioState.skipPrompt = null
}
/** 采纳「以后少推这个歌手」：用户已跳过，不依赖当前歌曲，直接写歌手软降权并清待播 */
export const applySkipPrompt = async (): Promise<boolean> => {
  const prompt = radioState.skipPrompt
  if (!prompt) return false
  radioState.skipPrompt = null
  const singer = prompt.singer
  await addSoftSignal('singer', { singer })
  removeDiscoveredThemeArtist(singer)
  void applySingerCoPenalty(singer, 0.7)
  const themeCtx = themeContextKey()
  if (themeCtx) recordHeartbeatDislike(themeCtx, { singer })
  const curIdx = playerState.playInfo.index
  const ids: string[] = []
  for (let i = curIdx + 1; i < playerState.playList.length; i++) {
    const item = playerState.playList[i]
    if (!item || item.playLater) continue
    if (isSameSinger(item.musicInfo.singer ?? '', singer)) ids.push(item.itemId)
  }
  if (ids.length) await removePlayListMusic(ids).catch(() => {})
  appendDislikeLog({ at: Date.now(), kind: 'singer', reason: '连续跳过', name: '', singer, ...(ids.length ? { removed: ids.length } : {}) })
  showRadioFeedbackHint(`已记下：少推 ${singer} 的歌`)
  return true
}

export const onRadioFastSkip = (skipped: AnyListen.Music.MusicInfo) => {
  if (!radioState.active) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  trackSkipPrompt(skipped)
  const curIdx = playerState.playInfo.index
  const singer = skipped.singer ?? ''
  if (!singer) return
  let count = 0
  const ids = playerState.playList
    .filter((item, idx) => {
      if (idx <= curIdx || item.playLater) return false
      if (!isSameSinger(item.musicInfo.singer ?? '', singer)) return false
      count++
      return count <= 3
    })
    .map((m) => m.itemId)
  if (!ids.length) return
  void removePlayListMusic(ids)
    .then(() => {
      console.log('[radio] skip feedback: removed upcoming same-singer', ids.length)
      checkReplenishRadioQueue()
    })
    .catch(() => {})
}
export interface TasteSnapshot {
  styles: Array<{ key: string; share: number }>
  topSingers: Array<{ name: string; count: number }>
}
/** 口味画像快照：曲风占比 + 常听歌手（口味画像弹窗用） */
export const getTasteSnapshot = async (): Promise<TasteSnapshot> => {
  try {
    const data = await collectRadioDataCached()
    const weights = computeTasteStyleWeights(data)
    const styles = Array.from(weights.entries())
      .map(([key, share]) => ({ key, share: Math.round(share * 100) }))
      .sort((a, b) => b.share - a.share)
    const topSingers = data.statsSingers.slice(0, 8).map((entry) => ({ name: entry.name, count: entry.count }))
    return { styles, topSingers }
  } catch {
    return { styles: [], topSingers: [] }
  }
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
  try {
    ok = await playRadioQueue()
  } catch (err) {
    console.warn('[radio] build queue failed', err)
  } finally {
    radioState.building = false
  }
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
  skipSingerCounts.clear()
  skipPromptedSingers.clear()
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

/** 歌手负反馈连坐：找出与目标歌手同文件夹/同专辑/合唱的相近歌手，一起小幅降权 */
const applySingerCoPenalty = async (
  singer: string,
  weight = 1
): Promise<{ singers: string[]; delta: number } | null> => {
  try {
    const data = await collectRadioDataCached()
    const targetNorms = new Set(splitSingers(singer).map(normalizeTag).filter(Boolean))
    if (!targetNorms.size) return null
    const targets = new Map<string, number>()
    const addTarget = (name: string, score: number) => {
      const norm = normalizeTag(name)
      if (!norm || targetNorms.has(norm)) return
      targets.set(name, (targets.get(name) ?? 0) + score)
    }
    const folders = new Set<string>()
    const albums = new Set<string>()
    for (const song of data.allSongs) {
      const parts = splitSingers(song.singer ?? '')
      if (!parts.some((p) => targetNorms.has(normalizeTag(p)))) continue
      const folder = data.folderMap.get(song.id)
      if (folder) folders.add(folder)
      const album = normalizeTag(song.meta?.albumName)
      if (album) albums.add(album)
      if (parts.length > 1) for (const part of parts) addTarget(part, 3)
    }
    for (const song of data.allSongs) {
      const parts = splitSingers(song.singer ?? '')
      if (!parts.length) continue
      const folder = data.folderMap.get(song.id)
      const album = normalizeTag(song.meta?.albumName)
      const sameFolder = !!folder && folders.has(folder)
      const sameAlbum = !!album && albums.has(album)
      if (!sameFolder && !sameAlbum) continue
      for (const part of parts) addTarget(part, sameFolder ? 1 : 0.5)
    }
    const picked = Array.from(targets.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name]) => name)
    if (!picked.length) return null
    const delta = -0.5 * Math.min(1.5, Math.max(0.3, weight))
    recordSingerCoPenalty(picked, delta)
    console.log('[radio] singer co-penalty', { singer, related: picked })
    return { singers: picked, delta }
  } catch {
    return null
  }
}

export interface RadioDislikeOptions {
  /** 附带原因标签：太吵 / 太慢 / 听腻了 / 风格不对 */
  reason?: string
  /** >0 时同时临时封禁这个歌手 N 天 */
  muteDays?: number
}

/** 收集待播里需要连带清掉的歌（只在当前播放位置之后、非稍后播放） */
const collectDislikeRemovedItems = (
  reason: RadioDislikeReason,
  info: AnyListen.Music.MusicInfo,
  styleKey?: string
): Array<{ item: AnyListen.Player.PlayMusicInfo; index: number }> => {
  const list = playerState.playList
  const curIdx = playerState.playInfo.index
  const infoTitle = normalizeTitle(info.name ?? '', info.singer)
  const singer = info.singer ?? ''
  const versionKey = getVersionKey(info)
  const removed: Array<{ item: AnyListen.Player.PlayMusicInfo; index: number }> = []
  for (let i = curIdx + 1; i < list.length; i++) {
    const item = list[i]
    if (!item || item.playLater) continue
    const target = item.musicInfo
    let match = false
    switch (reason) {
      case 'song':
        match = normalizeTitle(target.name ?? '', target.singer) === infoTitle
        break
      case 'singer':
        match = isSameSinger(target.singer ?? '', singer)
        break
      case 'version':
        match = getVersionKey(target) === versionKey
        break
      case 'style':
        match = !!styleKey && (getSongStyle(target) || inferStyleFromSinger(target.singer)) === styleKey
        break
    }
    if (match) removed.push({ item, index: i })
  }
  return removed
}

export const dislikeRadioMusic = async (
  reason: RadioDislikeReason,
  options: RadioDislikeOptions = {}
): Promise<RadioLastDislike | null> => {
  const info = playerState.playMusicInfo?.musicInfo
  if (!info) return null
  const name = info.name ?? ''
  const singer = info.singer ?? ''
  const songStyle = getSongStyle(info) || inferStyleFromSinger(singer)
  if (reason === 'theme') {
    if (!radioRuntime.themeKind || !radioRuntime.themeKey || radioRuntime.themeKind === 'style') {
      showNotify('当前不在场景/心情主题电台里', 2)
      return null
    }
    const themeSnapshot = { kind: radioRuntime.themeKind, key: radioRuntime.themeKey }
    const themeLabel = themeSnapshot.kind === 'scene' ? getSceneLabel(themeSnapshot.key) : getMoodLabel(themeSnapshot.key)
    const langKey = getSongLang(info, songStyle)
    const ctx = themeContextKey()
    // 只记该主题的上下文降权（不写全局曲风反馈，避免误伤个人电台的同名曲风流）
    recordHeartbeatDislike(ctx, info, songStyle, langKey)
    const entry: RadioLastDislike = {
      kind: 'theme',
      name,
      singer,
      keys: [],
      theme: themeSnapshot,
      themeLabel,
      themeAvoid: { ctx, style: songStyle, lang: langKey },
      ...(options.reason ? { reason: options.reason } : {}),
      listId: String(playerState.playInfo.listId ?? ''),
    }
    // 退出该主题电台并回到个人电台（exitThemeRadio 会先清 lastDislike，这里随后覆盖回本次记录以便撤销）
    const exitPromise = exitThemeRadio()
    radioState.lastDislike = entry
    appendDislikeLog({
      at: Date.now(),
      kind: 'theme',
      ...(options.reason ? { reason: options.reason } : {}),
      name,
      singer,
      ...(songStyle ? { style: songStyle } : {}),
    })
    void exitPromise
    void syncFeedbackWithCloud(true)
    return entry
  }
  let keys: string[] = []
  let styleKey: string | undefined
  let styleDelta = 0
  const applyStylePenalty = (delta: number) => {
    if (!songStyle) return
    styleKey = songStyle
    styleDelta += delta
    bumpStyleFeedback(songStyle, delta)
  }
  if (reason === 'style') {
    const style = songStyle || (radioRuntime.themeKind === 'style' && radioRuntime.themeKey ? radioRuntime.themeKey : '')
    if (!style) {
      showNotify('暂时判断不出这首歌的曲风', 2)
      return null
    }
    styleKey = style
    styleDelta += -1.2
    bumpStyleFeedback(style, -1.2)
    // 立刻生效：会话内 30 分钟不再抽这个曲风流 + 给老虎机记两次失败
    markStyleRejected(style)
    recordStyleBandit(style, false)
    recordStyleBandit(style, false)
  } else {
    // 软信号（只影响之后电台生成时的权重，不写 dislike 规则），按 版本 < 歌手 < 歌曲 递增强度
    keys = await addSoftSignal(reason, info)
  }
  // 原因标签附加学习：风格不对/太吵 → 曲风负反馈；听腻了 → 这首歌本身也少推
  if (options.reason === '风格不对') applyStylePenalty(-1)
  else if (options.reason === '太吵') applyStylePenalty(-0.6)
  else if (options.reason === '听腻了' && reason !== 'song' && reason !== 'singer') {
    keys = [...keys, ...(await addSoftSignal('song', info))]
  }
  // 临时封禁歌手（到期自动恢复）
  let mutedUntil: number | undefined
  if (options.muteDays && options.muteDays > 0) {
    const res = muteSingerTemp(singer, options.muteDays)
    mutedUntil = res.until
  }
  let coPenalty: RadioLastDislike['coPenalty']
  if (reason === 'singer' || mutedUntil) {
    removeDiscoveredThemeArtist(singer)
    const co = await applySingerCoPenalty(singer, 1)
    if (co) coPenalty = co
  }
  // 主题电台专属学习：记住在这个曲风/场景/心情里被点名不喜欢的歌手/风格/语种，同主题后续排歌降权
  const themeCtx = themeContextKey()
  if (themeCtx) {
    recordHeartbeatDislike(themeCtx, info, songStyle, getSongLang(info, songStyle))
  }
  // 心动专属不喜欢学习：记住这个线索上下文里被讨厌的歌手/风格/语种，后续排歌强力降权
  if (radioRuntime.heartbeatMode && radioRuntime.heartbeatSongClue) {
    const ctx = heartbeatContextKey(getActiveHeartbeatClues())
    const langKey = getSongLang(info, songStyle)
    recordHeartbeatDislike(ctx, info, songStyle, langKey)
  }
  // 立刻清理待播里对应的歌（同歌名所有版本 / 该歌手全部 / 同版本 / 同曲风），撤销时按原位置放回
  const surgeryStyle = styleKey ?? songStyle
  let removedItems: RadioLastDislike['removedItems'] = []
  if (reason !== 'style' || styleKey) {
    removedItems = collectDislikeRemovedItems(reason, info, surgeryStyle)
    if (removedItems.length) await removePlayListMusic(removedItems.map((r) => r.item.itemId)).catch(() => {})
  }
  const entry: RadioLastDislike = {
    kind: reason,
    name,
    singer,
    keys,
    ...(styleKey ? { style: styleKey } : {}),
    ...(styleDelta ? { styleDelta } : {}),
    ...(removedItems.length ? { removedItems } : {}),
    ...(mutedUntil ? { mutedUntil } : {}),
    ...(options.reason ? { reason: options.reason } : {}),
    ...(coPenalty ? { coPenalty } : {}),
    listId: String(playerState.playInfo.listId ?? ''),
  }
  radioState.lastDislike = entry
  appendDislikeLog({
    at: Date.now(),
    kind: reason,
    ...(options.reason ? { reason: options.reason } : {}),
    name,
    singer,
    ...(styleKey || songStyle ? { style: styleKey ?? songStyle } : {}),
    ...(removedItems.length ? { removed: removedItems.length } : {}),
    ...(mutedUntil ? { mutedUntil } : {}),
  })
  // 点击后立即切到下一首
  window.setTimeout(() => {
    if (playerState.playMusicInfo?.musicInfo.id === info.id) {
      ignoreNextFastSkip()
      void skipNext()
    }
  }, 120)
  // 尽快把新写入的软信号 / 临时封禁 / 主题自生长池变更同步到云端，方便其他设备立即生效
  void syncFeedbackWithCloud(true)
  return entry
}

export const undoDislike = async (): Promise<boolean> => {
  const entry = radioState.lastDislike
  if (!entry) return false
  if (entry.kind === 'theme') {
    if (entry.themeAvoid) {
      revertHeartbeatDislike(entry.themeAvoid.ctx, { singer: entry.singer }, entry.themeAvoid.style, entry.themeAvoid.lang)
    }
    radioState.lastDislike = null
    if (entry.theme) await startRadio({ theme: entry.theme })
    return true
  }
  if (entry.kind === 'style') {
    if (entry.style && entry.styleDelta) bumpStyleFeedback(entry.style, -entry.styleDelta)
    if (entry.style) styleRejectUntil.delete(entry.style)
  } else {
    await removeSoftSignal(entry.kind, entry.keys)
  }
  if (entry.kind !== 'style' && entry.style && entry.styleDelta) bumpStyleFeedback(entry.style, -entry.styleDelta)
  if (entry.mutedUntil) unmuteSingers(splitSingers(entry.singer))
  if (entry.coPenalty?.singers.length) recordSingerCoPenalty(entry.coPenalty.singers, -entry.coPenalty.delta)
  if (entry.removedItems?.length) {
    // 仍停留在同一个电台列表里才恢复待播（按原位置升序放回）
    const sameList = !entry.listId || String(playerState.playInfo.listId ?? '') === entry.listId
    if (sameList) {
      const items = [...entry.removedItems].sort((a, b) => a.index - b.index)
      for (const { item, index } of items) {
        await addPlayListMusic({ musics: [item], pos: index }).catch(() => {})
      }
    }
  }
  radioState.lastDislike = null
  return true
}

/**
 * 心动模式：以一首歌为线索进专属页面，推荐与它风格很像的歌
 * 不传 song 时从收藏里随机挑一首；收藏为空则用当前播放的歌
 */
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

// ---- 心动自动多线索：从收藏里找语种/曲风相近的歌自动补充为附加线索 ----
const HEARTBEAT_AUTO_CLUES_KEY = 'radioHeartbeatAutoClues'
export const isHeartbeatAutoCluesEnabled = (): boolean => {
  try {
    return localStorage.getItem(HEARTBEAT_AUTO_CLUES_KEY) !== '0'
  } catch {
    return true
  }
}
export const setHeartbeatAutoCluesEnabled = (enabled: boolean) => {
  try {
    localStorage.setItem(HEARTBEAT_AUTO_CLUES_KEY, enabled ? '1' : '0')
  } catch {}
}
const pickAutoHeartbeatClueSongs = async (primary: AnyListen.Music.MusicInfo): Promise<AnyListen.Music.MusicInfo[]> => {
  try {
    const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
    if (loveSongs.length < 2) return []
    // 用带文件夹信息的曲库数据给线索做画像（本地歌的文件夹就是用户自己分的曲风）
    const data = await collectRadioDataCached().catch(() => null)
    const folderMap = data?.folderMap ?? new Map<string, string>()
    const primaryFolder = folderMap.get(primary.id) ?? (data ? resolveClueFolder(primary, folderMap, data.allSongs) : '')
    const primaryStyle =
      inferStyleFromSinger(primary.singer) ||
      inferStyleFromFolder(primaryFolder) ||
      (detectSongLang(primary) === 'en' ? 'western' : '')
    const primaryLang = getSongLang(primary, primaryStyle)
    const primaryTitle = normalizeTitle(primary.name ?? '', primary.singer ?? '')
    const primarySingers = normalizeSingerParts(primary.singer ?? '')
    const scored: Array<{ song: AnyListen.Music.MusicInfo; score: number }> = []
    for (const song of loveSongs) {
      if (!song || song.id === primary.id) continue
      const title = normalizeTitle(song.name ?? '', song.singer ?? '')
      if (title && title === primaryTitle) continue
      const singers = normalizeSingerParts(song.singer ?? '')
      if (singers.some((s) => primarySingers.includes(s))) continue
      const songFolder = folderMap.get(song.id) ?? ''
      const style = inferStyleFromSinger(song.singer) || inferStyleFromFolder(songFolder)
      const styleMatch = !!primaryStyle && style === primaryStyle
      const sameFolder = !!primaryFolder && songFolder === primaryFolder
      // 只自动补风格相同或同文件夹的收藏；只按「都是中文歌」凑数会塞进风格无关的线索，
      // 它们的查询和匹配分会反过来主导整个心动模式（选了古风却全推流行）
      if (!styleMatch && !sameFolder) continue
      const lang = getSongLang(song, style)
      const langMatch = primaryLang !== 'unknown' && lang === primaryLang
      const cnMatch = (primaryLang === 'zh' || primaryLang === 'yue') && (lang === 'zh' || lang === 'yue')
      const score = (styleMatch ? 2 : 0) + (sameFolder ? 2 : 0) + (langMatch || cnMatch ? 1 : 0)
      scored.push({ song, score })
    }
    if (!scored.length) return []
    scored.sort((a, b) => b.score - a.score)
    return pickRandom(
      scored.slice(0, 8).map((entry) => entry.song),
      2
    )
  } catch {
    return []
  }
}

export const startHeartbeatRadio = async (song?: AnyListen.Music.MusicInfo) => {
  // 这个函数先 await 收藏列表再调 startRadio，手势栈会丢失，所以先在这里同步激活音频元素
  primeAudioElement()
  let clue = song
  if (!clue) {
    const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
    if (loveSongs.length) clue = loveSongs[Math.floor(Math.random() * loveSongs.length)]
  }
  if (!clue) clue = playerState.playMusicInfo?.musicInfo
  if (!clue) {
    showNotify(i18n.t('radio__heartbeat_empty'))
    return
  }
  const autoSongs = isHeartbeatAutoCluesEnabled() ? await pickAutoHeartbeatClueSongs(clue) : []
  if (autoSongs.length) {
    console.log('[radio] heartbeat auto clues', { primary: clue.name, extra: autoSongs.map((s) => `${s.name}-${s.singer}`).join(', ') })
  }
  await startRadio({ heartbeat: true, heartbeatSong: clue, heartbeatSongs: autoSongs })
}

/** 心动多线索：把歌曲加入心动线索（未在心动模式则直接以它为线索开启），重新生成一波更贴合的推荐 */
export const addHeartbeatClues = async (songs: AnyListen.Music.MusicInfo[]) => {
  const valid = songs.filter((song) => !!song && !!song.id)
  if (!valid.length) return
  if (!radioState.active || !radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) {
    await startRadio({ heartbeat: true, heartbeatSong: valid[0], heartbeatSongs: valid.slice(1) })
    return
  }
  const existingIds = new Set(getActiveHeartbeatClues().map((clue) => clue.id))
  const next = [...radioRuntime.heartbeatExtraClues]
  let added = 0
  for (const song of valid) {
    if (existingIds.has(song.id)) continue
    if (next.length >= 4) break
    next.push(song)
    existingIds.add(song.id)
    added++
  }
  if (!added) return
  radioRuntime.heartbeatExtraClues = next
  syncHeartbeatState()
  showNotify(i18n.t('radio__heartbeat_clue_added'), 2)
  if (!radioState.active) return
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

/** 待播加歌：搜索在线歌曲供加入队列（支持分页加载更多） */
export const searchRadioAddCandidates = async (text: string, page = 1): Promise<AnyListen.Music.MusicInfo[]> => {
  const query = text.trim()
  if (!query) return []
  const sources = getRadioMusicSearchSources()
  if (!sources.length) return []
  const source = sources[0]!
  const list = await waitWithFallback(
    (async () => {
      const { promise } = search(source.extensionId, source.id, query, '', page, 30)
      const res = await promise
      return (res.list ?? []).filter(isUsableOnlineSong) as AnyListen.Music.MusicInfo[]
    })(),
    SEARCH_TASK_WAIT,
    [] as AnyListen.Music.MusicInfo[]
  )
  const seen = new Set<string>()
  const out: AnyListen.Music.MusicInfo[] = []
  for (const item of list) {
    if (!item?.name) continue
    const key = `${normalizeTitle(item.name, item.singer)}::${normalizeSingerKey(item.singer ?? '')}`
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

const applyHeartbeatClues = async (clues: AnyListen.Music.MusicInfo[]) => {
  if (!clues.length) return
  radioRuntime.heartbeatSongClue = clues[0] ?? null
  radioRuntime.heartbeatExtraClues = clues.slice(1, 5)
  syncHeartbeatState()
  if (!radioState.active) return
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

export const removeHeartbeatClue = async (songId: string) => {
  if (!radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) return
  const all = getActiveHeartbeatClues()
  if (all.length <= 1) {
    showNotify(i18n.t('radio__heartbeat_keep_one'), 2)
    return
  }
  await applyHeartbeatClues(all.filter((clue) => clue.id !== songId))
}

export const setHeartbeatPrimaryClue = async (songId: string) => {
  if (!radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) return
  const all = getActiveHeartbeatClues()
  const target = all.find((clue) => clue.id === songId)
  if (!target || target.id === radioRuntime.heartbeatSongClue.id) return
  await applyHeartbeatClues([target, ...all.filter((clue) => clue.id !== songId)])
}

export const cycleHeartbeatClueWeight = (songId: string) => {
  const current = radioState.heartbeatClueWeights[songId] ?? 1
  const next = current >= 1.5 ? 0.5 : current >= 0.9 ? 2 : 1
  radioState.heartbeatClueWeights = { ...radioState.heartbeatClueWeights, [songId]: next }
}

export const addHeartbeatCluesFromFavorites = async (count = 2) => {
  const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
  const existing = new Set(getActiveHeartbeatClues().map((clue) => clue.id))
  const candidates = loveSongs.filter((song) => !existing.has(song.id))
  if (!candidates.length) {
    showNotify(i18n.t('radio__heartbeat_no_fav'), 2)
    return
  }
  await addHeartbeatClues(pickRandom(candidates, count))
}

/** App 启动/定时后台预热：候选池刷新 + 预检缓存 + 源探活 + 反馈云端合并，让点电台走快速通道秒开 */
let radioWarming = false
let lastRadioWarmAt = 0
export const warmupRadio = async () => {
  try {
    if (radioWarming) return
    if (radioState.active || radioState.building) return
    void loadCandidatePool(40)
    await Promise.all([syncFeedbackWithCloud(), loadPreflightCloud()])
    // 文件夹曲风标注（本地曲库工具里保存的）从云端同步到本机缓存
    void (async () => {
      try {
        const cfg = (await getExtensionConfigValues('musicfree-source-loader', ['radioFolderStyles'])) as {
          radioFolderStyles?: Record<string, string>
        }
        if (cfg.radioFolderStyles && typeof cfg.radioFolderStyles === 'object' && Object.keys(cfg.radioFolderStyles).length) {
          applyFolderStyleOverridesFromCloud(cfg.radioFolderStyles)
        }
      } catch {}
    })()
    // 后台标签页不做重活（搜索/预检），避免手机端浪费流量电量
    if (typeof document !== 'undefined' && document.hidden) return
    if (Date.now() - lastRadioWarmAt < 8 * 60 * 1000) return
    radioWarming = true
    lastRadioWarmAt = Date.now()
    try {
      // 探活先就绪（本机缓存/服务端共享）：探活缺失时平台过滤失效，不可播的源
      // （如 streetvoice）会灌满候选池 → 预检全失败 → 快速通道又退化成没歌。
      // 预热在后台，最多等 9 秒（ensure 内部最多阻塞 8s）
      await Promise.race([
        ensureRadioSourceProbe(),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 9000)
        }),
      ])
      const now = Date.now()
      const cachedPool = loadLocalCandidatePool(32)
      let cachedOk = 0
      for (const song of cachedPool) {
        if (isSongPreflightOk(song.id)) cachedOk++
      }
      const rawPoolCount = (() => {
        try {
          const payload = JSON.parse(localStorage.getItem('radioCandidatePool') ?? '{}') as { songs?: unknown[] }
          return Array.isArray(payload.songs) ? payload.songs.length : 0
        } catch {
          return 0
        }
      })()
      const poolAgeMs = (() => {
        try {
          const payload = JSON.parse(localStorage.getItem('radioCandidatePool') ?? '{}') as { at?: number }
          return typeof payload.at === 'number' ? now - payload.at : Infinity
        } catch {
          return Infinity
        }
      })()
      if (cachedPool.length >= 6 && cachedOk >= 6 && poolAgeMs < 20 * 60 * 1000) {
        // 池子新鲜且已有足够可播缓存：不重建（重建会把已预检好的歌全换成没预检的新歌，
        // 快速通道随即失效），只给还没预检过的池内歌曲补齐预检
        if (cachedPool.length !== rawPoolCount) {
          // 探活过滤把不可播平台的歌剔掉了：把干净的池写回去（本地+云端）
          saveCandidatePool(cachedPool)
        }
        const missing = cachedPool.filter((song) => !isSongPreflightCached(song.id))
        if (missing.length) await warmPoolPreflight(missing.slice(0, 12))
        console.log('[radio] warmup kept pool', cachedPool.length, 'ok', cachedOk)
        return
      }
      const data = await collectRadioDataCached()
      if (radioState.active || radioState.building) return
      const queries = await buildSearchQueries(data, null)
      const results = await searchOnlineSongs(queries)
      if (radioState.active || radioState.building) return
      let streams = collectStreamPools(results, data, null)
      let usable = streams.reduce((sum, pool) => sum + pool.songs.length, 0)
      if (!usable && results.some((r) => r.list.length)) {
        streams = collectStreamPools(results, data, null, false)
        usable = streams.reduce((sum, pool) => sum + pool.songs.length, 0)
      }
      if (!usable) return
      const ordered = interleaveOrderedStreams(
        streams
          .map((pool) => weightShuffleOrder(pool.songs, buildWeights(pool.songs, radioState.mode, data, undefined, [])))
          .filter((list) => list.length)
      )
      if (!ordered.length) return
      const diversified = mmrOrder(ordered, { lambda: getAdaptiveMmrLambda() })
      saveCandidatePool(diversified)
      console.log('[radio] warmup pool ready', diversified.length)
      // 预检前 16 首并回写预检缓存（上云跨设备共享），点电台时快速通道直接命中已可播的歌
      await warmPoolPreflight(diversified.slice(0, 16))
    } finally {
      radioWarming = false
    }
  } catch (err) {
    console.warn('[radio] warmup failed', err)
  }
}

/** 待播加歌：预检可播后加入当前电台队列末尾 */
export const addUpcomingRadioSong = async (song: AnyListen.Music.MusicInfo): Promise<boolean> => {
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return false
  const ok = await preflightMusicUrl(song)
  if (!ok) {
    showNotify(i18n.t('radio__add_failed'), 2)
    return false
  }
  if (String(playerState.playInfo.listId ?? '') !== listId) return false
  const newItems = createPlayMusicInfoList({
    musicInfos: [song],
    listId,
    source: playerState.playInfo.source,
    playLater: false,
  })
  await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
  return true
}
