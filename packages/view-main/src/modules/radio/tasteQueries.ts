// 电台查询构建与口味/线索画像：口味向量与风格流选择、歌手亲和度、最近爱听锚点、曲风/场景/心情/心动/个人查询
import { get } from 'svelte/store'

import {
  RADIO_EXPLORE_ARTISTS as EXPLORE_ARTISTS,
  RADIO_OTHER_EXPLORE_ARTISTS as OTHER_EXPLORE_ARTISTS,
  RADIO_STYLE_POOLS as STYLE_STREAM_POOLS,
} from '@any-listen/common/radioPools'

import { resourceList } from '@/modules/extension/reactive.svelte'
import { ratingState } from '@/modules/rating/state.svelte'
import { getData as getHotSearchData } from '@/modules/resource/search/hot'
import { updateExtensionSettings } from '@/shared/ipc/extension'

import { getArtistThompsonFactor, getStyleThompsonFactor } from './bandit'
import { getExplorationRate, getSongStyle, getStyleBias, getStyleFeedbackMultiplier, setSongStyle } from './feedback'
import {
  inferStyleFromSinger,
  normalizeSingerKey,
  normalizeTag,
  normalizeTitle,
  pickRandom,
  splitSingers,
} from './queueRules'
import type { RadioData } from './radioData'
import { radioRuntime, rememberQuerySinger, themeIdOf } from './runtime'
import { isSingerTempMuted } from './softReduce'
import type { RadioQuery } from './songSearch'
import { pickDiscoveredArtist } from './themeArtistPool'
import { JA_ARTISTS, KO_ARTISTS, RADIO_MOODS, RADIO_SCENES, RADIO_STYLES, type RadioPreset } from './themes'

export const buildTasteKeywords = (data: RadioData) => {
  const singerScores = new Map<string, number>()
  const addSinger = (singer: string | undefined, score: number) => {
    for (const part of splitSingers(singer ?? '')) {
      singerScores.set(part, (singerScores.get(part) ?? 0) + score)
    }
  }
  for (const song of data.loveSongs) addSinger(song.singer, 3)
  const ratings = ratingState.ratings
  for (const song of data.allSongs) {
    const rating = ratings[song.id] ?? 0
    addSinger(song.singer, rating >= 4 ? rating - 3 : 0.2)
  }
  for (const singer of data.statsSingers) addSinger(singer.name, Math.min(2, Math.log2(1 + singer.count) * 0.5))
  for (const item of data.recentSongs) addSinger(item.singer, Math.min(1.5, Math.log2(1 + item.count) * 0.4))
  const singers = Array.from(singerScores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, score]) => ({ name, score }))
  const tagCounts = new Map<string, number>()
  for (const tag of data.folderMap.values()) {
    if (tag) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  }
  const tags = Array.from(tagCounts.entries()).map(([name, score]) => ({ name, score }))
  return { singers, tags }
}

export const pickWeightedKeyword = (items: Array<{ name: string; score: number }>, count: number): string[] => {
  const pool = items.filter((i) => i.name && i.score > 0).map((i) => ({ ...i }))
  const picked: string[] = []
  while (pool.length && picked.length < count) {
    const total = pool.reduce((s, i) => s + i.score, 0)
    let roll = Math.random() * total
    let idx = 0
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i].score
      if (roll <= 0) {
        idx = i
        break
      }
    }
    picked.push(pool[idx].name)
    pool.splice(idx, 1)
  }
  return picked
}

