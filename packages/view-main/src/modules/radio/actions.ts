import { get } from 'svelte/store'

import { LIST_IDS } from '@any-listen/common/constants'
import { createPlayMusicInfoList } from '@any-listen/common/tools'
import { RADIO_OTHER_EXPLORE_ARTISTS as OTHER_EXPLORE_ARTISTS } from '@any-listen/common/radioPools'

import { showNotify } from '@/components/apis/notify'
import { hasDislike } from '@/modules/dislikeList/store/actions'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { play, skipNext, stop } from '@/modules/player/actions'
import { clearAudioPriming, primeAudioElement } from '@/plugins/player'
import { addPlayListMusic, getListPlaySeq, playList, removePlayListMusic } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'
import { ratingState } from '@/modules/rating/state.svelte'
import { search } from '@/modules/resource/search/music/actions'
import { updateSetting } from '@/modules/setting/store/action'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'

import { buildUrl } from '@any-listen/web'

import { appState } from '@/modules/app/store/state'
import { getMusicUrl } from '@/modules/player/store/playerRemoteAction'

import {
  getAdaptiveMmrLambda,
  getHeartbeatAvoidMultiplier,
  getHeartbeatSingerMultiplier,
  getSingerCoPenaltyMultiplier,
  getSingerFeedbackMultiplier,
  getSongFeedbackMultiplier,
  getSongStyle,
  isRecentlyPlayed,
  bumpStyleFeedback,
  recordHeartbeatDislike,
  recordSingerCoPenalty,
  revertHeartbeatDislike,
  setHeartbeatLearningContext,
  setSongStyle,
  syncFeedbackWithCloud,
} from './feedback'
import { recordStyleBandit } from './bandit'
import { mineThemeArtists, removeDiscoveredThemeArtist } from './themeArtistPool'
import { loadCandidatePool, loadLocalCandidatePool, saveCandidatePool } from './candidatePool'
import { mmrOrder } from './similarity'
import { getExtensionConfigValues, updateExtensionSettings } from '@/shared/ipc/extension'
import { ensureRadioSourceProbe, getPlatformHealth, getSongPlatform, isPlatformAccepted, recordPlatformResult } from './platformHealth'
import { getSessionMultiplier, ignoreNextFastSkip, resetSessionSignals } from './sessionSignals'
import {
  addSoftSignal,
  appendDislikeLog,
  getSoftWeightMultiplier,
  getVersionKey,
  isSingerTempMuted,
  loadSoftSignals,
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
  radioRuntime,
  rememberQuerySinger,
  syncHeartbeatState,
  themeContextKey,
  themeIdOf,
  type PlayMethod,
} from './runtime'
import {
  acceptIntoTracker,
  arrangeEnergyArc,
  canonicalSingerTag,
  createQueueTracker,
  diverseWeightedOrder,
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
  trackerAllows,
  trackerAllowsLoose,
  weightShuffleOrder,
  type QueueTracker,
} from './queueRules'
export { inferStyleFromSinger }
import { classifySong, collectRadioDataCached, EMPTY_RADIO_DATA, getCachedRadioData, type RadioData } from './radioData'
import {
  getRadioMusicSearchSources,
  isUsableOnlineSong,
  MIN_RADIO_INTERVAL_SECONDS,
  parseIntervalSeconds,
  SEARCH_TASK_WAIT,
  searchOnlineSongs,
  waitWithFallback,
  type RadioQuery,
  type RadioQueryResult,
} from './songSearch'
import {
  applyFolderStyleOverridesFromCloud,
  buildSearchQueries,
  buildThemeQueries,
  computeHeartbeatMatch,
  detectSongLang,
  getClueProfile,
  getSongLang,
  inferStyleFromFolder,
  pickExploreArtistFrom,
  resolveClueFolder,
  type ClueProfile,
  type HeartbeatMatchResult,
} from './tasteQueries'
export { getFolderStyleOverrides, setFolderStyleOverrides } from './tasteQueries'

const heartbeatContextKey = (clues: AnyListen.Music.MusicInfo[]): string =>
  Array.from(new Set(clues.map((clue) => inferStyleFromSinger(clue.singer) || normalizeTag(clue.singer)).filter(Boolean)))
    .sort()
    .join(',')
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
let replenishing = false
let radioBuildSeq = 0
const sessionOnlineSingers = new Set<string>()

const getPlayMethod = () => settingState.setting['player.togglePlayMethod']


const MIN_REASON_CONTRIB = 0.5

