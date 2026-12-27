// 电台运行态：心跳/主题/会话等模块级可变状态集中在这里，
// 供 actions 及其拆分出的子模块共享（拆石 Phase 1 第一步）。
import { settingState } from '@/modules/setting/store/state'

import { inferStyleFromSinger, normalizeTag } from './queueRules'
import { radioState } from './state.svelte'
import type { RadioThemeKind } from './themes'

export type PlayMethod = AnyListen.AppSetting['player.togglePlayMethod']

export const radioRuntime = {
  prevPlayMethod: null as PlayMethod | null,
  radioSessionId: 0,
  heartbeatMode: false,
  heartbeatSongClue: null as AnyListen.Music.MusicInfo | null,
  // 心动多线索：主线索之外的附加线索（最多 4 条），线索可以是一组风格相近的歌
  heartbeatExtraClues: [] as AnyListen.Music.MusicInfo[],
  // 曲风/场景/心情电台的主题限定（与心动模式互斥）：非 null 时整批队列都限定在该主题
  themeKind: null as RadioThemeKind | null,
  themeKey: null as string | null,
  // 最近搜过的歌手：每轮生成轮换查询歌手，避免每次都搜同一歌手导致整页都是同一人的歌
  recentQuerySingers: [] as string[],
  replenishing: false,
  radioBuildSeq: 0,
  // 同会话连续快跳同一歌手计数 / 已提示过的歌手（dislike.ts 读，lifecycle.ts 清理）
  skipSingerCounts: new Map<string, number>(),
  skipPromptedSingers: new Set<string>(),
}

export const sessionOnlineSingers = new Set<string>()

export const getPlayMethod = () => settingState.setting['player.togglePlayMethod']

export const heartbeatContextKey = (clues: AnyListen.Music.MusicInfo[]): string =>
  Array.from(new Set(clues.map((clue) => inferStyleFromSinger(clue.singer) || normalizeTag(clue.singer)).filter(Boolean)))
    .sort()
    .join(',')

export const themeIdOf = (kind: RadioThemeKind, key: string) => `${kind}:${key}`
export const themeContextKey = () =>
  radioRuntime.themeKind && radioRuntime.themeKey
    ? `theme:${radioRuntime.themeKind}:${radioRuntime.themeKey}`
    : ''

export const getActiveHeartbeatClues = (): AnyListen.Music.MusicInfo[] => {
  if (!radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) return []
  const all = [radioRuntime.heartbeatSongClue, ...radioRuntime.heartbeatExtraClues]
  const seen = new Set<string>()
  return all.filter((clue) => {
    if (!clue || seen.has(clue.id)) return false
    seen.add(clue.id)
    return true
  })
}
export const syncHeartbeatState = () => {
  const active = getActiveHeartbeatClues()
  radioState.heartbeatSong = radioRuntime.heartbeatMode ? radioRuntime.heartbeatSongClue : null
  radioState.heartbeatClues = active
}

export const rememberQuerySinger = (name?: string) => {
  if (!name) return
  const list = radioRuntime.recentQuerySingers
  const idx = list.indexOf(name)
  if (idx >= 0) list.splice(idx, 1)
  list.push(name)
  if (list.length > 4) list.shift()
}