// 兜底探索词库：热榜接口不可用（当前音源不支持 hotSearch）时用它保证电台的随机探索维度
export const FALLBACK_EXPLORE_KEYWORDS = [
  '华语流行',
  '经典老歌',
  '粤语金曲',
  '国风',
  '民谣',
  '轻摇滚',
  'R&B',
  '怀旧金曲',
  '90年代',
  '甜蜜情歌',
  '治愈系',
  '英文经典',
  '日语歌',
  '咖啡厅',
  'live现场',
  '夜车',
]
// 本地/下载歌曲的文件夹名 → 风格（下载文件夹通常就是用户自己按曲风分的）；
// 未知歌手歌曲没它时风格只能瞎猜 pop/古风，心动模式就会跑偏
// 用户在本地曲库工具里手动标注的「文件夹 → 曲风」映射（存 localStorage + loader 配置云端共享）
const FOLDER_STYLE_KEY = 'radioFolderStyleOverrides'
let folderStyleOverrides: Record<string, string> = (() => {
  try {
    const raw = localStorage.getItem(FOLDER_STYLE_KEY)
    if (raw) {
      const data = JSON.parse(raw) as unknown
      if (data && typeof data === 'object') return data as Record<string, string>
    }
  } catch {}
  return {}
})()
export const getFolderStyleOverrides = (): Record<string, string> => ({ ...folderStyleOverrides })
export const setFolderStyleOverrides = (map: Record<string, string>) => {
  folderStyleOverrides = { ...map }
  try {
    localStorage.setItem(FOLDER_STYLE_KEY, JSON.stringify(folderStyleOverrides))
  } catch {}
  void updateExtensionSettings('musicfree-source-loader', { radioFolderStyles: folderStyleOverrides }).catch(() => {})
}
export const inferStyleFromFolder = (folder?: string): string => {
  const f = normalizeTag(folder)
  if (!f) return ''
  const override = folderStyleOverrides[f]
  if (override) return override
  if (/古风|国风|中国风|戏腔|仙侠|古风歌曲/.test(f)) return 'guofeng'
  if (/粤语|港乐|广东歌|粤语歌/.test(f)) return 'cantonese'
  if (/英文|欧美|英语/.test(f)) return 'western'
  if (/说唱|rap|hip-?hop|嘻哈/.test(f)) return 'rap'
  if (/乡村|country/.test(f)) return 'country'
  return ''
}
export type ClueLang = 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'unknown'
export const detectTextLang = (text?: string): ClueLang => {
  const s = text ?? ''
  if (/[぀-ヿ]/.test(s)) return 'ja'
  if (/[가-힯ᄀ-ᇿ㄰-㆏]/.test(s)) return 'ko'
  const cjk = (s.match(/[㐀-鿿]/g) ?? []).length
  const latin = (s.match(/[A-Za-z]/g) ?? []).length
  if (cjk === 0 && latin >= 2) return 'en'
  if (cjk > 0) return 'zh'
  return 'unknown'
}
export const detectSongLang = (song: { name?: string; singer?: string }): ClueLang => {
  const byName = detectTextLang(song.name)
  if (byName === 'ja' || byName === 'ko' || byName === 'en') return byName
  const bySinger = detectTextLang(song.singer)
  if (bySinger === 'en' || bySinger === 'ja' || bySinger === 'ko') return bySinger
  if (byName === 'zh' || bySinger === 'zh') return 'zh'
  return 'unknown'
}
export const getSongLang = (song: { name?: string; singer?: string }, styleHint?: string): ClueLang => {
  const singerStyle = inferStyleFromSinger(song.singer)
  if (styleHint === 'cantonese' || singerStyle === 'cantonese') return 'yue'
  const lang = detectSongLang(song)
  if (lang === 'unknown' && (styleHint === 'western' || styleHint === 'country' || singerStyle === 'western' || singerStyle === 'country')) return 'en'
  return lang
}
export interface ClueProfile {
  song: AnyListen.Music.MusicInfo
  folder: string
  style: string
  lang: ClueLang
}
export const resolveClueFolder = (
  clue: AnyListen.Music.MusicInfo,
  folderMap: Map<string, string>,
  allSongs: AnyListen.Music.MusicInfo[]
): string => {
  let folder = folderMap.get(clue.id) ?? ''
  if (folder) return folder
  const clueTitle = normalizeTitle(clue.name ?? '', clue.singer ?? '')
  const clueKey = `${clueTitle}::${normalizeSingerKey(clue.singer ?? '')}`
  for (const s of allSongs) {
    const key = `${normalizeTitle(s.name ?? '', s.singer)}::${normalizeSingerKey(s.singer ?? '')}`
    if (key === clueKey) return folderMap.get(s.id) ?? ''
  }
  return ''
}
export const getClueProfile = (
  clue: AnyListen.Music.MusicInfo,
  folderMap: Map<string, string>,
  allSongs: AnyListen.Music.MusicInfo[]
): ClueProfile => {
  const folder = resolveClueFolder(clue, folderMap, allSongs)
  const singerStyle = inferStyleFromSinger(clue.singer)
  const folderStyle = inferStyleFromFolder(folder)
  const stored = getSongStyle(clue)
  const storedStyle = stored && stored !== 'heartbeat' && stored !== 'taste' ? stored : ''
  let lang = detectSongLang(clue)
  if (singerStyle === 'cantonese' || folderStyle === 'cantonese') lang = 'yue'
  else if (lang === 'unknown' && (singerStyle === 'western' || folderStyle === 'western')) lang = 'en'
  // 文件夹风格（本地下载时用户自己分的类）优先于电台历史上猜出来的 storedStyle，避免旧猜测带偏
  let style = singerStyle || folderStyle || storedStyle
  if (!style) {
    if (lang === 'en') style = 'western'
    else if (lang === 'ja' || lang === 'ko') style = 'other'
  }
  return { song: clue, folder, style, lang }
}
export interface HeartbeatMatchResult {
  norm: number
  percent: number
  detail: string
}
export const computeHeartbeatMatch = (
  song: AnyListen.Music.MusicInfo,
  clue: ClueProfile,
  songFolder: string
): HeartbeatMatchResult => {
  const singerStyle = inferStyleFromSinger(song.singer)
  let songStyle = getSongStyle(song)
  if (!songStyle || songStyle === 'heartbeat' || songStyle === 'taste') songStyle = singerStyle
  if (!songStyle) {
    if (detectSongLang(song) === 'en') songStyle = 'western'
  }
  const songLang = getSongLang(song, songStyle)
  let norm = 0.12
  const details: string[] = []
  const clueLang = clue.lang
  const langEqual = clueLang !== 'unknown' && songLang !== 'unknown' && clueLang === songLang
  const bothChinese =
    (clueLang === 'zh' || clueLang === 'yue') && (songLang === 'zh' || songLang === 'yue')
  if (langEqual) {
    norm += 0.42
    details.push('lang')
  } else if (bothChinese) {
    norm += 0.14
  }
  if (clue.style && songStyle) {
    if (clue.style === songStyle) {
      norm += 0.3
      details.push('style')
    } else if (
      (clue.style === 'western' && songStyle === 'country') ||
      (clue.style === 'country' && songStyle === 'western')
    ) {
      norm += 0.14
    }
  }
  if (clue.folder && songFolder && clue.folder === songFolder) {
    norm += 0.24
    details.push('folder')
  }
  if (clue.style && singerStyle && clue.style === singerStyle) {
    norm += 0.08
    details.push('singerStyle')
  }
  // 语种硬错配：把相似度压到很低（英文线索不会混进中文歌）
  if (clueLang !== 'unknown' && songLang !== 'unknown' && clueLang !== songLang && !bothChinese) {
    norm = Math.min(norm, 0.16)
  }
  if (!details.length) details.push('vibe')
  norm = Math.max(0.05, Math.min(0.99, norm))
  return { norm, percent: Math.round(norm * 100), detail: details.join(',') }
}