const buildWeights = (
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

// 一份队列里同一歌手默认最多 1 首、同一歌名（含翻唱/不同版本）默认最多 1 首
const POOL_MAX_PER_SINGER = 8
const POOL_MAX_PER_TITLE = 4
const collectOnlineCandidates = (
  results: AnyListen.Music.MusicInfoOnline[],
  data: RadioData,
  reliableOnly = true
): { songs: AnyListen.Music.MusicInfo[]; rareSongs: AnyListen.Music.MusicInfo[]; drops: Record<string, number> } => {
  const songs: AnyListen.Music.MusicInfo[] = []
  const rareSongs: AnyListen.Music.MusicInfo[] = []
  const drops: Record<string, number> = { platform: 0, recent: 0, local: 0, ban: 0, cap: 0, noTitle: 0 }
  const seen = new Set<string>()
  const poolSingerCounts = new Map<string, number>()
  const poolTitleCounts = new Map<string, number>()
  for (const item of results) {
    if (!item?.name) continue
    if (reliableOnly) {
      // 按平台健康度自适应过滤：最近总失败/取不了链的平台先不进电台队列
      const platform = getSongPlatform(item)
      if (platform && !isPlatformAccepted(platform)) {
        drops.platform!++
        continue
      }
    }
    // 近期已听保护：24 小时内听过的歌不再进电台
    if (isRecentlyPlayed(item)) {
      drops.recent!++
      continue
    }
    for (const part of splitSingers(item.singer ?? '')) {
      const name = part.trim()
      if (name) sessionOnlineSingers.add(name)
    }
    const title = normalizeTitle(item.name, item.singer)
    if (!title) {
      drops.noTitle!++
      continue
    }
    const key = `${title}::${normalizeSingerKey(item.singer ?? '')}`
    // 本地曲库已有的歌（含被禁的）不再重复出现在线版本
    if (seen.has(key) || data.localKeys.has(key)) {
      drops.local!++
      continue
    }
    seen.add(key)
    const kind = classifySong(title, item.singer ?? '', data.exclusions)
    if (kind === 'ban') {
      drops.ban!++
      continue
    }
    // 候选池预修剪：单歌手、单歌名在池子里最多各留 3 首，防止某歌手/某歌名的搜索结果淹没其他歌
    const singerKeys = splitSingers(item.singer ?? '').map(canonicalSingerTag).filter(Boolean)
    if ((poolTitleCounts.get(title) ?? 0) >= POOL_MAX_PER_TITLE || singerKeys.some((k) => (poolSingerCounts.get(k) ?? 0) >= POOL_MAX_PER_SINGER)) {
      drops.cap!++
      continue
    }
    poolTitleCounts.set(title, (poolTitleCounts.get(title) ?? 0) + 1)
    for (const k of singerKeys) poolSingerCounts.set(k, (poolSingerCounts.get(k) ?? 0) + 1)
    if (kind === 'rare') rareSongs.push(item)
    else songs.push(item)
  }
  return { songs, rareSongs, drops }
}

// 心动模式硬性去噪：现场/翻唱/remix/剪辑片段等一律不要
const HEARTBEAT_JUNK_RXP =
  /\blive\b|現場|现场|演唱会|翻唱|cover|remix|\bdj\b|nightcore|slowed|sped\s*up|加速版|降速|片段|试听|剪辑|高能|来电|铃声|伴奏|纯音乐|instrumental|karaoke|串烧|鬼畜|mashup|reverb|0\.8x|1\.2x/i
// 心动模式剔除「太像」的：同歌手 / 同专辑 / 同曲名翻唱版本（支持多线索），
// 同时做语种保护（英文线索不会混进中文歌）与片段/垃圾版过滤
const filterHeartbeatCandidates = (
  cands: { songs: AnyListen.Music.MusicInfo[]; rareSongs: AnyListen.Music.MusicInfo[] },
  heartbeatClues: AnyListen.Music.MusicInfo[] | null,
  data?: RadioData,
  queryStyle?: string
) => {
  if (!heartbeatClues || !heartbeatClues.length) return cands
  const profiles = heartbeatClues.map((clue) =>
    getClueProfile(clue, data?.folderMap ?? new Map<string, string>(), data?.allSongs ?? [clue])
  )
  const clueLangs = new Set(profiles.map((p) => p.lang).filter((lang) => lang !== 'unknown'))
  const styleHint = queryStyle && queryStyle !== 'heartbeat' && queryStyle !== 'taste' ? queryStyle : undefined
  const langAllowed = (song: AnyListen.Music.MusicInfo) => {
    if (!clueLangs.size) return true
    const candLang = getSongLang(song, styleHint)
    if (candLang === 'unknown') return true
    if (candLang === 'zh' || candLang === 'yue') return clueLangs.has('zh') || clueLangs.has('yue')
    return clueLangs.has(candLang)
  }
  const clueInfos = profiles.map((p) => ({
    title: normalizeTitle(p.song.name ?? '', p.song.singer ?? ''),
    album: normalizeTag(p.song.meta?.albumName),
    singers: splitSingers(p.song.singer ?? '').map(normalizeTag).filter(Boolean),
  }))
  const isTooClose = (song: AnyListen.Music.MusicInfo) => {
    if (HEARTBEAT_JUNK_RXP.test(`${song.name ?? ''} ${song.singer ?? ''}`)) return true
    const interval = parseIntervalSeconds((song as { interval?: string }).interval)
    if (interval != null && interval < MIN_RADIO_INTERVAL_SECONDS) return true
    const singers = splitSingers(song.singer ?? '').map(normalizeTag)
    const title = normalizeTitle(song.name ?? '', song.singer)
    const album = normalizeTag(song.meta.albumName)
    return clueInfos.some((clue) => {
      if (clue.singers.length && singers.some((s) => clue.singers.some((c) => s === c || s.includes(c) || c.includes(s)))) {
        return true
      }
      if (clue.title && isSameTitleNorm(title, clue.title)) return true
      if (clue.album && album && album === clue.album) return true
      return false
    })
  }
  return {
    songs: cands.songs.filter((song) => !isTooClose(song) && langAllowed(song)),
    rareSongs: [],
  }
}

// 按查询分路收集候选：每条搜索流一个池（用于交错混排风格）
interface StreamPool {
  style: string
  songs: AnyListen.Music.MusicInfo[]
}
const collectStreamPools = (
  queryResults: RadioQueryResult[],
  data: RadioData,
  heartbeatClues: AnyListen.Music.MusicInfo[] | null,
  reliableOnly = true
): StreamPool[] => {
  const streams: StreamPool[] = []
  const seenKeys = new Set<string>()
  for (const { query, list } of queryResults) {
    if (!list.length) continue
    const onlineCands = collectOnlineCandidates(list, data, reliableOnly)
    const cands = filterHeartbeatCandidates(onlineCands, heartbeatClues, data, query.style)
    if (heartbeatClues) {
      console.log(
        '[radio] hb stream ' +
          JSON.stringify({
            q: query.text,
            style: query.style ?? 'other',
            raw: list.length,
            online: onlineCands.songs.length,
            kept: cands.songs.length,
            drops: onlineCands.drops,
          })
      )
    }
    const songs = cands.songs.filter((song) => {
      const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
      if (seenKeys.has(key)) return false
      seenKeys.add(key)
      return true
    })
    if (songs.length) {
      const style = query.style ?? 'other'
      for (const song of songs) setSongStyle(song, style)
      // 主题电台的关键词搜索结果：挖出未收录歌手扩充自生长池（下次批次直接按歌手搜索）
      if (query.isTag && radioRuntime.themeKind && radioRuntime.themeKey && !heartbeatClues) {
        mineThemeArtists(themeIdOf(radioRuntime.themeKind, radioRuntime.themeKey), songs, query.text)
      }
      streams.push({ style, songs })
    }
  }
  return streams
}

// 队列尾部追加串行化：回填 / 补给 / 探索是并发跑的，各自用旧快照算 tracker 会互相踩踏，
// 导致同一个歌手的歌被多个批次同时追加到队尾；这里加锁并在锁内按最新队列重新过一遍规则
let radioAppendChain: Promise<void> = Promise.resolve()
const withRadioAppendLock = (task: () => Promise<void>): Promise<void> => {
  const run = radioAppendChain.then(task, task)
  radioAppendChain = run.catch(() => {})
  return run
}
const filterAppendable = (songs: AnyListen.Music.MusicInfo[]): AnyListen.Music.MusicInfo[] => {
  const tracker = createQueueTracker(playerState.playList)
  const accepted: AnyListen.Music.MusicInfo[] = []
  const rejected: AnyListen.Music.MusicInfo[] = []
  for (const song of songs) {
    if (!trackerAllows(tracker, song, tracker.nextIdx)) {
      rejected.push(song)
      continue
    }
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
    accepted.push(song)
  }
  // 严格规则没吃下的用宽松规则补位，避免候选少时整批被丢光
  for (const song of rejected) {
    if (!trackerAllowsLoose(tracker, song, tracker.nextIdx)) continue
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
    accepted.push(song)
  }
  return accepted
}

interface RadioBatch {
  queue: AnyListen.Music.MusicInfo[]
  data: RadioData
  usedKeys: Set<string>
  /** 剩余候选（按交错顺序），播放开始后在后台继续预检补进队列 */
  remaining?: AnyListen.Music.MusicInfo[]
}

const appendExplorationSongs = async (
  listId: string,
  data: RadioData,
  _usedKeys: Set<string>,
  probeCount: number
): Promise<void> => {
  if (probeCount <= 0) return
  try {
    const exploreArtist = pickExploreArtistFrom(OTHER_EXPLORE_ARTISTS)
    if (!exploreArtist) return
    rememberQuerySinger(exploreArtist)
    const results = await searchOnlineSongs([{ text: exploreArtist }])
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const cands = collectOnlineCandidates(results[0]?.list ?? [], data).songs
    for (const song of cands) setSongStyle(song, 'other')
    const tracker = createQueueTracker(playerState.playList)
    const batch: AnyListen.Music.MusicInfo[] = []
    const ruleRejected: AnyListen.Music.MusicInfo[] = []
    for (const song of cands) {
      if (batch.length >= probeCount) break
      if (!trackerAllows(tracker, song, tracker.nextIdx)) {
        ruleRejected.push(song)
        continue
      }
      if (!(await preflightMusicUrl(song))) continue
      acceptIntoTracker(tracker, song, tracker.nextIdx)
      tracker.nextIdx++
      batch.push(song)
    }
    if (batch.length < probeCount && ruleRejected.length) {
      for (const song of ruleRejected) {
        if (batch.length >= probeCount) break
        if (!trackerAllowsLoose(tracker, song, tracker.nextIdx)) continue
        if (!(await preflightMusicUrl(song))) continue
        acceptIntoTracker(tracker, song, tracker.nextIdx)
        tracker.nextIdx++
        batch.push(song)
      }
    }
    if (!batch.length) return
    await withRadioAppendLock(async () => {
      if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
      const finalBatch = filterAppendable(batch)
      if (!finalBatch.length) return
      const newItems = createPlayMusicInfoList({
        musicInfos: finalBatch,
        listId,
        source: playerState.playInfo.source,
        playLater: false,
      })
      await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
      for (const song of finalBatch) radioState.reasons[song.id] = { kind: 'explore' }
      console.log(`[radio] explore appended ${finalBatch.length}`)
    })
  } catch (err) {
    console.warn('[radio] exploration failed', err)
  }
}

// 进电台队列前的逐首预检：能拿到可用播放链接的歌才入队，避免播到一半才发现连接失败被换掉
// 实际拉一下音频流（Range 0-1 字节探测），确认链接真的能出声而不只是「解析出了个 URL」，
// 顺带从 Content-Range / Content-Length 读总字节数，做片段时长的第二道校验
interface StreamCheck {
  ok: boolean
  bytes: number | null
}
// 双保险时长校验：小于该体积的音频按片段处理（约 1 分钟低码率 / 更短的片段）
const MIN_AUDIO_BYTES = 800_000
const STREAM_PROBE_CHUNK = 16384
const STREAM_PROBE_MIN_BYTES = 4096
interface StreamProbeResult {
  ok: boolean
  total: number | null
}
// 真正读取一小段音频流：只拿到响应头不算通过（很多坏链会 200 后正文卡死/秒断，播到一半才卡几秒然后被跳过）
const probeStreamRange = async (finalUrl: string, range: string, timeoutMs: number): Promise<StreamProbeResult> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(finalUrl, { headers: { Range: range }, signal: controller.signal })
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    let total: number | null = null
    const rangeTotal = res.headers.get('content-range')?.match(/\/(\d+)\s*$/)
    if (rangeTotal) {
      const parsed = parseInt(rangeTotal[1]!, 10)
      if (!Number.isNaN(parsed)) total = parsed
    } else if (res.status === 200) {
      const len = parseInt(res.headers.get('content-length') ?? '', 10)
      if (!Number.isNaN(len)) total = len
    }
    const statusOk =
      (res.status === 200 || res.status === 206) && !contentType.includes('json') && !contentType.startsWith('text/')
    if (!statusOk) {
      void res.body?.cancel?.().catch(() => {})
      return { ok: false, total }
    }
    // 期望收到的字节数：小范围抽检（如中段 1KB）按请求量算门槛，不能统一按 4KB 判否则中段探测永远失败
    const rangeMatch = range.match(/bytes=(\d+)-(\d+)/)
    const requested = rangeMatch ? parseInt(rangeMatch[2]!, 10) - parseInt(rangeMatch[1]!, 10) + 1 : STREAM_PROBE_CHUNK
    const minBytes = Math.min(STREAM_PROBE_MIN_BYTES, requested > 0 ? requested : STREAM_PROBE_MIN_BYTES)
    let received = 0
    const reader = res.body?.getReader()
    if (reader) {
      try {
        while (received < STREAM_PROBE_CHUNK) {
          const { done, value } = await reader.read()
          if (done) break
          received += value?.byteLength ?? 0
        }
      } catch {
        // 读取过程被中断按失败处理
      }
      void reader.cancel().catch(() => {})
    } else {
      try {
        received = (await res.arrayBuffer()).byteLength
      } catch {}
    }
    return { ok: received >= minBytes, total }
  } catch {
    return { ok: false, total: null }
  } finally {
    clearTimeout(timer)
  }
}
const verifyStreamable = async (url: string): Promise<StreamCheck> => {
  try {
    const finalUrl = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
    const first = await probeStreamRange(finalUrl, `bytes=0-${STREAM_PROBE_CHUNK - 1}`, 6000)
    if (!first.ok) return { ok: false, bytes: null }
    // 总大小已知且足够长时再抽测中段：剔除只能开头、后半段是死链/卡死的音源
    if (first.total != null && first.total > 300_000) {
      const midStart = Math.floor(first.total * 0.5)
      const mid = await probeStreamRange(finalUrl, `bytes=${midStart}-${midStart + 1023}`, 4500)
      if (!mid.ok) return { ok: false, bytes: first.total }
    }
    return { ok: true, bytes: first.total }
  } catch {
    return { ok: false, bytes: null }
  }
}
// 预检单曲取链最长等 8 秒（慢/挂的源没耐心等，直接换下一首候选，别把整批预检拖住）
const PREFLIGHT_RESOLVE_TIMEOUT = 8_000
const withResolveTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('preflight timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
// 预检取链并发限流：一次性并发太多会让源插件超时被重置（插件「xx」调用超时），
// 反而导致取链失败/卡顿；这里全局限制同时进行的取链请求数
let preflightResolving = 0
const preflightResolveQueue: Array<() => void> = []
const PREFLIGHT_RESOLVE_CONCURRENCY = 2
const runPreflightResolve = async (task: () => Promise<{ url: string }>): Promise<{ url: string }> => {
  if (preflightResolving >= PREFLIGHT_RESOLVE_CONCURRENCY) {
    await new Promise<void>((resolve) => preflightResolveQueue.push(resolve))
  }
  preflightResolving++
  try {
    return await task()
  } finally {
    preflightResolving--
    const next = preflightResolveQueue.shift()
    if (next) next()
  }
}
// 预检结果缓存 30 分钟：同一首歌不用反复测
const PREFLIGHT_CACHE_KEY = 'radioPreflightCache2'
const PREFLIGHT_CACHE_TTL = 30 * 60 * 1000
let preflightCache: Record<string, { ok: boolean; at: number }> = (() => {
  try {
    const raw = localStorage.getItem(PREFLIGHT_CACHE_KEY)
    const data = raw ? (JSON.parse(raw) as Record<string, { ok: boolean; at: number }>) : {}
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
})()
const savePreflightCache = () => {
  const now = Date.now()
  const entries = Object.entries(preflightCache)
    .filter(([, entry]) => now - entry.at < PREFLIGHT_CACHE_TTL)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 600)
  preflightCache = Object.fromEntries(entries)
  try {
    localStorage.setItem(PREFLIGHT_CACHE_KEY, JSON.stringify(preflightCache))
  } catch {}
}
// 预检结果上云共享（跨设备复用）：loader 扩展配置 key radioPreflightCloud
const PREFLIGHT_CLOUD_KEY = 'radioPreflightCloud2'
let preflightCloudLoaded = false
let preflightCloudLoadedAt = 0
let preflightCloudLoading: Promise<void> | null = null
const loadPreflightCloud = (): Promise<void> => {
  // 5 分钟内不重复拉取；之后允许再同步一次，拿到其它设备新预检出来的可播歌
  if (preflightCloudLoaded && Date.now() - preflightCloudLoadedAt < 5 * 60 * 1000) return Promise.resolve()
  if (preflightCloudLoading) return preflightCloudLoading
  preflightCloudLoading = (async () => {
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [PREFLIGHT_CLOUD_KEY])) as Record<string, unknown>
      const cloud = cfg[PREFLIGHT_CLOUD_KEY] as Record<string, { ok?: unknown; at?: unknown }> | undefined
      if (cloud && typeof cloud === 'object') {
        let merged = 0
        for (const [id, entry] of Object.entries(cloud)) {
          if (!entry || typeof entry.ok !== 'boolean' || typeof entry.at !== 'number') continue
          const local = preflightCache[id]
          if (!local || entry.at > local.at) {
            preflightCache[id] = { ok: entry.ok, at: entry.at }
            merged++
          }
        }
        if (merged) savePreflightCache()
      }
    } catch {}
    preflightCloudLoaded = true
    preflightCloudLoadedAt = Date.now()
    preflightCloudLoading = null
  })()
  return preflightCloudLoading
}
let lastPreflightCloudPush = 0
let preflightPushTimer: number | null = null
const pushPreflightCloud = () => {
  // 延迟 2.5 秒再写云端（避开开播瞬间的 IPC 队列）
  if (preflightPushTimer != null) return
  preflightPushTimer = window.setTimeout(() => {
    preflightPushTimer = null
    if (Date.now() - lastPreflightCloudPush < 60_000) return
    lastPreflightCloudPush = Date.now()
    const now = Date.now()
    const entries = Object.entries(preflightCache)
      .filter(([, entry]) => now - entry.at < PREFLIGHT_CACHE_TTL)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 400)
    void updateExtensionSettings('musicfree-source-loader', { [PREFLIGHT_CLOUD_KEY]: Object.fromEntries(entries) }).catch(() => {})
  }, 2500)
}
const inflightPreflight = new Map<string, Promise<boolean>>()
// 跨平台兜底：同歌换一个平台取链（搜索结果里同歌名同歌手的其它平台版本，缓存查一次）
const altSourceLookup = new Map<string, Promise<AnyListen.Music.MusicInfoOnline | null>>()
const findAlternativeMusicInfo = (song: AnyListen.Music.MusicInfo): Promise<AnyListen.Music.MusicInfoOnline | null> => {
  if (song.isLocal) return Promise.resolve(null)
  const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
  const cached = altSourceLookup.get(key)
  if (cached) return cached
  const task = (async () => {
    try {
      const sources = getRadioMusicSearchSources()
      if (!sources.length) return null
      const query = `${song.name ?? ''} ${song.singer ?? ''}`.trim()
      if (!query) return null
      const source = sources[0]!
      const list = await waitWithFallback(
        (async () => {
          const { promise } = search(source.extensionId, source.id, query, '', 1, 20)
          const res = await promise
          return (res.list ?? []).filter(isUsableOnlineSong)
        })(),
        6000,
        [] as AnyListen.Music.MusicInfoOnline[]
      )
      const title = normalizeTitle(song.name ?? '', song.singer)
      const currentPlatform = getSongPlatform(song)
      return (
        list.find((item) => {
          if (getSongPlatform(item) === currentPlatform) return false
          if (normalizeTitle(item.name ?? '', item.singer) !== title) return false
          if (!isSameSinger(item.singer ?? '', song.singer ?? '')) return false
          return isPlatformAccepted(getSongPlatform(item))
        }) ?? null
      )
    } catch {
      return null
    }
  })()
  altSourceLookup.set(key, task)
  return task
}
const preflightMusicUrl = (song: AnyListen.Music.MusicInfo): Promise<boolean> => {
  const cacheKey = song.id
  const cached = preflightCache[cacheKey]
  if (cached && Date.now() - cached.at < PREFLIGHT_CACHE_TTL) return Promise.resolve(cached.ok)
  const inflight = inflightPreflight.get(cacheKey)
  if (inflight) return inflight
  const task = (async () => {
    const platform = getSongPlatform(song)
    let ok = false
    const tryResolve = async (info: AnyListen.Music.MusicInfo): Promise<boolean> => {
      try {
        const { url } = await runPreflightResolve(() =>
          withResolveTimeout(getMusicUrl({ musicInfo: info }), PREFLIGHT_RESOLVE_TIMEOUT)
        )
        if (!url) return false
        const check = await verifyStreamable(url)
        return check.ok && (check.bytes == null || check.bytes >= MIN_AUDIO_BYTES)
      } catch {
        return false
      }
    }
    try {
      ok = await tryResolve(song)
      recordPlatformResult(platform, ok)
      if (!ok) {
        // 跨平台兜底：同歌换一个平台再取链；成功则把歌曲的取链信息换成备选平台版本
        const alt = await findAlternativeMusicInfo(song)
        if (alt) {
          const altPlatform = getSongPlatform(alt)
          const altOk = await tryResolve(alt)
          recordPlatformResult(altPlatform, altOk)
          if (altOk) {
            ;(song as { meta: unknown }).meta = { ...alt.meta }
            ok = true
            console.log('[radio] cross-platform fallback ok:', song.name, '-', song.singer, '->', altPlatform)
          }
        }
      }
    } catch {
      recordPlatformResult(platform, false)
    }
    preflightCache[cacheKey] = { ok, at: Date.now() }
    savePreflightCache()
    return ok
  })()
  inflightPreflight.set(cacheKey, task)
  void task.finally(() => {
    inflightPreflight.delete(cacheKey)
  })
  return task
}
/** 按顺序并发（每批 16 首）预检取链，取到 want 首可用的为止；尽量保持同歌手/同歌名不重复 */
interface PreflightOutcome {
  accepted: AnyListen.Music.MusicInfo[]
  consumed: number
}
/** 按顺序并发（每批 16 首）预检取链+流探测，取到 want 首可用的为止；按 tracker 规则收歌（不满足规则直接跳过，宁少不浑） */
const preflightPlayableBatch = async (
  ordered: AnyListen.Music.MusicInfo[],
  want: number,
  tracker: QueueTracker
): Promise<PreflightOutcome> => {
  const accepted: AnyListen.Music.MusicInfo[] = []
  const ruleRejected: AnyListen.Music.MusicInfo[] = []
  // 滑动窗口预检：谁先出结果先看谁，凑够 want 首立即返回，不再等慢歌/整批 Promise.all
  const MAX_INFLIGHT = 4
  let nextStart = 0
  let consumed = 0
  const inFlight: Array<{ idx: number; promise: Promise<{ idx: number; ok: boolean }> }> = []
  const pump = () => {
    while (inFlight.length < MAX_INFLIGHT && nextStart < ordered.length) {
      const idx = nextStart++
      inFlight.push({ idx, promise: preflightMusicUrl(ordered[idx]!).then((ok) => ({ idx, ok })) })
    }
  }
  pump()
  while (inFlight.length && accepted.length < want) {
    const { idx, ok } = await Promise.race(inFlight.map((entry) => entry.promise))
    const pos = inFlight.findIndex((entry) => entry.idx === idx)
    if (pos >= 0) inFlight.splice(pos, 1)
    consumed = Math.max(consumed, idx + 1)
    pump()
    if (!ok) continue
    const song = ordered[idx]!
    if (!trackerAllows(tracker, song, tracker.nextIdx)) {
      ruleRejected.push(song)
      continue
    }
    accepted.push(song)
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
  }
  // 候选池太小（严格规则凑不满 want）时，用宽松规则从「可播但被规则拒掉」的歌里补位
  if (accepted.length < want && ruleRejected.length) {
    for (const song of ruleRejected) {
      if (accepted.length >= want) break
      if (!trackerAllowsLoose(tracker, song, tracker.nextIdx)) continue
      acceptIntoTracker(tracker, song, tracker.nextIdx)
      tracker.nextIdx++
      accepted.push(song)
    }
  }
  console.log('[radio] preflight done', {
    want,
    accepted: accepted.length,
    rejected: ruleRejected.length,
    checked: consumed,
    total: ordered.length,
  })
  pushPreflightCloud()
  return { accepted, consumed: Math.min(Math.max(consumed, 0), ordered.length) }
}
/** 快速预检（快速通道用）：小批并发开测，谁先通过谁先入批（不等慢的），凑够 want 首立即返回；整批最多等 4.5 秒 */
const preflightFastBatch = async (
  ordered: AnyListen.Music.MusicInfo[],
  want: number,
  tracker: QueueTracker
): Promise<{ accepted: AnyListen.Music.MusicInfo[]; remaining: AnyListen.Music.MusicInfo[] }> => {
  const accepted: AnyListen.Music.MusicInfo[] = []
  const acceptedIds = new Set<string>()
  const CHUNK = 4
  // 总预算 5 秒：缓存没命中时不再一轮轮等满 2.5s×6 批（15s），超时先返回让上层走未验证兜底立即开播
  const deadline = Date.now() + 5000
  for (let i = 0; i < ordered.length && accepted.length < want; i += CHUNK) {
    if (i > 0 && Date.now() > deadline) break
    const chunk = ordered.slice(i, i + CHUNK)
    await new Promise<void>((resolve) => {
      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        resolve()
      }
      const timer = setTimeout(finish, 2500)
      void Promise.all(
        chunk.map(async (song) => {
          const ok = await preflightMusicUrl(song)
          if (finished || !ok) return
          if (acceptedIds.has(song.id)) return
          if (!trackerAllows(tracker, song, tracker.nextIdx)) return
          acceptIntoTracker(tracker, song, tracker.nextIdx)
          tracker.nextIdx++
          accepted.push(song)
          acceptedIds.add(song.id)
          if (accepted.length >= want) {
            clearTimeout(timer)
            finish()
          }
        })
      ).then(() => {
        clearTimeout(timer)
        finish()
      })
    })
    // 快速通道不贪多：拿到至少 1 首就够开播（剩下的交给后台补），不再等下一批
    if (accepted.length >= 1) break
  }
  pushPreflightCloud()
  const remaining = ordered.filter((song) => !acceptedIds.has(song.id))
  return { accepted, remaining }
}

