// 电台打分权重：个人偏好（收藏/评分/播放/歌手/专辑/文件夹）× 心动相似度 × 平台健康度 × 反馈/软信号/会话信号
import { hasDislike } from '@/modules/dislikeList/store/actions'
import { ratingState } from '@/modules/rating/state.svelte'

import {
  getHeartbeatAvoidMultiplier,
  getHeartbeatSingerMultiplier,
  getSingerCoPenaltyMultiplier,
  getSingerFeedbackMultiplier,
  getSongFeedbackMultiplier,
  getSongStyle,
} from './feedback'
import { getPlatformHealth, getSongPlatform } from './platformHealth'
import { inferStyleFromSinger, normalizeTag, normalizeTitle, splitSingers } from './queueRules'
import type { RadioData } from './radioData'
import { heartbeatContextKey, themeContextKey } from './runtime'
import { getSessionMultiplier } from './sessionSignals'
import { getSoftWeightMultiplier } from './softReduce'
import { radioState, type RadioMode, type RadioReason } from './state.svelte'
import { computeHeartbeatMatch, getClueProfile, getSongLang, type ClueProfile, type HeartbeatMatchResult } from './tasteQueries'

const MIN_REASON_CONTRIB = 0.5

export const buildWeights = (
  songs: AnyListen.Music.MusicInfo[],
  mode: RadioMode,
  data: RadioData,
  reasons?: Record<string, RadioReason>,
  heartbeatClues: AnyListen.Music.MusicInfo[] = []
): number[] => {
  const heartbeat = heartbeatClues.length > 0
  const { folderMap, titleCounts, allSongs } = data
  const isPersonal = mode !== 'random'
  const ratings = ratingState.ratings
  const favoriteIds = new Set(isPersonal ? data.loveSongs.map((m) => m.id) : [])
  const playCountMap = new Map<string, number>()
  const recentPlayMap = new Map<string, number>()
  if (isPersonal) {
    for (const item of data.statsSongs) playCountMap.set(`${item.name} ${item.singer}`, item.count)
    for (const item of data.recentSongs) recentPlayMap.set(`${item.name} ${item.singer}`, item.count)
  }

  // 每首歌的直接偏好分（收藏 / 评分 / 播放次数；近 30 天的播放按 2 倍权重计，形成时间衰减）
  const directPrefs = new Map<string, number>()
  if (isPersonal) {
    for (const song of allSongs) {
      let pref = 0
      if (favoriteIds.has(song.id)) pref += 2.5
      const rating = ratings[song.id] ?? 0
      if (rating > 0) pref += (rating - 3) * 1.2
      const plays = playCountMap.get(`${song.name} ${song.singer}`) ?? 0
      const recentPlays = recentPlayMap.get(`${song.name} ${song.singer}`) ?? 0
      const effPlays = plays + recentPlays * 2
      if (effPlays > 0) pref += Math.min(3.0, Math.log2(1 + effPlays) * 0.5)
      directPrefs.set(song.id, pref)
    }
  }

  // 风格/属性偏好：从收藏、评分、播放行为聚合出对歌手、专辑、文件夹分类的偏爱
  interface SignalAgg {
    sum: number
    count: number
  }
  const singerSignals = new Map<string, SignalAgg>()
  const albumSignals = new Map<string, SignalAgg>()
  const folderSignals = new Map<string, SignalAgg>()
  const addSignal = (map: Map<string, SignalAgg>, key: string, value: number) => {
    if (!key) return
    const info = map.get(key)
    if (info) {
      info.sum += value
      info.count++
    } else {
      map.set(key, { sum: value, count: 1 })
    }
  }
  if (isPersonal) {
    for (const song of allSongs) {
      const signal = Math.max(0, directPrefs.get(song.id) ?? 0) + 0.35
      for (const singer of splitSingers(song.singer)) addSignal(singerSignals, normalizeTag(singer), signal)
      addSignal(albumSignals, normalizeTag(song.meta.albumName), signal)
      addSignal(folderSignals, folderMap.get(song.id) ?? '', signal)
    }
  }
  const affinity = (info?: SignalAgg) => (info ? (info.sum + 0.3) / (info.count + 1) : 0)

  const lovedSingerSet = new Set<string>()
  if (isPersonal) {
    for (const song of data.loveSongs) {
      for (const s of splitSingers(song.singer ?? '')) lovedSingerSet.add(normalizeTag(s))
    }
  }

  // 心动线索画像（多线索）：语种 + 曲风 + 本地分类文件夹
  const clueProfiles: ClueProfile[] = heartbeatClues.map((clue) => getClueProfile(clue, folderMap, allSongs))
  const heartbeatLearnCtx = heartbeatClues.length ? heartbeatContextKey(heartbeatClues) : ''

  return songs.map((song) => {
    if (hasDislike(song)) return 0
    let score = 3
    let bestVal = 0
    let bestReason: RadioReason = clueProfiles.length
      ? { kind: 'heartbeatMatch', num: 0, value: '', clue: clueProfiles[0]!.song.name }
      : { kind: isPersonal ? 'fallback' : 'hot' }
    const consider = (add: number, reason: RadioReason) => {
      if (add < MIN_REASON_CONTRIB || add <= bestVal) return
      bestVal = add
      bestReason = reason
    }
    if (isPersonal) {
      score += directPrefs.get(song.id) ?? 0
      const rating = ratings[song.id] ?? 0
      if (rating >= 4) consider((rating - 3) * 1.2, { kind: 'rated', num: rating })
      const singerParts = splitSingers(song.singer).map(normalizeTag)
      if (singerParts.length) {
        const singerAff = Math.max(...singerParts.map((s) => affinity(singerSignals.get(s))))
        const isLovedSinger = singerParts.some((s) => lovedSingerSet.has(s))
        // 歌手层面适度加权即可：同一歌手大量歌曲的刷屏由 diverseWeightedOrder 的歌手配额与稀释控制
        const singerAdd = singerAff * (isLovedSinger && heartbeat ? 1.2 : 0.7)
        score += singerAdd
        consider(singerAdd, {
          kind: isLovedSinger ? 'lovedSinger' : 'singer',
          value: song.singer,
        })
      }
      const album = normalizeTag(song.meta.albumName)
      if (album) {
        const albumAff = affinity(albumSignals.get(album))
        score += albumAff * 1.3
        consider(albumAff * 1.3, { kind: 'album', value: song.meta.albumName })
      }
      const folder = folderMap.get(song.id) ?? ''
      if (folder) {
        const folderAff = affinity(folderSignals.get(folder))
        score += folderAff * 1.6
        consider(folderAff * 1.6, { kind: 'folder', value: folder })
      }
      // 随机探索：每次生成给每首歌一个随机扰动，避免结果几乎固定、增加新鲜感
      score *= 0.55 + Math.random() * 0.9
    }
    if (clueProfiles.length) {
      // 心动 V2：真相似度打分（语种 + 曲风 + 分类文件夹 + 歌手谱系），多线索取「加权相似度」最高的一条
      const folder = folderMap.get(song.id) ?? ''
      const singerStyle = inferStyleFromSinger(song.singer)
      const songLang = getSongLang(song, singerStyle)
      let bestWeighted = 0
      let bestClue: ClueProfile | null = null
      let bestMatch: HeartbeatMatchResult | null = null
      for (const clueProfile of clueProfiles) {
        const match = computeHeartbeatMatch(song, clueProfile, folder)
        const weight = radioState.heartbeatClueWeights[clueProfile.song.id] ?? 1
        const weighted = Math.min(1.1, match.norm * weight)
        if (weighted > bestWeighted) {
          bestWeighted = weighted
          bestClue = clueProfile
          bestMatch = match
        }
      }
      if (bestClue && bestMatch) {
        const add = 0.8 + bestWeighted * 6
        score += add
        consider(add, {
          kind: 'heartbeatMatch',
          num: Math.min(99, Math.round(bestWeighted * 100)),
          value: bestMatch.detail,
          clue: bestClue.song.name,
        })
      }
      // 心动学习：按线索风格上下文记住哪些歌手被听完 / 被快跳；心动里的「不喜欢」是更强的信号
      score *= getHeartbeatSingerMultiplier(heartbeatLearnCtx, song.singer)
      score *= getHeartbeatAvoidMultiplier(heartbeatLearnCtx, song.singer, getSongStyle(song) || singerStyle, songLang)
    }
    // 平台健康度加权：当前好用的平台（如取链稳定）的歌更靠前，坏源权重压低
    const platform = getSongPlatform(song)
    if (platform) score *= 0.3 + getPlatformHealth(platform)
    // 听歌反馈闭环：听完/收藏加权，快跳/切歌降权（跨会话记忆，14 天半衰期）；相近歌手负反馈连坐
    score *=
      getSingerFeedbackMultiplier(song.singer) *
      getSongFeedbackMultiplier(song) *
      getSingerCoPenaltyMultiplier(song.singer)
    // 主题电台的「不喜欢」学习：在某个曲风/场景/心情里点名不喜欢的歌手/风格/语种，同主题后续排歌降权
    const themeCtx = themeContextKey()
    if (themeCtx) {
      const avoidStyle = getSongStyle(song) || inferStyleFromSinger(song.singer)
      score *= getHeartbeatAvoidMultiplier(themeCtx, song, avoidStyle, getSongLang(song, avoidStyle))
    }
    // 同一首歌的多个版本（不同现场/翻唱/专辑）：按版本数均摊降权，避免几十首其实全是同曲目的版本
    const versionCount = titleCounts.get(normalizeTitle(song.name ?? '', song.singer)) ?? 1
    if (versionCount > 1) score /= versionCount
    const finalScore = Math.max(0.05, score)
    // 三档软信号（版本 / 歌手 / 歌曲）只降低之后电台生成时的权重，不写入 dislike 规则
    const weighted = isPersonal ? finalScore * getSoftWeightMultiplier(song) : finalScore
    if (reasons) reasons[song.id] = bestReason
    // 会话弱负反馈（快跳）：只影响本会话内的重新打分
    return weighted * getSessionMultiplier(song)
  })
}