export const pickExploreArtistFrom = (artists: string[], affinity?: Map<string, number>): string => {
  // 临时封禁中的歌手不再作为搜索种子
  const available = artists.filter((a) => !isSingerTempMuted(a))
  const fresh = available.filter((a) => !radioRuntime.recentQuerySingers.includes(a))
  const pool = fresh.length ? fresh : available
  if (!pool.length) return ''
  // 口味加权抽样：收藏/播放统计里常听的歌手更容易被选作搜索种子；再乘以 Thompson 采样系数（冷启动也有探索性）
  let total = 0
  const weights = pool.map((artist) => {
    const base = affinity?.size ? 0.4 + (affinity.get(artist) ?? 0) : 1
    const w = base * getArtistThompsonFactor(artist)
    total += w
    return w
  })
  let roll = Math.random() * total
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i]!
    if (roll <= 0) return pool[i]!
  }
  return pool[pool.length - 1]!
}
// 口味风格向量：把收藏/评分/播放次数/本地曲库（文件夹曲风 + 歌手风格）折算成各曲风偏好占比
export const computeTasteStyleWeights = (data: RadioData): Map<string, number> => {
  const raw = new Map<string, number>()
  const add = (style: string, val: number) => {
    if (style) raw.set(style, (raw.get(style) ?? 0) + val)
  }
  const ratings = ratingState.ratings
  const favoriteIds = new Set(data.loveSongs.map((m) => m.id))
  const playCounts = new Map<string, number>()
  for (const item of data.statsSongs) playCounts.set(`${item.name} ${item.singer}`, item.count)
  for (const song of data.allSongs) {
    const style = inferStyleFromSinger(song.singer) || inferStyleFromFolder(data.folderMap.get(song.id))
    if (!style) continue
    let w = 0.3
    if (favoriteIds.has(song.id)) w += 2
    const rating = ratings[song.id] ?? 0
    if (rating > 0) w += (rating - 3) * 0.8
    const plays = playCounts.get(`${song.name} ${song.singer}`) ?? 0
    if (plays > 0) w += Math.min(1.5, Math.log2(1 + plays) * 0.35)
    add(style, w)
  }
  for (const song of data.loveSongs) add(inferStyleFromSinger(song.singer), 1.5)
  for (const singer of data.statsSingers) {
    add(inferStyleFromSinger(singer.name), Math.min(2, Math.log2(1 + singer.count) * 0.4))
  }
  const total = Array.from(raw.values()).reduce((sum, val) => sum + val, 0)
  const shares = new Map<string, number>()
  if (total > 0) {
    for (const [key, val] of raw) shares.set(key, val / total)
  }
  return shares
}
// 歌手亲和度：收藏 + 播放统计里经常听的歌手权重更高（用于风格池内加权选搜索种子）
export const buildSingerAffinity = (data: RadioData): Map<string, number> => {
  const map = new Map<string, number>()
  const add = (name: string, val: number) => {
    if (name) map.set(name, (map.get(name) ?? 0) + val)
  }
  for (const song of data.loveSongs) {
    for (const part of splitSingers(song.singer ?? '')) add(part, 2)
  }
  for (const singer of data.statsSingers) add(singer.name, Math.min(2.5, Math.log2(1 + singer.count) * 0.5))
  return map
}
export const pickWeightedStreams = <T extends { weight: number }>(items: T[], count: number): T[] => {
  const pool = [...items]
  const picked: T[] = []
  while (pool.length && picked.length < count) {
    const total = pool.reduce((sum, item) => sum + item.weight, 0)
    let roll = Math.random() * total
    let idx = pool.length - 1
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i].weight
      if (roll <= 0) {
        idx = i
        break
      }
    }
    picked.push(pool.splice(idx, 1)[0])
  }
  return picked
}
// 会话内被「不想听这个曲风」点名的曲风：30 分钟内优先不再选进个人电台风格流
export const styleRejectUntil = new Map<string, number>()
export const STYLE_REJECT_TTL = 30 * 60 * 1000
export const markStyleRejected = (style: string) => {
  if (style) styleRejectUntil.set(style, Date.now() + STYLE_REJECT_TTL)
}
export const isStyleRecentlyRejected = (style: string): boolean => {
  const until = styleRejectUntil.get(style)
  if (!until) return false
  if (until <= Date.now()) {
    styleRejectUntil.delete(style)
    return false
  }
  return true
}
// ε-greedy 风格流选择：ε 自适应（近期完播率高→更大胆探索，快跳多→收紧），其余按「基础权重 × 风格反馈系数 × 口味占比」加权抽样
export const pickStyleStreamPools = (count: number, tasteWeights?: Map<string, number>): typeof STYLE_STREAM_POOLS => {
  // 被点「不想听」的曲风暂时不参与挑选（可用曲风不足时回退全部）
  const available = STYLE_STREAM_POOLS.filter((item) => !isStyleRecentlyRejected(item.key))
  const poolSource = available.length >= count ? available : STYLE_STREAM_POOLS
  if (Math.random() < getExplorationRate()) {
    const pool = [...poolSource]
    const picked: typeof STYLE_STREAM_POOLS = []
    while (pool.length && picked.length < count) {
      picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
    }
    return picked
  }
  const hasTaste = !!tasteWeights?.size
  // 时段场景：早晨偏流行/英文，深夜偏国风/粤语/英文，傍晚偏说唱/流行
  const getTimeBoost = (key: string): number => {
    const h = new Date().getHours()
    if (h >= 22 || h < 6) return key === 'guofeng' || key === 'cantonese' || key === 'western' ? 1.35 : 0.9
    if (h >= 6 && h < 11) return key === 'pop' || key === 'western' ? 1.2 : 1
    if (h >= 18 && h < 22) return key === 'rap' || key === 'pop' ? 1.15 : 1
    return 1
  }
  const weighted = poolSource.map((item) => {
    const share = tasteWeights?.get(item.key) ?? 0
    // 口味占比高的曲风明显加权；没有口味数据时退回纯基础权重
    const tasteBoost = hasTaste ? 0.55 + 1.5 * share : 1
    return {
      ...item,
      weight:
        Math.max(
          0.12,
          item.weight * getStyleFeedbackMultiplier(item.key) * tasteBoost * getStyleBias(item.key) * getTimeBoost(item.key)
        ) * getStyleThompsonFactor(item.key),
    }
  })
  return pickWeightedStreams(weighted, count)
}