const warmPoolPreflight = async (songs: AnyListen.Music.MusicInfo[]): Promise<void> => {
  for (let i = 0; i < songs.length; i += 4) {
    // 用户开始用电台了就让路，别和开播抢预检并发
    if (radioState.active || radioState.building) return
    await Promise.all(songs.slice(i, i + 4).map((song) => preflightMusicUrl(song).catch(() => false)))
  }
  pushPreflightCloud()
}

const refreshCandidatePoolInBackground = async (data: RadioData): Promise<void> => {
  try {
    if (radioState.heartbeat || radioRuntime.themeKind) return
    const queries = await buildSearchQueries(data, null)
    const queryResults = await searchOnlineSongs(queries)
    const streams = collectStreamPools(queryResults, data, null)
    if (!streams.length) return
    const ordered = interleaveOrderedStreams(
      streams
        .map((pool) => weightShuffleOrder(pool.songs, buildWeights(pool.songs, radioState.mode, data, undefined, [])))
        .filter((list) => list.length)
    )
    if (!ordered.length) return
    const diversified = mmrOrder(ordered, { lambda: getAdaptiveMmrLambda() })
    saveCandidatePool(diversified)
    console.log('[radio] pool refreshed in background', diversified.length)
    // 后台预检池子前 16 首并回写预检缓存（下次进电台快速通道可直接命中）
    void warmPoolPreflight(diversified.slice(0, 16))
  } catch (err) {
    console.warn('[radio] pool refresh failed', err)
  }
}

