// 电台不喜欢 / 撤销 / 歌手连坐 / 连续快跳提示（从 actions.ts 拆出，行为不变）
import { showNotify } from '@/components/apis/notify'
import { skipNext } from '@/modules/player/actions'
import { addPlayListMusic, removePlayListMusic } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'

import { recordStyleBandit } from './bandit'
import {
  bumpStyleFeedback,
  getSongStyle,
  recordHeartbeatDislike,
  recordSingerCoPenalty,
  revertHeartbeatDislike,
  syncFeedbackWithCloud,
} from './feedback'
import { exitThemeRadio, startRadio } from './lifecycle'
import { checkReplenishRadioQueue, showRadioFeedbackHint } from './queue'
import { inferStyleFromSinger, isSameSinger, normalizeTag, normalizeTitle, splitSingers } from './queueRules'
import { collectRadioDataCached } from './radioData'
import { getActiveHeartbeatClues, heartbeatContextKey, radioRuntime, themeContextKey } from './runtime'
import { ignoreNextFastSkip } from './sessionSignals'
import {
  addSoftSignal,
  appendDislikeLog,
  getVersionKey,
  isSingerTempMuted,
  muteSingerTemp,
  removeSoftSignal,
  unmuteSingers,
} from './softReduce'
import { radioState, type RadioDislikeReason, type RadioLastDislike } from './state.svelte'
import { getMoodLabel, getSceneLabel } from './themes'
import { getSongLang, markStyleRejected, styleRejectUntil } from './tasteQueries'
import { removeDiscoveredThemeArtist } from './themeArtistPool'

const skipSingerCounts = radioRuntime.skipSingerCounts
const skipPromptedSingers = radioRuntime.skipPromptedSingers

// ---- 同会话连续快跳同一歌手 2 首 → 主动询问「以后少推这个歌手？」----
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

/** 快跳负反馈即时作用于待播队列：把待播里同歌手的歌移出（最多 3 首），空位交给补给 */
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