let cachedHotKeywords: string[] = []
export const getRandomHotKeywords = async (): Promise<string[]> => {
  try {
    const resources = get(resourceList).resources
    const hotResources = (resources.hotSearch ?? []) as Array<{ extensionId?: string; id?: string }>
    const sources = hotResources
      .filter((s): s is { extensionId: string; id: string } => !!s?.extensionId && !!s?.id)
      .map((s) => ({ extensionId: s.extensionId, id: s.id }))
    for (const source of pickRandom(sources, 2)) {
      try {
        const list = await Promise.race([
          getHotSearchData(source.extensionId, source.id),
          new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 2000)),
        ])
        const keywords = list.map((k) => k.trim()).filter((k) => k && !/dj|remix|伴奏|铃声/i.test(k))
        if (keywords.length) {
          cachedHotKeywords = keywords
          return pickRandom(keywords, 4)
        }
      } catch {}
    }
  } catch {}
  return cachedHotKeywords.length ? pickRandom(cachedHotKeywords, 4) : pickRandom(FALLBACK_EXPLORE_KEYWORDS, 4)
}

// 曲风电台查询：2 条曲风关键词（不限歌手，发现池外同曲风歌）+ 1 位自生长池歌手 + 2 位曲风歌手池里的歌手
export const buildStyleQueries = (data: RadioData, styleKey: string): RadioQuery[] => {
  const preset = RADIO_STYLES.find((item) => item.key === styleKey)
  const style = preset?.style ?? preset?.pool ?? styleKey
  const artists = preset?.artists?.length
    ? preset.artists
    : (STYLE_STREAM_POOLS.find((p) => p.key === (preset?.pool ?? styleKey))?.artists ?? [])
  const queries: RadioQuery[] = []
  for (const keyword of pickRandom(preset?.keywords ?? [], 2)) {
    // 每隔几轮翻到第 2 页，拿同一关键词下更深的结果
    queries.push({ text: keyword, style, isTag: true, page: Math.random() < 0.4 ? 2 : 1 })
  }
  const curThemeId = themeIdOf(radioRuntime.themeKind ?? 'style', radioRuntime.themeKey ?? styleKey)
  const curatedNorms = new Set(artists.map((a) => normalizeTag(a)))
  const discovered = pickDiscoveredArtist(curThemeId, curatedNorms)
  if (discovered) queries.push({ text: discovered, style })
  if (!artists.length) return uniqQueries(queries)
  const singerAffinity = buildSingerAffinity(data)
  const chosen = new Set<string>()
  const poolSlots = discovered ? 2 : 3
  for (let i = 0; i < poolSlots && chosen.size < artists.length; i++) {
    const artist = pickExploreArtistFrom(
      artists.filter((a) => !chosen.has(a)),
      singerAffinity
    )
    if (!artist) break
    chosen.add(artist)
    queries.push({ text: artist, style })
  }
  return uniqQueries(queries)
}