// 开播后空闲补齐曲库数据缓存 + 刷新候选池（放到播放稳定后，避免和开播的 DB 写入抢 DB worker）
const refreshRadioDataAfterPlayback = async (): Promise<void> => {
  try {
    if (!radioState.active) return
    await Promise.all([loadSoftSignals(true), collectRadioDataCached()])
    if (!radioState.active) return
    const fullData = await collectRadioDataCached()
    void refreshCandidatePoolInBackground(fullData)
  } catch {}
}

const buildRadioQueue = async (heartbeatClues: AnyListen.Music.MusicInfo[] | null): Promise<RadioBatch> => {
  const t0 = Date.now()
  const clues = heartbeatClues && heartbeatClues.length ? heartbeatClues : null
  setHeartbeatLearningContext(clues ? heartbeatContextKey(clues) : '')
  radioState.reasons = {}
  const reasons = radioState.reasons
  const keyOf = (song: AnyListen.Music.MusicInfo) =>
    `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
  // 预检云缓存先到先用（最多等 250ms，不等满）
  await Promise.race([
    loadPreflightCloud().catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 250)
    }),
  ])
  // 超快通道（非心动、非主题电台）：本地候选池足够 → 不等曲库/探源/搜索，直接用池子并发预检出一批可播的歌（秒开），
  // 曲库数据、探源、反馈上云、搜索全部放后台补齐。曲风/场景/心情电台必须限定主题，不能复用混合风格的候选池
  if (!clues && !radioRuntime.themeKind) {
    let localPool = loadLocalCandidatePool(32)
    if (localPool.length < 6) {
      // 本机候选池为空/过期时用云端共享候选池兜底（另一台设备预热过 / 本机刚启动还没预热完）
      localPool = await loadCandidatePool(32).catch(() => [])
    }
    if (localPool.length >= 6) {
      const seen = new Set<string>()
      const poolSongs: AnyListen.Music.MusicInfo[] = []
      const cachedData = getCachedRadioData()
      const fastData = cachedData ?? EMPTY_RADIO_DATA
      const hasFastData = !!cachedData
      for (const song of localPool) {
        const key = keyOf(song)
        if (seen.has(key)) continue
        if (isSingerTempMuted(song.singer)) continue
        if (hasFastData) {
          // 候选池是之前预生成的，可能滞后：重新核对已收藏/已下载/本地曲库排除表
          const title = normalizeTitle(song.name ?? '', song.singer)
          if (fastData.localKeys.has(`${title}::${normalizeSingerKey(song.singer ?? '')}`)) continue
          if (classifySong(title, song.singer ?? '', fastData.exclusions) !== 'none') continue
        }
        seen.add(key)
        poolSongs.push(song)
        if (poolSongs.length >= 32) break
      }
      if (poolSongs.length >= 6) {
        // 池内已知可播（预检缓存 ok）的歌太少时，等一下云端预检缓存（另一台设备预热的结果）再排
        const luckyInPool = () => {
          const now = Date.now()
          return poolSongs.filter((song) => {
            const entry = preflightCache[song.id]
            return !!entry && entry.ok && now - entry.at < PREFLIGHT_CACHE_TTL
          }).length
        }
        if (luckyInPool() < Math.min(4, poolSongs.length)) {
          await Promise.race([
            loadPreflightCloud().catch(() => {}),
            new Promise<void>((resolve) => {
              setTimeout(resolve, 900)
            }),
          ])
        }
        const poolStreams = new Map<string, AnyListen.Music.MusicInfo[]>()
        for (const song of poolSongs) {
          const style = getSongStyle(song) || 'other'
          const list = poolStreams.get(style)
          if (list) list.push(song)
          else poolStreams.set(style, [song])
        }
        const poolOrdered = Array.from(poolStreams.values())
          .map((list) => weightShuffleOrder(list, buildWeights(list, radioState.mode, fastData, reasons, [])))
          .filter((list) => list.length)
        const diversifiedPool = arrangeEnergyArc(
          mmrOrder(interleaveOrderedStreams(poolOrdered), { lambda: getAdaptiveMmrLambda() })
        )
        // 预检顺序：已知可播（预检缓存 ok）优先，其次快的平台优先，慢平台靠后，保证首曲尽快拿到链接
        const isCachedOk = (song: AnyListen.Music.MusicInfo) => {
          const cached = preflightCache[song.id]
          return !!cached && cached.ok && Date.now() - cached.at < PREFLIGHT_CACHE_TTL
        }
        const fastOrder = [...diversifiedPool].sort((a, b) => {
          const ca = isCachedOk(a) ? 1 : 0
          const cb = isCachedOk(b) ? 1 : 0
          if (ca !== cb) return cb - ca
          return getPlatformHealth(getSongPlatform(b)) - getPlatformHealth(getSongPlatform(a))
        })
        const trackerFast = createQueueTracker()
        // 预检缓存命中时是瞬时的：一次凑 4 首，开播瞬间待播就有货（缓存命不中时 5s 预算后走兜底）
        let preFast = await preflightFastBatch(fastOrder, 4, trackerFast)
        if (!preFast.accepted.length && fastOrder.length) {
          // 兜底：超时全没测出来时先用池子靠前且不违反歌手/歌名规则的歌开播（后台继续预检补队列）
          const trackerFb = createQueueTracker()
          const fb: AnyListen.Music.MusicInfo[] = []
          for (const song of fastOrder) {
            if (fb.length >= 2) break
            if (!trackerAllows(trackerFb, song, trackerFb.nextIdx)) continue
            acceptIntoTracker(trackerFb, song, trackerFb.nextIdx)
            trackerFb.nextIdx++
            fb.push(song)
          }
          const pickedIds = new Set(fb.map((song) => song.id))
          preFast = { accepted: fb, remaining: fastOrder.filter((song) => !pickedIds.has(song.id)) }
        }
        if (preFast.accepted.length >= 1) {
          console.log('[radio] fast path from candidate pool', {
            queue: preFast.accepted.length,
            pool: poolSongs.length,
            t: Date.now() - t0,
          })
          // 后台任务（探源/反馈上云/曲库数据）统一等开播后再做，见 playRadioQueue，避免和开播抢 IPC/DB
          const usedKeysFast = new Set(preFast.accepted.map(keyOf))
          return { queue: preFast.accepted, data: fastData, usedKeys: usedKeysFast, remaining: preFast.remaining }
        }
      }
    }
  }
  // 慢路径：正常收集曲库/探源/搜索
  const syncTask = Promise.race([
    syncFeedbackWithCloud().catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 1000)
    }),
  ])
  const preflightCloudTask = Promise.race([
    loadPreflightCloud().catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 700)
    }),
  ])
  const [, data] = await Promise.all([
    loadSoftSignals(true),
    collectRadioDataCached(),
    ensureRadioSourceProbe(),
    syncTask,
    preflightCloudTask,
  ])
  const t1 = Date.now()
  const queries = await buildSearchQueries(data, clues)
  console.log('[radio] queries', { queries: queries.map((q) => q.text).join(' | '), tPrep: t1 - t0, tQueries: Date.now() - t1 })
  let queryResults = await searchOnlineSongs(queries)
  let streams = collectStreamPools(queryResults, data, clues)
  const countStreams = () => streams.reduce((sum, pool) => sum + pool.songs.length, 0)
  const rawCount = () => queryResults.reduce((sum, r) => sum + r.list.length, 0)
  // 心动线索搜不到任何结果（如古典/英文曲名）时，退回常规偏好查询，保证还能生成队列
  if (!countStreams() && clues) {
    const fallbackQueries = await buildSearchQueries(data, null)
    queryResults = await searchOnlineSongs(fallbackQueries)
    streams = collectStreamPools(queryResults, data, clues)
  }
  // 曲风/场景/心情电台：第一轮歌手没搜到可用歌 → 换同一主题池里的另一批歌手再搜一次（不放宽到其他曲风）
  if (!countStreams() && !clues && radioRuntime.themeKind) {
    const retryQueries = buildThemeQueries(data)
    if (retryQueries.length) {
      for (const q of retryQueries) if (!q.isTag) rememberQuerySinger(q.text)
      queryResults = await searchOnlineSongs(retryQueries)
      streams = collectStreamPools(queryResults, data, clues)
    }
  }
  // 平台过滤后没歌了（小众查询）→ 放开平台限制兜底
  if (!countStreams() && rawCount()) {
    streams = collectStreamPools(queryResults, data, clues, false)
  }
  // 最后兜底：心动过滤也放开，避免空队列
  if (!countStreams() && rawCount()) {
    streams = collectStreamPools(queryResults, data, null, false)
  }
  console.log('[radio] search done', {
    raw: rawCount(),
    usable: countStreams(),
    streams: streams.length,
    tSearch: Date.now() - t1,
  })

  // 每路内部按权重随机排序，再按路轮流交错（流行→国风→粤语→英文→…循环）保证曲风混合
  const orderedStreams = streams
    .map((pool) => weightShuffleOrder(pool.songs, buildWeights(pool.songs, radioState.mode, data, reasons, clues ?? [])))
    .filter((list) => list.length)
  const interleaved = interleaveOrderedStreams(orderedStreams)
  if (clues) {
    const percents: number[] = []
    for (const pool of streams) {
      for (const song of pool.songs) {
        const reason = reasons[song.id]
        if (reason?.kind === 'heartbeatMatch') percents.push(reason.num ?? 0)
      }
    }
    if (percents.length) {
      const sum = percents.reduce((a, b) => a + b, 0)
      console.log('[radio] heartbeat match', {
        candidates: percents.length,
        avg: Math.round(sum / percents.length),
        min: Math.min(...percents),
        max: Math.max(...percents),
        streams: streams.map((pool) => `${pool.style}:${pool.songs.length}`).join(', '),
      })
    }
  }
  // 候选预生成池（上次剩下的好候选 / 云端共享池）：非心动/非主题电台优先复用，几乎瞬时出歌
  let combined = interleaved
  if (!clues && !radioRuntime.themeKind && interleaved.length) {
    const pooled = await loadCandidatePool(24).catch(() => [] as AnyListen.Music.MusicInfo[])
    if (pooled.length) {
      const seenKeys = new Set(interleaved.map(keyOf))
      const fresh = pooled.filter((song) => !seenKeys.has(keyOf(song)))
      if (fresh.length) {
        const poolStreams = new Map<string, AnyListen.Music.MusicInfo[]>()
        for (const song of fresh) {
          const style = getSongStyle(song) || 'other'
          const list = poolStreams.get(style)
          if (list) list.push(song)
          else poolStreams.set(style, [song])
        }
        const poolOrdered = Array.from(poolStreams.values())
          .map((list) => weightShuffleOrder(list, buildWeights(list, radioState.mode, data, reasons, [])))
          .filter((list) => list.length)
        const merged = [...interleaveOrderedStreams(poolOrdered), ...interleaved]
        const dedup: AnyListen.Music.MusicInfo[] = []
        const seen = new Set<string>()
        for (const song of merged) {
          const key = keyOf(song)
          if (seen.has(key)) continue
          seen.add(key)
          dedup.push(song)
        }
        combined = dedup
        console.log(`[radio] candidate pool reused ${fresh.length}`)
      }
    }
  }
  // 特征向量 MMR 多样性重排：避免同歌手 / 同流派 / 同名版本扎堆
  const mmrOrdered = mmrOrder(combined, { lambda: getAdaptiveMmrLambda() })
  // 个人电台：按能量曲线重新编排一批队列（高能开场 → 中段平缓 → 收尾上扬）
  const diversified = !clues && !radioRuntime.themeKind ? arrangeEnergyArc(mmrOrdered) : mmrOrdered
  // 已知可播（预检缓存 ok）的歌排前（稳定排序，组内顺序不变）：秒答复用，缩短凑够首批的等待
  const isPreflightOk = (song: AnyListen.Music.MusicInfo) => {
    const cached = preflightCache[song.id]
    return !!cached && cached.ok && Date.now() - cached.at < PREFLIGHT_CACHE_TTL
  }
  const preflightOrder = diversified.some(isPreflightOk)
    ? [...diversified].sort((a, b) => Number(isPreflightOk(b)) - Number(isPreflightOk(a)))
    : diversified
  // 边播边补：先预检 3 首（验证过能播）就开播，其余候选在后台继续预检补进队列，进电台等待大幅缩短
  const INITIAL_PREFLIGHT = 3
  const tracker = createQueueTracker()
  const pre = await preflightPlayableBatch(preflightOrder, INITIAL_PREFLIGHT, tracker)
  let batch = pre.accepted
  let remaining = preflightOrder.slice(pre.consumed)
  if (!batch.length && preflightOrder.length) {
    // 兜底也要遵守歌手/歌名规则，避免连着同一个歌手
    const trackerFb = createQueueTracker()
    for (const song of preflightOrder) {
      if (batch.length >= INITIAL_PREFLIGHT) break
      if (!trackerAllows(trackerFb, song, trackerFb.nextIdx)) continue
      acceptIntoTracker(trackerFb, song, trackerFb.nextIdx)
      trackerFb.nextIdx++
      batch.push(song)
    }
    const pickedIds = new Set(batch.map((song) => song.id))
    remaining = preflightOrder.filter((song) => !pickedIds.has(song.id))
  }
  if (remaining.length && !clues && !radioRuntime.themeKind) saveCandidatePool(remaining)
  const usedKeys = new Set(
    batch.map((m) => `${normalizeTitle(m.name ?? '', m.singer)}::${normalizeSingerKey(m.singer ?? '')}`)
  )
  return { queue: batch, data, usedKeys, remaining }
}

const isRadioPlayStale = (buildSeq: number, startSeq: number) => {
  const stale = buildSeq !== radioBuildSeq || !radioState.active || getListPlaySeq() !== startSeq
  if (stale) {
    console.log('[radio] stale abort', { buildSeq, radioBuildSeq, active: radioState.active, startSeq, seq: getListPlaySeq() })
  }
  return stale
}

/** 边播边补：把剩余候选在后台继续预检并按规则补进队列（不阻塞首曲播放） */
// 电台入队统一入口：不等 IPC ack 阻塞（remoteQueuePlayer 是串行队列，偶尔一次调用很慢会把
// 后续入队全堵住；实测 addPlayListMusic 卡过 70s）——最多等 2.5s，队列变更以服务端广播回显落地
const radioAppendPendingIds = new Set<string>()
const appendRadioSongs = async (
  listId: string,
  songs: AnyListen.Music.MusicInfo[],
  reasons?: Record<string, RadioReason>,
  label = 'replenish'
): Promise<number> => {
  let added = 0
  await withRadioAppendLock(async () => {
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const fresh = songs.filter((song) => !radioAppendPendingIds.has(song.id) && !isSingerTempMuted(song.singer))
    if (!fresh.length) return
    const finalBatch = filterAppendable(fresh)
    if (!finalBatch.length) return
    for (const song of finalBatch) radioAppendPendingIds.add(song.id)
    const newItems = createPlayMusicInfoList({
      musicInfos: finalBatch,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
    })
    added = finalBatch.length
    if (reasons) {
      for (const song of finalBatch) {
        const reason = reasons[song.id]
        if (reason) radioState.reasons[song.id] = reason
      }
    }
    const task = addPlayListMusic({ musics: newItems, pos: playerState.playList.length }).catch(() => {})
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        setTimeout(resolve, 2500)
      }),
    ])
    console.log(`[radio] ${label} appended ${finalBatch.length}`)
  })
  if (added) void prefetchUpcomingRadioAudio()
  return added
}

const fillRadioQueueBackground = async (
  listId: string,
  data: RadioData,
  remainder: AnyListen.Music.MusicInfo[],
  want: number
): Promise<void> => {
  if (want <= 0 || !remainder.length) return
  setRadioBuffering(true)
  try {
    // 分轮边预检边入队：每通过 ≤3 首立即追加（不等整批），待播实时增长
    let remaining = remainder
    let appended = 0
    for (let round = 0; round < 5 && appended < want && remaining.length; round++) {
      if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
      const tracker = createQueueTracker(playerState.playList)
      const pre = await preflightPlayableBatch(remaining, Math.min(3, want - appended), tracker)
      remaining = pre.consumed >= remaining.length ? [] : remaining.slice(Math.max(pre.consumed, 1))
      if (!pre.accepted.length) {
        if (!pre.consumed) break
        continue
      }
      appended += await appendRadioSongs(listId, pre.accepted, undefined, 'backfill')
    }
  } catch (err) {
    console.warn('[radio] backfill failed', err)
  } finally {
    setRadioBuffering(false)
  }
}

// 首首秒开：把后面最多 2 首在线歌的音频提前拉一遍，让 VPS 代理把整首歌写进缓存，切歌时毫秒级响应
let prefetchedItemIds = new Set<string>()
// 预取串行队列：一次只拉一首（并发下载会挤占取链通道，导致前台切歌解析 URL 变慢）
const prefetchQueue: AnyListen.Music.MusicInfo[] = []
let prefetchRunning = false
const runPrefetchQueue = async () => {
  if (prefetchRunning) return
  prefetchRunning = true
  try {
    while (prefetchQueue.length) {
      const info = prefetchQueue.shift()!
      try {
        const { url } = await getMusicUrl({ musicInfo: info }).catch(() => ({ url: '' }))
        if (!url) continue
        const finalUrl = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
        const res = await fetch(finalUrl)
        if (res.ok) await res.arrayBuffer().catch(() => {})
      } catch {}
    }
  } finally {
    prefetchRunning = false
  }
}
export const prefetchUpcomingRadioAudio = async () => {
  try {
    const list = playerState.playList
    const curItemId = playerState.playMusicInfo?.itemId
    if (!curItemId) return
    const idx = list.findIndex((m) => m.itemId === curItemId)
    if (idx < 0) return
    // 省流量模式不预取；蜂窝网络只预取下一首（WIFI 预取后 2 首）
    const conn = (navigator as unknown as { connection?: { type?: string; saveData?: boolean } }).connection
    if (conn?.saveData) return
    const maxAhead = conn?.type === 'cellular' ? 1 : 2
    if (prefetchedItemIds.size > 24) prefetchedItemIds = new Set()
    let started = 0
    for (let i = idx + 1; i < list.length && started < maxAhead; i++) {
      const next = list[i]
      if (!next || next.playLater) continue
      const info = next.musicInfo
      if (info.isLocal) continue
      if (prefetchedItemIds.has(next.itemId)) continue
      prefetchedItemIds.add(next.itemId)
      started++
      prefetchQueue.push(info)
    }
    if (prefetchQueue.length) void runPrefetchQueue()
  } catch {}
}

const playRadioQueue = async (): Promise<boolean> => {
  const buildSeq = ++radioBuildSeq
  const startSeq = getListPlaySeq()
  const { queue, data, usedKeys, remaining } = await buildRadioQueue(radioRuntime.heartbeatMode ? getActiveHeartbeatClues() : null)
  console.log('[radio] build done', { queue: queue.length, buildSeq, radioBuildSeq, active: radioState.active, startSeq, seq: getListPlaySeq() })
  // 构建期间用户可能已点了别的歌/切换了列表（电台已被置为未激活）或又发起了新的电台构建，此时放弃本次结果
  if (isRadioPlayStale(buildSeq, startSeq)) return false
  if (!queue.length) {
    showNotify('没有可播放的歌曲')
    return false
  }
  if (getPlayMethod() !== 'listLoop') await updateSetting({ 'player.togglePlayMethod': 'listLoop' })
  if (isRadioPlayStale(buildSeq, startSeq)) return false
  radioRuntime.radioSessionId++
  const listId = `radio_${Date.now()}_${radioRuntime.radioSessionId}`
  const tPlay = Date.now()
  await playList(listId, queue, 0, true)
  saveRadioQueueHistory(queue)
  console.log('[radio] playList resolved ms', Date.now() - tPlay)
  window.setTimeout(() => {
    void ensureRadioSourceProbe()
    void syncFeedbackWithCloud()
    void refreshRadioDataAfterPlayback()
  }, 3000)
  // 心动模式/主题电台不允许通用探索池灌入（会带来与线索/主题无关的歌）
  if (!radioRuntime.heartbeatMode && !radioRuntime.themeKind) {
    void appendExplorationSongs(listId, data, usedKeys, queue.length < 5 ? 0 : Math.max(2, Math.round(queue.length * 0.25)))
  }
  if (remaining?.length) {
    void fillRadioQueueBackground(listId, data, remaining, Math.max(0, (radioRuntime.themeKind ? 12 : 10) - queue.length))
  }
  return true
}

const REPLENISH_THRESHOLD = 6
const REPLENISH_BATCH_MAX = 10

// 后台补货/预检进行中计数（UI 显示「补货中…」）
let radioBufferingCount = 0
const setRadioBuffering = (on: boolean) => {
  radioBufferingCount = Math.max(0, radioBufferingCount + (on ? 1 : -1))
  radioState.buffering = radioBufferingCount > 0
}
let feedbackHintTimer: number | null = null
/** 听歌反馈提示（完整听完/快跳后短暂展示 4 秒） */
export const showRadioFeedbackHint = (text: string) => {
  radioState.feedbackHint = text
  if (feedbackHintTimer != null) window.clearTimeout(feedbackHintTimer)
  feedbackHintTimer = window.setTimeout(() => {
    feedbackHintTimer = null
    radioState.feedbackHint = ''
  }, 4000)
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
/** 手动「多来几首」：立即触发一轮补给（队列还很足也可以补） */
export const requestMoreRadioSongs = async () => {
  if (!radioState.active || radioState.building || replenishing) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  void replenishRadioQueue(listId)
}
// 电台历史（最近 10 次生成的队列，供回看）
const RADIO_HISTORY_KEY = 'radioQueueHistory'
export interface RadioHistoryEntry {
  at: number
  songs: Array<{ id: string; name: string; singer: string }>
}
export const getRadioQueueHistory = (): RadioHistoryEntry[] => {
  try {
    const raw = localStorage.getItem(RADIO_HISTORY_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(data) ? (data as RadioHistoryEntry[]) : []
  } catch {
    return []
  }
}
const saveRadioQueueHistory = (songs: AnyListen.Music.MusicInfo[]) => {
  try {
    const entry: RadioHistoryEntry = {
      at: Date.now(),
      songs: songs.slice(0, 12).map((m) => ({ id: m.id, name: m.name ?? '', singer: m.singer ?? '' })),
    }
    const next = [entry, ...getRadioQueueHistory()].slice(0, 10)
    localStorage.setItem(RADIO_HISTORY_KEY, JSON.stringify(next))
  } catch {}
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

export const checkReplenishRadioQueue = () => {
  if (!radioState.active || replenishing || radioState.building) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  const remaining = playerState.playList.length - 1 - playerState.playInfo.index
  // 主题电台（曲风/场景/心情）多补一些：队列更厚，每轮关键词/歌手轮换也能更快铺开
  const threshold = radioRuntime.themeKind ? 9 : REPLENISH_THRESHOLD
  if (remaining > threshold) return
  void replenishRadioQueue(listId)
}

const replenishRadioQueue = async (listId: string) => {
  if (replenishing) return
  replenishing = true
  setRadioBuffering(true)
  let appended = 0
  try {
    await Promise.all([loadSoftSignals(true), collectRadioDataCached(), ensureRadioSourceProbe()])
    const data = await collectRadioDataCached()
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    // 缓冲优先：候选池里已预检可播的歌立即入队（秒补），不够再走搜索（主题电台不用混合风格池）
    if (!radioRuntime.heartbeatMode && !radioRuntime.themeKind) {
      const poolCandidates = await loadCandidatePool(48).catch(() => [] as AnyListen.Music.MusicInfo[])
      if (poolCandidates.length) {
        const now = Date.now()
        const ready = poolCandidates.filter((song) => {
          const entry = preflightCache[song.id]
          return !!entry && entry.ok && now - entry.at < PREFLIGHT_CACHE_TTL
        })
        if (ready.length) {
          const poolReasons: Record<string, RadioReason> = {}
          for (const song of ready) poolReasons[song.id] = { kind: 'fallback' }
          appended += await appendRadioSongs(listId, ready.slice(0, 6), poolReasons, 'replenish(pool)')
        }
      }
      if (appended >= 6) return
    }
    const activeClues = radioRuntime.heartbeatMode ? getActiveHeartbeatClues() : null
    const queries = await buildSearchQueries(data, activeClues)
    const queryResults = await searchOnlineSongs(queries)
    let streams = collectStreamPools(queryResults, data, activeClues)
    const countStreams = () => streams.reduce((sum, pool) => sum + pool.songs.length, 0)
    if (!countStreams() && queryResults.some((r) => r.list.length)) {
      streams = collectStreamPools(queryResults, data, activeClues, false)
    }
    if (!countStreams()) return
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const batchReasons: Record<string, RadioReason> = {}
    const orderedStreams = streams
      .map((pool) =>
        weightShuffleOrder(
          pool.songs,
          buildWeights(pool.songs, radioState.mode, data, batchReasons, activeClues ?? [])
        )
      )
      .filter((list) => list.length)
    const interleaved = mmrOrder(interleaveOrderedStreams(orderedStreams), { lambda: getAdaptiveMmrLambda() })
    // 边预检边入队：每通过 3 首立即追加到待播（不等凑满），待播实时增长、不断流
    const batchMax = radioRuntime.themeKind ? 12 : REPLENISH_BATCH_MAX
    let remaining = interleaved
    for (let round = 0; round < 4 && appended < batchMax && remaining.length; round++) {
      if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
      const tracker = createQueueTracker(playerState.playList)
      const pre = await preflightPlayableBatch(remaining, 3, tracker)
      const nextOffset = Math.max(pre.consumed, pre.accepted.length ? 1 : 1)
      remaining = nextOffset >= remaining.length ? [] : remaining.slice(nextOffset)
      if (!pre.accepted.length) {
        if (!pre.consumed) break
        continue
      }
      appended += await appendRadioSongs(listId, pre.accepted, batchReasons, 'replenish')
    }
    if (appended > 0 && !radioRuntime.heartbeatMode && !radioRuntime.themeKind) {
      void appendExplorationSongs(listId, data, new Set<string>(), appended < 5 ? 0 : Math.max(2, Math.round(appended * 0.25)))
    }
  } catch (err) {
    console.warn('[radio] replenish failed', err)
  } finally {
    replenishing = false
    setRadioBuffering(false)
  }
  // 这一轮补完队列仍偏低（用户还在连切）：立刻再补一轮（上一轮没补到歌则不追，避免空转）
  if (appended > 0) checkReplenishRadioQueue()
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
        const entry = preflightCache[song.id]
        if (entry?.ok && now - entry.at < PREFLIGHT_CACHE_TTL) cachedOk++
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
        const missing = cachedPool.filter((song) => {
          const entry = preflightCache[song.id]
          return !entry || now - entry.at >= PREFLIGHT_CACHE_TTL
        })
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