// 场景/心情电台查询：2 条主题关键词（不限歌手）+ 1 位自生长池歌手 + 2 位该主题歌手池里的歌手
export const buildPresetQueries = (data: RadioData, preset: RadioPreset): RadioQuery[] => {
  const singerAffinity = buildSingerAffinity(data)
  const queries: RadioQuery[] = []
  for (const keyword of pickRandom(preset.keywords, 2)) {
    queries.push({ text: keyword, style: preset.style, isTag: true, page: Math.random() < 0.4 ? 2 : 1 })
  }
  const curThemeId = themeIdOf(radioRuntime.themeKind ?? 'scene', radioRuntime.themeKey ?? preset.key)
  const curatedNorms = new Set(preset.artists.map((a) => normalizeTag(a)))
  const discovered = pickDiscoveredArtist(curThemeId, curatedNorms)
  if (discovered) queries.push({ text: discovered, style: preset.style })
  const chosen = new Set<string>()
  const poolSlots = discovered ? 2 : 3
  for (let i = 0; i < poolSlots && chosen.size < preset.artists.length; i++) {
    const artist = pickExploreArtistFrom(
      preset.artists.filter((a) => !chosen.has(a)),
      singerAffinity
    )
    if (!artist) break
    chosen.add(artist)
    queries.push({ text: artist, style: preset.style })
  }
  return uniqQueries(queries)
}

export const buildThemeQueries = (data: RadioData): RadioQuery[] => {
  if (!radioRuntime.themeKind || !radioRuntime.themeKey) return []
  if (radioRuntime.themeKind === 'style') return buildStyleQueries(data, radioRuntime.themeKey)
  const preset =
    radioRuntime.themeKind === 'scene'
      ? RADIO_SCENES.find((item) => item.key === radioRuntime.themeKey)
      : RADIO_MOODS.find((item) => item.key === radioRuntime.themeKey)
  return preset ? buildPresetQueries(data, preset) : []
}

// 最近爱听锚点：从最近常听 / 高评分歌里抽一个锚点，扩展到「同歌手其他歌 → 同文件夹歌手 → 同风格池歌手」
export const buildRecentAnchorQuery = (data: RadioData, existing: RadioQuery[]): RadioQuery | null => {
  try {
    const used = new Set(existing.map((q) => q.text))
    interface Anchor {
      singer: string
      style: string
      folder: string
    }
    const anchors: Anchor[] = []
    const toAnchor = (song: { name?: string; singer?: string }, id?: string): Anchor | null => {
      if (!song.singer) return null
      let folder = id ? (data.folderMap.get(id) ?? '') : ''
      if (!folder) {
        const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
        for (const s of data.allSongs) {
          const k = `${normalizeTitle(s.name ?? '', s.singer)}::${normalizeSingerKey(s.singer ?? '')}`
          if (k === key) {
            folder = data.folderMap.get(s.id) ?? ''
            break
          }
        }
      }
      const style = inferStyleFromSinger(song.singer) || inferStyleFromFolder(folder)
      return { singer: song.singer, style, folder }
    }
    // 最近常听（播放统计的近窗口热歌）
    for (const item of data.recentSongs.slice(0, 8)) {
      const anchor = toAnchor(item)
      if (anchor) anchors.push(anchor)
    }
    // 本地曲库里评分 >= 4 的歌
    const ratings = ratingState.ratings
    for (const song of data.allSongs) {
      if ((ratings[song.id] ?? 0) >= 4) {
        const anchor = toAnchor(song, song.id)
        if (anchor) anchors.push(anchor)
      }
    }
    if (!anchors.length) return null
    const anchor = pickRandom(anchors, 1)[0]!
    const style = anchor.style || 'taste'
    // 1) 锚点歌手的其他歌
    const singerCandidates = splitSingers(anchor.singer).filter(
      (s) => !used.has(s) && !radioRuntime.recentQuerySingers.includes(s)
    )
    const anchorSinger = pickRandom(singerCandidates, 1)[0]
    if (anchorSinger) {
      console.log('[radio] anchor query', { type: 'singer', anchor: anchor.singer, query: anchorSinger })
      return { text: anchorSinger, style }
    }
    // 2) 同文件夹里的其他歌手
    if (anchor.folder) {
      const peers: string[] = []
      for (const s of data.allSongs) {
        if (data.folderMap.get(s.id) !== anchor.folder) continue
        for (const part of splitSingers(s.singer ?? '')) {
          if (used.has(part) || radioRuntime.recentQuerySingers.includes(part)) continue
          if (!peers.includes(part)) peers.push(part)
        }
      }
      const peer = pickRandom(peers, 1)[0]
      if (peer) {
        console.log('[radio] anchor query', { type: 'folder', anchor: anchor.singer, query: peer })
        return { text: peer, style }
      }
    }
    // 3) 同风格池歌手
    const pool = STYLE_STREAM_POOLS.find((p) => p.key === anchor.style)
    if (pool) {
      const artist = pickExploreArtistFrom(pool.artists.filter((a) => !used.has(a)))
      if (artist) {
        console.log('[radio] anchor query', { type: 'style', anchor: anchor.singer, query: artist })
        return { text: artist, style: anchor.style }
      }
    }
    return null
  } catch {
    return null
  }
}

export const buildSearchQueries = async (
  data: RadioData,
  heartbeatClues: AnyListen.Music.MusicInfo[] | null
): Promise<RadioQuery[]> => {
  const { singers, tags } = buildTasteKeywords(data)
  const clues = heartbeatClues && heartbeatClues.length ? heartbeatClues : null
  const heartbeatClue = clues?.[0] ?? null
  if (!clues && radioRuntime.themeKind) {
    // 曲风/场景/心情电台：所有查询都限定在该主题的歌手池（场景/心情另有 1 条主题关键词），结果自然全部属于同一主题
    const result = buildThemeQueries(data)
    for (const q of result) if (!q.isTag) rememberQuerySinger(q.text)
    console.log('[radio] theme brain', {
      kind: radioRuntime.themeKind,
      key: radioRuntime.themeKey,
      queries: result.map((q) => `${q.text}${q.isTag ? '#tag' : ''}[${q.style}]`).join(' | '),
    })
    return result
  }
  if (heartbeatClue) {
    // 心动 V2：先给每条线索做「语种 + 曲风 + 分类文件夹」画像，再按语种选搜索池——
    // 英文线索只搜欧美歌手池，粤语线索只搜粤语歌手池，中文线索走同分类/偏好分类；
    // 每条查询带真实曲风标签，供候选过滤与相似度打分使用
    const clueList = clues ?? [heartbeatClue]
    const profiles = clueList.map((clue) => getClueProfile(clue, data.folderMap, data.allSongs))
    const primary = profiles[0]!
    const primaryLang = primary.lang
    const primaryStyle = primary.style
    const clueSingerNorms = new Set(
      clueList.flatMap((c) => splitSingers(c.singer ?? '').map((s) => normalizeTag(s)).filter(Boolean))
    )
    const queries: RadioQuery[] = []
    // 本地曲库已有很多的歌手优先级调低：搜索结果大量会被本地去重吃掉，换没听过的歌手才有新歌
    const localSingerNorms = new Set<string>()
    for (const s of data.allSongs) {
      for (const part of splitSingers(s.singer ?? '')) {
        const norm = normalizeTag(part)
        if (norm) localSingerNorms.add(norm)
      }
    }
    const addPoolArtist = (poolKey: string, style = poolKey) => {
      const pool = STYLE_STREAM_POOLS.find((p) => p.key === poolKey)
      if (!pool) return
      const artists = pool.artists.filter((a) => {
        const norm = normalizeTag(a)
        return !clueSingerNorms.has(norm) && !radioRuntime.recentQuerySingers.includes(a)
      })
      const fresh = artists.filter((a) => !localSingerNorms.has(normalizeTag(a)))
      const pickFrom = fresh.length ? fresh : artists.length ? artists : pool.artists
      const artist = pickRandom(pickFrom, 1)[0]
      if (artist) queries.push({ text: artist, style })
    }
    const addFolderPeers = (profile: ClueProfile, style: string) => {
      if (!profile.folder) return
      const tagStyle = style || 'heartbeat'
      queries.push({ text: profile.folder, isTag: true, style: tagStyle })
      const peers: string[] = []
      for (const s of data.allSongs) {
        if (data.folderMap.get(s.id) !== profile.folder) continue
        for (const part of splitSingers(s.singer ?? '')) {
          const key = part.trim()
          if (!key) continue
          const norm = normalizeTag(key)
          if (clueSingerNorms.has(norm) || radioRuntime.recentQuerySingers.includes(key)) continue
          if (!peers.some((p) => normalizeTag(p) === norm)) peers.push(key)
        }
      }
      if (peers.length) {
        const peer = pickRandom(peers, 1)[0]
        if (peer) queries.push({ text: peer, style: tagStyle })
      }
    }
    const primaryPoolStyle =
      primaryStyle || (primaryLang === 'en' ? 'western' : primaryLang === 'ja' || primaryLang === 'ko' ? 'other' : '')

    if (primaryLang === 'en') {
      if (primary.folder) queries.push({ text: primary.folder, isTag: true, style: 'western' })
      addPoolArtist(primaryStyle === 'country' ? 'country' : 'western')
      addPoolArtist('western')
      if (Math.random() < 0.4) addPoolArtist('country')
    } else if (primaryLang === 'yue') {
      if (primary.folder) addFolderPeers(primary, 'cantonese')
      addPoolArtist('cantonese')
      addPoolArtist('cantonese')
    } else if (primaryLang === 'zh') {
      if (primary.folder) addFolderPeers(primary, primaryPoolStyle || 'heartbeat')
      const styleKey = primaryStyle || (Math.random() < 0.5 ? 'pop' : 'guofeng')
      // 线索歌不在歌手池里时，把所选搜索流作为它的有效曲风（同曲风匹配才有依据）
      if (!primary.style) {
        primary.style = styleKey
        setSongStyle(primary.song, styleKey)
      }
      addPoolArtist(styleKey)
      if (!primary.folder) addPoolArtist('pop')
      if (queries.length < 3) addPoolArtist(styleKey)
    } else if (primaryLang === 'ja' || primaryLang === 'ko') {
      const pool = primaryLang === 'ja' ? JA_ARTISTS : KO_ARTISTS
      const fresh = pool.filter((a) => !radioRuntime.recentQuerySingers.includes(a) && !clueSingerNorms.has(normalizeTag(a)))
      const artist = pickRandom(fresh.length ? fresh : pool, 1)[0]
      if (artist) queries.push({ text: artist, style: 'other' })
      if (primary.folder) queries.push({ text: primary.folder, isTag: true, style: 'other' })
    } else if (primaryPoolStyle) {
      if (primary.folder) addFolderPeers(primary, primaryPoolStyle)
      addPoolArtist(primaryPoolStyle)
    }
    // 附加线索：每条补 1 个查询，按它自己的语种/曲风选歌
    for (const profile of profiles.slice(1)) {
      const styleHint = profile.style || (profile.lang === 'en' ? 'western' : profile.lang === 'yue' ? 'cantonese' : '')
      if (profile.lang === 'ja' || profile.lang === 'ko') {
        const pool = profile.lang === 'ja' ? JA_ARTISTS : KO_ARTISTS
        const artist = pickRandom(pool, 1)[0]
        if (artist) queries.push({ text: artist, style: 'other' })
      } else if (styleHint) {
        addPoolArtist(styleHint)
      } else if (profile.folder) {
        queries.push({ text: profile.folder, isTag: true, style: 'heartbeat' })
      }
    }
    // 无法判定语种/曲风：退回通用探索歌手，保证队列不空
    if (!queries.length) {
      const artist =
        pickRandom(EXPLORE_ARTISTS.filter((a) => !radioRuntime.recentQuerySingers.includes(a)), 1)[0] ??
        pickRandom(EXPLORE_ARTISTS, 1)[0]
      if (artist) queries.push({ text: artist, style: 'pop' })
    }
    const result = uniqQueries(queries).slice(0, 5)
    for (const q of result) if (!q.isTag) rememberQuerySinger(q.text)
    console.log('[radio] heartbeat brain', {
      clues: profiles.map((p) => ({
        name: p.song.name,
        singer: p.song.singer,
        lang: p.lang,
        style: p.style,
        folder: p.folder,
      })),
      queries: result.map((q) => `${q.text}${q.isTag ? '#tag' : ''}[${q.style}]`).join(' | '),
    })
    return result
  }
  // 个人模式：多风格路混合 —— 按「口味向量（收藏/评分/播放/曲库曲风）× 风格反馈」抽 3 个偏好风格池
  // （华语流行/粤语/国风/英文/说唱/乡村）+ 1 个「其他风格」池，每路按歌手亲和度加权抽一个搜索种子；
  // 各流结果在排队时轮流交错，保证风格混合
  const styleTaste = computeTasteStyleWeights(data)
  const singerAffinity = buildSingerAffinity(data)
  const queries: RadioQuery[] = []
  for (const pool of pickStyleStreamPools(3, styleTaste)) {
    const artist = pickExploreArtistFrom(pool.artists, singerAffinity)
    if (artist) queries.push({ text: artist, style: pool.key })
  }
  // 最近爱听锚点：从最近常听/高评分歌扩展 1 条查询，让电台跟着这两天的口味走
  const anchorQuery = buildRecentAnchorQuery(data, queries)
  let anchorIndex = -1
  if (anchorQuery) {
    anchorIndex = queries.length
    queries.push(anchorQuery)
  } else {
    const otherArtist = pickExploreArtistFrom(OTHER_EXPLORE_ARTISTS)
    if (otherArtist) queries.push({ text: otherArtist, style: 'other' })
  }
  // 偶尔（30%）把一路换成个人偏好（收藏歌手或本地曲风 tag），保留个性化（不覆盖锚点）
  if (queries.length && Math.random() < 0.3) {
    const replaceIdx = queries.length - 1 === anchorIndex && queries.length > 1 ? queries.length - 2 : queries.length - 1
    const freshSingers = singers.filter((s) => !radioRuntime.recentQuerySingers.includes(s.name) && s.name !== queries[replaceIdx]?.text)
    const singerQuery = pickWeightedKeyword(freshSingers.length ? freshSingers : singers, 1)[0] ?? ''
    const freshTag = pickRandom(tags, 1)[0]?.name ?? ''
    if (singerQuery) queries[replaceIdx] = { text: singerQuery, style: 'taste' }
    else if (freshTag) queries[replaceIdx] = { text: freshTag, isTag: true, style: 'taste' }
  }
  const result = uniqQueries(queries).slice(0, 4)
  for (const q of result) if (!q.isTag) rememberQuerySinger(q.text)
  return result
}

export const uniqQueries = (queries: RadioQuery[]): RadioQuery[] => {
  const seen = new Set<string>()
  const result: RadioQuery[] = []
  for (const query of queries) {
    const text = query.text.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    result.push({
      text,
      isTag: query.isTag,
      ...(query.style ? { style: query.style } : {}),
      ...(query.page ? { page: query.page } : {}),
    })
  }
  return result
}


/** 预热时从云端同步「文件夹→曲风」映射：只写本地缓存，不回写云端（行为与原逻辑一致） */
export const applyFolderStyleOverridesFromCloud = (map: Record<string, string>) => {
  folderStyleOverrides = { ...map }
  try {
    localStorage.setItem(FOLDER_STYLE_KEY, JSON.stringify(folderStyleOverrides))
  } catch {}
}
