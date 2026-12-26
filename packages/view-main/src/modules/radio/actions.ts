import { get } from 'svelte/store'

import { LIST_IDS } from '@any-listen/common/constants'
import { createPlayMusicInfoList } from '@any-listen/common/tools'
import {
  RADIO_EXPLORE_ARTISTS as EXPLORE_ARTISTS,
  RADIO_OTHER_EXPLORE_ARTISTS as OTHER_EXPLORE_ARTISTS,
  RADIO_STYLE_POOLS as STYLE_STREAM_POOLS,
} from '@any-listen/common/radioPools'

import { showNotify } from '@/components/apis/notify'
import { hasDislike } from '@/modules/dislikeList/store/actions'
import { resourceList } from '@/modules/extension/reactive.svelte'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
import { play, skipNext, stop } from '@/modules/player/actions'
import { clearAudioPriming, primeAudioElement } from '@/plugins/player'
import { addPlayListMusic, getListPlaySeq, playList, removePlayListMusic } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'
import { ratingState } from '@/modules/rating/state.svelte'
import { getData as getHotSearchData } from '@/modules/resource/search/hot'
import { search } from '@/modules/resource/search/music/actions'
import { updateSetting } from '@/modules/setting/store/action'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { getDownloadedSongs, getPlayStatistics } from '@/shared/ipc/list'

import { buildUrl } from '@any-listen/web'

import { appState } from '@/modules/app/store/state'
import { getMusicUrl } from '@/modules/player/store/playerRemoteAction'

import {
  getAdaptiveMmrLambda,
  getExplorationRate,
  getStyleBias,
  getHeartbeatAvoidMultiplier,
  getHeartbeatSingerMultiplier,
  getSingerCoPenaltyMultiplier,
  getSingerFeedbackMultiplier,
  getSongFeedbackMultiplier,
  getSongStyle,
  getStyleFeedbackMultiplier,
  isRecentlyPlayed,
  bumpStyleFeedback,
  recordHeartbeatDislike,
  recordSingerCoPenalty,
  revertHeartbeatDislike,
  setHeartbeatLearningContext,
  setSongStyle,
  syncFeedbackWithCloud,
} from './feedback'
import { getArtistThompsonFactor, getStyleThompsonFactor, recordStyleBandit } from './bandit'
import { loadThemeArtistStore, saveThemeArtistStore } from './themeArtists'
import { loadCandidatePool, loadLocalCandidatePool, saveCandidatePool } from './candidatePool'
import { mmrOrder } from './similarity'
import { isCoverJunk, singerMatchesArtist } from './songFilter'
import { t2s } from './t2s'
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
import {
  JA_ARTISTS,
  KO_ARTISTS,
  RADIO_MOODS,
  RADIO_SCENES,
  RADIO_STYLES,
  getMoodLabel,
  getSceneLabel,
  getStyleLabel,
  type RadioPreset,
  type RadioThemeKind,
} from './themes'
import {
  radioState,
  saveRadioMode,
  type RadioDislikeReason,
  type RadioLastDislike,
  type RadioMode,
  type RadioReason,
} from './state.svelte'

type PlayMethod = AnyListen.AppSetting['player.togglePlayMethod']

let prevPlayMethod: PlayMethod | null = null
let radioSessionId = 0
let heartbeatMode = false
let heartbeatSongClue: AnyListen.Music.MusicInfo | null = null
// 心动多线索：主线索之外的附加线索（最多 4 条），线索可以是一组风格相近的歌
let heartbeatExtraClues: AnyListen.Music.MusicInfo[] = []
// 曲风/场景/心情电台的主题限定（与心动模式互斥）：非 null 时整批队列都限定在该主题
let themeKind: RadioThemeKind | null = null
let themeKey: string | null = null
const getActiveHeartbeatClues = (): AnyListen.Music.MusicInfo[] => {
  if (!heartbeatMode || !heartbeatSongClue) return []
  const all = [heartbeatSongClue, ...heartbeatExtraClues]
  const seen = new Set<string>()
  return all.filter((clue) => {
    if (!clue || seen.has(clue.id)) return false
    seen.add(clue.id)
    return true
  })
}
const heartbeatContextKey = (clues: AnyListen.Music.MusicInfo[]): string =>
  Array.from(new Set(clues.map((clue) => inferStyleFromSinger(clue.singer) || normalizeTag(clue.singer)).filter(Boolean)))
    .sort()
    .join(',')
const syncHeartbeatState = () => {
  const active = getActiveHeartbeatClues()
  radioState.heartbeatSong = heartbeatMode ? heartbeatSongClue : null
  radioState.heartbeatClues = active
}
/** 切出电台 / 普通列表时清掉心动运行时状态（init.ts 调用） */
export const resetRadioRuntimeHeartbeat = () => {
  heartbeatMode = false
  heartbeatSongClue = null
  heartbeatExtraClues = []
  themeKind = null
  themeKey = null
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
// 最近搜过的歌手：每轮生成轮换查询歌手，避免每次都搜同一歌手导致整页都是同一人的歌
const recentQuerySingers: string[] = []

const getPlayMethod = () => settingState.setting['player.togglePlayMethod']

const splitSingers = (singer: string) => singer.split(/[、,，&/／;；]+/).map((s) => s.trim()).filter(Boolean)

interface ExclusionEntry {
  title: string
  singer: string
}

interface RadioData {
  /** 本地正常候选歌曲（已排除收藏/下载列表内同歌名同歌手的歌） */
  songs: AnyListen.Music.MusicInfo[]
  /** 与收藏/下载列表同歌名、但不同歌手演绎的版本（只在电台里很偶尔出现） */
  rareSongs: AnyListen.Music.MusicInfo[]
  /** 本地曲库全部歌曲（用于聚合偏好信号） */
  allSongs: AnyListen.Music.MusicInfo[]
  folderMap: Map<string, string>
  titleCounts: Map<string, number>
  loveSongs: AnyListen.Music.MusicInfo[]
  statsSongs: AnyListen.IPCList.PlayStatisticsSong[]
  statsSingers: AnyListen.IPCList.PlayStatisticsSinger[]
  recentSongs: AnyListen.IPCList.PlayStatisticsSong[]
  /** 禁止/偶尔出现的判定表（下载列表 + 收藏） */
  exclusions: ExclusionEntry[]
  /** 本地曲库已有歌曲的 key（标题+歌手），用于在线结果去重 */
  localKeys: Set<string>
}

// 归一化：统一转简体（繁简体写法视为同一人/同一歌）+ 小写
const normalizeTag = (val?: string) => t2s((val ?? '').trim()).toLocaleLowerCase()
const normalizeSingerParts = (singer: string) =>
  splitSingers(singer).map((s) => normalizeTag(s).replace(/\s+/g, ''))
// 歌手归一化（用于队列多样性判定）：去掉括号别名（如「周杰伦 (Jay Chou)」）、feat. 后缀与符号，
// 避免同一歌手的别名写法绕过「同歌手间隔/上限」规则导致连着几首同歌手
const canonicalSingerTag = (val?: string) => {
  let s = t2s((val ?? '').trim()).toLocaleLowerCase()
  s = s.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, ' ')
  s = s.replace(/(?:\s|\b)(?:feat\.?|ft\.?|featuring)\b.*$/i, ' ')
  return s.replace(/[\s·•\-_.'’"]/g, '')
}
const normalizeSingerKey = (singer: string) => normalizeSingerParts(singer).sort().join('|')
const normalizeTitle = (name: string, singer?: string) => {
  let title = t2s(name)
    .toLocaleLowerCase()
    .replace(/[（(【\[].*?[）)】\]]/g, '')
    .replace(/\s+/g, '')
    .trim()
  if (singer) {
    // 形如「兰亭序 - 周深」的标题后缀，去掉「-歌手」部分
    for (const part of normalizeSingerParts(singer)) {
      if (title.endsWith(`-${part}`) && title.length > part.length + 1) {
        title = title.slice(0, -(part.length + 1))
        break
      }
    }
  }
  return title || t2s(name).toLocaleLowerCase().replace(/\s+/g, '').trim()
}
// 是否同一歌名：归一化后相同，或较长标题包含较短标题（如「张韶涵&周深《一路生花》LIVE MIXED new」包含「一路生花」）
const isSameTitleNorm = (a: string, b: string) => {
  if (!a || !b) return false
  if (a === b) return true
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  return shorter.length >= 2 && longer.includes(shorter)
}
// 是否同一歌手：任一侧歌手名相同或互相包含（如「蒋雪儿」与「蒋雪儿Snow.J」）；歌手信息缺失时按同一歌手处理
const isSameSinger = (a: string, b: string) => {
  const aParts = normalizeSingerParts(a)
  const bParts = normalizeSingerParts(b)
  if (!aParts.length || !bParts.length) return true
  return aParts.some((x) => bParts.some((y) => x === y || x.includes(y) || y.includes(x)))
}
const classifySong = (title: string, singer: string, exclusions: ExclusionEntry[]): 'none' | 'rare' | 'ban' => {
  let titleHit = false
  for (const entry of exclusions) {
    if (!isSameTitleNorm(title, entry.title)) continue
    if (isSameSinger(singer, entry.singer)) return 'ban'
    titleHit = true
  }
  return titleHit ? 'rare' : 'none'
}

const getFolderTag = (filePath: string | undefined, rootPath: string) => {
  if (!filePath || !rootPath) return ''
  const file = filePath.replace(/\\/g, '/')
  const root = rootPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!file.startsWith(`${root}/`)) return ''
  const parts = file
    .slice(root.length + 1)
    .split('/')
    .filter(Boolean)
  if (parts.length < 2) return ''
  return normalizeTag(parts[0])
}

const collectRadioData = async (): Promise<RadioData> => {
  const tStart = Date.now()
  const allLists = get(userListsAll)
  const roots = allLists.filter(
    (l): l is AnyListen.List.LocalListInfo => l.type === 'local' && l.meta.folderTreeRoot === true
  )
  const lists = await Promise.all(
    roots.map(async (root) => ({
      root,
      list: await getListMusics(root.id).catch(() => [] as AnyListen.Music.MusicInfo[]),
    }))
  )
  const tLists = Date.now() - tStart
  const seen = new Set<string>()
  const allSongs: AnyListen.Music.MusicInfo[] = []
  const folderMap = new Map<string, string>()
  for (const { root, list } of lists) {
    for (const m of list) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      allSongs.push(m)
      const tag = m.isLocal ? getFolderTag(m.meta.filePath, root.meta.path) : ''
      if (tag) folderMap.set(m.id, tag)
    }
  }
  const titleCounts = new Map<string, number>()
  for (const song of allSongs) {
    const key = normalizeTitle(song.name ?? '', song.singer)
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1)
  }

  // 收藏（手机收藏）与下载列表（跨端共享）：同歌名同歌手的歌禁止进电台；同歌名不同歌手的版本归入偶尔出现的 rareSongs
  const [downloaded, loveSongs, stats] = await Promise.all([
    getDownloadedSongs().catch(() => [] as AnyListen.IPCList.DownloadedSong[]),
    getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[]),
    getPlayStatistics().catch(() => null),
  ])
  console.log('[radio] collect timings', { tLists, tAll: Date.now() - tStart, roots: roots.length })
  const exclusions: ExclusionEntry[] = []
  for (const item of downloaded) {
    exclusions.push({ title: normalizeTitle(item.name ?? '', item.singer), singer: item.singer ?? '' })
  }
  for (const song of loveSongs) {
    exclusions.push({ title: normalizeTitle(song.name ?? '', song.singer), singer: song.singer ?? '' })
  }
  const songs: AnyListen.Music.MusicInfo[] = []
  const rareSongs: AnyListen.Music.MusicInfo[] = []
  const localKeys = new Set<string>()
  for (const song of allSongs) {
    const title = normalizeTitle(song.name ?? '', song.singer)
    localKeys.add(`${title}::${normalizeSingerKey(song.singer ?? '')}`)
    const kind = classifySong(title, song.singer ?? '', exclusions)
    if (kind === 'ban') continue
    if (kind === 'rare') rareSongs.push(song)
    else songs.push(song)
  }
  return {
    songs,
    rareSongs,
    allSongs,
    folderMap,
    titleCounts,
    loveSongs,
    statsSongs: stats?.songs ?? [],
    statsSingers: stats?.singers ?? [],
    recentSongs: stats?.recentSongs ?? [],
    exclusions,
    localKeys,
  }
}

// 偏好数据（曲库/收藏/播放统计）变化很慢：缓存 15 分钟 + App 启动预热，避免每次进电台都等 10 秒 IPC
const RADIO_DATA_TTL = 15 * 60 * 1000
const EMPTY_RADIO_DATA: RadioData = {
  songs: [],
  rareSongs: [],
  allSongs: [],
  folderMap: new Map(),
  titleCounts: new Map(),
  loveSongs: [],
  statsSongs: [],
  statsSingers: [],
  recentSongs: [],
  exclusions: [],
  localKeys: new Set(),
}
let radioDataCache: { data: RadioData; time: number } | null = null
let radioDataPromise: Promise<RadioData> | null = null
const collectRadioDataCached = async (): Promise<RadioData> => {
  if (radioDataCache && Date.now() - radioDataCache.time < RADIO_DATA_TTL) return radioDataCache.data
  // 并发去重：预热和进电台同时触发只跑一次 IPC
  if (radioDataPromise) return radioDataPromise
  radioDataPromise = collectRadioData()
    .then((data) => {
      radioDataCache = { data, time: Date.now() }
      return data
    })
    .finally(() => {
      radioDataPromise = null
    })
  return radioDataPromise
}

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
const SINGER_MIN_GAP = 6
interface DiversityOptions {
  maxPerSinger?: number
  maxPerTitle?: number
}
const diverseWeightedOrder = <T extends AnyListen.Music.MusicInfo>(
  items: T[],
  weights: number[],
  opts: DiversityOptions = {}
): T[] => {
  const maxPerSinger = opts.maxPerSinger ?? 1
  const maxPerTitle = opts.maxPerTitle ?? 1
  const singerKeys = (item: T) => splitSingers(item.singer ?? '').map(canonicalSingerTag).filter(Boolean)
  const titleKey = (item: T) => normalizeTitle(item.name ?? '', item.singer ?? '')
  const pool = items
    .map((item, idx) => ({ item, w: weights[idx] ?? 1, singers: singerKeys(item), title: titleKey(item) }))
    .filter((entry) => entry.w > 0)
  if (!pool.length) return []

  // 歌手/歌名在候选池里出现越多，其单曲权重按平方根稀释：搜索池被某歌手/某歌名塞满也不至于霸榜
  const singerPoolCount = new Map<string, number>()
  const titlePoolCount = new Map<string, number>()
  for (const entry of pool) {
    for (const key of entry.singers) singerPoolCount.set(key, (singerPoolCount.get(key) ?? 0) + 1)
    if (entry.title) titlePoolCount.set(entry.title, (titlePoolCount.get(entry.title) ?? 0) + 1)
  }
  for (const entry of pool) {
    let maxCount = 1
    for (const key of entry.singers) maxCount = Math.max(maxCount, singerPoolCount.get(key) ?? 1)
    if (entry.title) maxCount = Math.max(maxCount, titlePoolCount.get(entry.title) ?? 1)
    entry.w /= Math.sqrt(maxCount)
  }

  const pickedSingerCount = new Map<string, number>()
  const pickedTitleCount = new Map<string, number>()
  const lastSingerAt = new Map<string, number>()
  const result: T[] = []

  const pickWeighted = (candidates: typeof pool) => {
    let total = 0
    for (const c of candidates) total += c.w
    let roll = Math.random() * total
    for (let i = 0; i < candidates.length; i++) {
      roll -= candidates[i].w
      if (roll <= 0) return i
    }
    return candidates.length - 1
  }

  type Tier = { singerCap: boolean; titleCap: boolean; gap: boolean }
  // 逐级放宽：严格（歌手/歌名上限 + 间隔）→ 只放宽间隔 → 放宽歌名上限 → 放宽歌手上限 → 全部放开（池子退化兜底）
  const tiers: Tier[] = [
    { singerCap: true, titleCap: true, gap: true },
    { singerCap: true, titleCap: true, gap: false },
    { singerCap: true, titleCap: false, gap: false },
    { singerCap: false, titleCap: true, gap: false },
    { singerCap: false, titleCap: false, gap: false },
  ]
  const fits = (entry: (typeof pool)[number], tier: Tier) => {
    if (tier.singerCap) {
      for (const key of entry.singers) {
        if ((pickedSingerCount.get(key) ?? 0) >= maxPerSinger) return false
      }
    }
    if (tier.titleCap && entry.title) {
      if ((pickedTitleCount.get(entry.title) ?? 0) >= maxPerTitle) return false
    }
    if (tier.gap) {
      for (const key of entry.singers) {
        const last = lastSingerAt.get(key)
        if (last != null && result.length - last <= SINGER_MIN_GAP) return false
      }
    }
    return true
  }

  while (pool.length) {
    let allowed: typeof pool = []
    for (const tier of tiers) {
      allowed = pool.filter((entry) => fits(entry, tier))
      if (allowed.length) break
    }
    const picked = allowed[pickWeighted(allowed)]
    pool.splice(pool.indexOf(picked), 1)
    result.push(picked.item)
    for (const key of picked.singers) {
      pickedSingerCount.set(key, (pickedSingerCount.get(key) ?? 0) + 1)
      lastSingerAt.set(key, result.length - 1)
    }
    if (picked.title) pickedTitleCount.set(picked.title, (pickedTitleCount.get(picked.title) ?? 0) + 1)
  }
  return result
}

// ===== 全网在线歌曲 =====

interface RadioSearchSource {
  extensionId: string
  id: string
}

const getRadioSearchSources = (): RadioSearchSource[] => {
  try {
    if (!settingState.setting['onlineResource.enable']) return []
    const sources = get(resourceList).resources.musicSearch ?? []
    return sources
      .filter((s) => !!s && !!s.extensionId && !!s.id)
      .map((s) => ({ extensionId: s.extensionId, id: s.id }))
      // 网易云搜索源目前无法解析播放地址，跳过
      .filter((s) => s.id !== 'wy')
  } catch {
    return []
  }
}

// 只保留有 musicUrl 能力的搜索源（如 musicfree）：其搜索结果可直接一步取链，
// 而 online-metadata 等只有元数据搜索的源，播放时要额外走跨源搜索匹配，慢很多
const getRadioMusicSearchSources = (): RadioSearchSource[] => {
  const sources = getRadioSearchSources()
  try {
    const urlSources = get(resourceList).resources.musicUrl ?? []
    const canResolve = new Set(urlSources.map((s) => s.id))
    const usable = sources.filter((s) => canResolve.has(s.id))
    return usable.length ? usable : sources
  } catch {
    return sources
  }
}

const shuffleList = <T>(list: T[]): T[] => {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
const pickRandom = <T>(list: T[], count: number): T[] => shuffleList(list).slice(0, count)

const buildTasteKeywords = (data: RadioData) => {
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

const pickWeightedKeyword = (items: Array<{ name: string; score: number }>, count: number): string[] => {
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
const FALLBACK_EXPLORE_KEYWORDS = [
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
// 歌手池（EXPLORE_ARTISTS / STYLE_STREAM_POOLS / OTHER_EXPLORE_ARTISTS）来自 @any-listen/common/radioPools，前后端共用
// 风格向量 V2：艺人 → 风格池索引 + 语种识别 + 相似度打分（不依赖本地文件夹也能精准匹配）
const ARTIST_STYLE_INDEX = new Map<string, string>()
for (const pool of STYLE_STREAM_POOLS) {
  for (const artist of pool.artists) ARTIST_STYLE_INDEX.set(t2s(artist).toLowerCase(), pool.key)
}
export const inferStyleFromSinger = (singer?: string): string => {
  for (const part of splitSingers(singer ?? '')) {
    const key = ARTIST_STYLE_INDEX.get(t2s(part).toLowerCase())
    if (key) return key
  }
  return ''
}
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
const inferStyleFromFolder = (folder?: string): string => {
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
type ClueLang = 'zh' | 'yue' | 'en' | 'ja' | 'ko' | 'unknown'
const detectTextLang = (text?: string): ClueLang => {
  const s = text ?? ''
  if (/[぀-ヿ]/.test(s)) return 'ja'
  if (/[가-힯ᄀ-ᇿ㄰-㆏]/.test(s)) return 'ko'
  const cjk = (s.match(/[㐀-鿿]/g) ?? []).length
  const latin = (s.match(/[A-Za-z]/g) ?? []).length
  if (cjk === 0 && latin >= 2) return 'en'
  if (cjk > 0) return 'zh'
  return 'unknown'
}
const detectSongLang = (song: { name?: string; singer?: string }): ClueLang => {
  const byName = detectTextLang(song.name)
  if (byName === 'ja' || byName === 'ko' || byName === 'en') return byName
  const bySinger = detectTextLang(song.singer)
  if (bySinger === 'en' || bySinger === 'ja' || bySinger === 'ko') return bySinger
  if (byName === 'zh' || bySinger === 'zh') return 'zh'
  return 'unknown'
}
const getSongLang = (song: { name?: string; singer?: string }, styleHint?: string): ClueLang => {
  const singerStyle = inferStyleFromSinger(song.singer)
  if (styleHint === 'cantonese' || singerStyle === 'cantonese') return 'yue'
  const lang = detectSongLang(song)
  if (lang === 'unknown' && (styleHint === 'western' || styleHint === 'country' || singerStyle === 'western' || singerStyle === 'country')) return 'en'
  return lang
}
interface ClueProfile {
  song: AnyListen.Music.MusicInfo
  folder: string
  style: string
  lang: ClueLang
}
const resolveClueFolder = (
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
const getClueProfile = (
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
interface HeartbeatMatchResult {
  norm: number
  percent: number
  detail: string
}
const computeHeartbeatMatch = (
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

const pickExploreArtistFrom = (artists: string[], affinity?: Map<string, number>): string => {
  // 临时封禁中的歌手不再作为搜索种子
  const available = artists.filter((a) => !isSingerTempMuted(a))
  const fresh = available.filter((a) => !recentQuerySingers.includes(a))
  const pool = fresh.length ? fresh : available
  if (!pool.length) return ''
  if (!affinity?.size) return pickRandom(pool, 1)[0] ?? ''
  // 口味加权抽样：收藏/播放统计里常听的歌手更容易被选作搜索种子；再乘以 Thompson 采样系数（完播多→更常被搜）
  let total = 0
  const weights = pool.map((artist) => {
    const w = (0.4 + (affinity.get(artist) ?? 0)) * getArtistThompsonFactor(artist)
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
const computeTasteStyleWeights = (data: RadioData): Map<string, number> => {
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
const buildSingerAffinity = (data: RadioData): Map<string, number> => {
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
const pickWeightedStreams = <T extends { weight: number }>(items: T[], count: number): T[] => {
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
const styleRejectUntil = new Map<string, number>()
const STYLE_REJECT_TTL = 30 * 60 * 1000
const markStyleRejected = (style: string) => {
  if (style) styleRejectUntil.set(style, Date.now() + STYLE_REJECT_TTL)
}
const isStyleRecentlyRejected = (style: string): boolean => {
  const until = styleRejectUntil.get(style)
  if (!until) return false
  if (until <= Date.now()) {
    styleRejectUntil.delete(style)
    return false
  }
  return true
}
// ε-greedy 风格流选择：ε 自适应（近期完播率高→更大胆探索，快跳多→收紧），其余按「基础权重 × 风格反馈系数 × 口味占比」加权抽样
const pickStyleStreamPools = (count: number, tasteWeights?: Map<string, number>): typeof STYLE_STREAM_POOLS => {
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
const getRandomHotKeywords = async (): Promise<string[]> => {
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

interface RadioQuery {
  text: string
  /** 曲风分类关键词：搜出来同名词的（如「古风 - xxx」）是噪音，要过滤 */
  isTag?: boolean
  /** 这条查询所属的风格流（pop/cantonese/guofeng/western/rap/country/other/random/taste/heartbeat） */
  style?: string
  /** 搜索结果页码（默认 1） */
  page?: number
}

const rememberQuerySinger = (name?: string) => {
  if (!name) return
  const idx = recentQuerySingers.indexOf(name)
  if (idx >= 0) recentQuerySingers.splice(idx, 1)
  recentQuerySingers.push(name)
  if (recentQuerySingers.length > 4) recentQuerySingers.shift()
}

// ---- 主题歌手自生长池：从关键词搜索结果里挖掘未收录的歌手，后续批次直接按歌手搜索（越用池子越大）----
const THEME_ARTISTS_MAX = 80
const themeIdOf = (kind: RadioThemeKind, key: string) => `${kind}:${key}`
const themeContextKey = () => (themeKind && themeKey ? `theme:${themeKind}:${themeKey}` : '')
const getDiscoveredThemeArtists = (themeId: string): string[] => {
  const entry = loadThemeArtistStore()[themeId]
  return Array.isArray(entry?.artists) ? entry.artists : []
}
const pickDiscoveredArtist = (themeId: string, excludeNorms: Set<string>): string => {
  const pool = getDiscoveredThemeArtists(themeId).filter(
    (name) => !excludeNorms.has(normalizeTag(name)) && !recentQuerySingers.includes(name) && !isSingerTempMuted(name)
  )
  return pickRandom(pool, 1)[0] ?? ''
}
/** 把歌手从所有主题的自生长池里剔除（用户点「不喜欢这个歌手」/临时封禁时调用） */
const removeDiscoveredThemeArtist = (singer: string | undefined) => {
  const drop = new Set(splitSingers(singer ?? '').map((s) => normalizeTag(s)))
  if (!drop.size) return
  const store = loadThemeArtistStore()
  const now = Date.now()
  let changed = false
  for (const id of Object.keys(store)) {
    const entry = store[id]
    if (!entry?.artists?.length) continue
    const next = entry.artists.filter((name) => !drop.has(normalizeTag(name)))
    if (next.length === entry.artists.length) continue
    entry.artists = next
    entry.at = now
    changed = true
  }
  if (changed) saveThemeArtistStore()
}
const mineThemeArtists = (themeId: string, songs: AnyListen.Music.MusicInfo[], keyword?: string) => {
  const store = loadThemeArtistStore()
  const entry = store[themeId] ?? { artists: [], at: 0 }
  const known = new Set(entry.artists.map((name) => normalizeTag(name)))
  const keywordNorm = keyword ? normalizeTag(keyword) : ''
  let added = 0
  for (const song of songs) {
    for (const part of splitSingers(song.singer ?? '')) {
      const name = part.trim()
      if (name.length < 2 || name.length > 20) continue
      if (/未知|unknown|佚名|群星|various/i.test(name)) continue
      // 歌手字段就是搜索关键词本身：基本是元数据串位，不收
      if (keywordNorm && normalizeTag(name) === keywordNorm) continue
      // 临时封禁中的歌手不再收进自生长池
      if (isSingerTempMuted(name)) continue
      // 被快跳负反馈拉黑的歌手不再收录，避免池子越挖越偏
      if (getSingerFeedbackMultiplier(name) < 0.85) continue
      const norm = normalizeTag(name)
      if (known.has(norm)) continue
      known.add(norm)
      entry.artists.unshift(name)
      added++
    }
  }
  if (!added) return
  if (entry.artists.length > THEME_ARTISTS_MAX) entry.artists.length = THEME_ARTISTS_MAX
  entry.at = Date.now()
  store[themeId] = entry
  saveThemeArtistStore()
  console.log('[radio] theme artists discovered', { themeId, added, total: entry.artists.length })
}

// 曲风电台查询：2 条曲风关键词（不限歌手，发现池外同曲风歌）+ 1 位自生长池歌手 + 2 位曲风歌手池里的歌手
const buildStyleQueries = (data: RadioData, styleKey: string): RadioQuery[] => {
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
  const curThemeId = themeIdOf(themeKind ?? 'style', themeKey ?? styleKey)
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
const buildPresetQueries = (data: RadioData, preset: RadioPreset): RadioQuery[] => {
  const singerAffinity = buildSingerAffinity(data)
  const queries: RadioQuery[] = []
  for (const keyword of pickRandom(preset.keywords, 2)) {
    queries.push({ text: keyword, style: preset.style, isTag: true, page: Math.random() < 0.4 ? 2 : 1 })
  }
  const curThemeId = themeIdOf(themeKind ?? 'scene', themeKey ?? preset.key)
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

const buildThemeQueries = (data: RadioData): RadioQuery[] => {
  if (!themeKind || !themeKey) return []
  if (themeKind === 'style') return buildStyleQueries(data, themeKey)
  const preset =
    themeKind === 'scene'
      ? RADIO_SCENES.find((item) => item.key === themeKey)
      : RADIO_MOODS.find((item) => item.key === themeKey)
  return preset ? buildPresetQueries(data, preset) : []
}

// 最近爱听锚点：从最近常听 / 高评分歌里抽一个锚点，扩展到「同歌手其他歌 → 同文件夹歌手 → 同风格池歌手」
const buildRecentAnchorQuery = (data: RadioData, existing: RadioQuery[]): RadioQuery | null => {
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
      (s) => !used.has(s) && !recentQuerySingers.includes(s)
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
          if (used.has(part) || recentQuerySingers.includes(part)) continue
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

const buildSearchQueries = async (
  data: RadioData,
  heartbeatClues: AnyListen.Music.MusicInfo[] | null
): Promise<RadioQuery[]> => {
  const { singers, tags } = buildTasteKeywords(data)
  const clues = heartbeatClues && heartbeatClues.length ? heartbeatClues : null
  const heartbeatClue = clues?.[0] ?? null
  if (!clues && themeKind) {
    // 曲风/场景/心情电台：所有查询都限定在该主题的歌手池（场景/心情另有 1 条主题关键词），结果自然全部属于同一主题
    const result = buildThemeQueries(data)
    for (const q of result) if (!q.isTag) rememberQuerySinger(q.text)
    console.log('[radio] theme brain', {
      kind: themeKind,
      key: themeKey,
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
        return !clueSingerNorms.has(norm) && !recentQuerySingers.includes(a)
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
          if (clueSingerNorms.has(norm) || recentQuerySingers.includes(key)) continue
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
      const fresh = pool.filter((a) => !recentQuerySingers.includes(a) && !clueSingerNorms.has(normalizeTag(a)))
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
        pickRandom(EXPLORE_ARTISTS.filter((a) => !recentQuerySingers.includes(a)), 1)[0] ??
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
    const freshSingers = singers.filter((s) => !recentQuerySingers.includes(s.name) && s.name !== queries[replaceIdx]?.text)
    const singerQuery = pickWeightedKeyword(freshSingers.length ? freshSingers : singers, 1)[0] ?? ''
    const freshTag = pickRandom(tags, 1)[0]?.name ?? ''
    if (singerQuery) queries[replaceIdx] = { text: singerQuery, style: 'taste' }
    else if (freshTag) queries[replaceIdx] = { text: freshTag, isTag: true, style: 'taste' }
  }
  const result = uniqQueries(queries).slice(0, 4)
  for (const q of result) if (!q.isTag) rememberQuerySinger(q.text)
  return result
}

const uniqQueries = (queries: RadioQuery[]): RadioQuery[] => {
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

const SEARCH_TASK_WAIT = 22000
const SEARCH_MAX_WAIT = 8000
const waitWithFallback = <T>(promise: Promise<T>, timeout: number, fallback: T): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(fallback), timeout)
    }),
  ]).catch(() => fallback)

// 过滤：高光片段/短音频、伴奏/纯音乐、名字或歌手乱填的在线结果
const MIN_RADIO_INTERVAL_SECONDS = 120
const JUNK_SONG_RXP =
  /伴奏|纯音乐|纯音|纯享|消音|伴唱|卡拉\s*ok|karaoke|off\s*vocal|instrument|演奏版|钢琴版|吉他版|八音盒|铃声|试听|片段|串烧|车载|\bdj\b|dj版|remix|轻音乐|纯享|钢琴曲|钢琴|小提琴|大提琴|古筝|二胡|笛子|葫芦丝|萨克斯|吉他曲|吉他独奏|独奏|器乐|民乐|交响|管弦|协奏|奏鸣|练习曲|变奏曲|组曲|圆舞曲|摇篮曲|助眠|白噪音|冥想|瑜伽|胎教|bgm|ost|soundtrack|sonata|concerto|etude|symphony|nocturne|waltz|bolero|hifi无损|简谱|钢琴谱|吉他谱|红白歌会|精华版|无损|歌单|音乐库|\s\+\s.*\s\+\s/i
const parseIntervalSeconds = (interval?: string | null): number | null => {
  if (!interval) return null
  const parts = interval.split(':').map((n) => parseInt(n, 10))
  if (parts.some((n) => Number.isNaN(n))) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  const sec = parseInt(interval, 10)
  return Number.isNaN(sec) ? null : sec
}
const WEIRD_META_RXP = /(?:https?:\/\/|www\.|\.com\b|\.cn\b|\.net\b|\.mp3\b|\.flac\b|_cl\b|_mv\b)/i
const isUsableOnlineSong = (item: AnyListen.Music.MusicInfoOnline) => {
  const name = (item.name ?? '').trim()
  const singer = (item.singer ?? '').trim()
  if (!name || !singer) return false
  if (name.length > 40 || singer.length > 28) return false
  if (/未知|unknown|佚名/i.test(singer)) return false
  if (JUNK_SONG_RXP.test(name) || JUNK_SONG_RXP.test(singer)) return false
  // 翻唱/现场/伴奏等非原版劣质版本
  if (isCoverJunk(name, singer)) return false
  // 离谱元数据：链接/文件名后缀类垃圾
  if (WEIRD_META_RXP.test(name) || WEIRD_META_RXP.test(singer)) return false
  const interval = parseIntervalSeconds(item.interval)
  if (interval != null && interval < MIN_RADIO_INTERVAL_SECONDS) return false
  const singerParts = splitSingers(singer)
  // 歌手字段塞一堆名字（离谱合作/杜撰）直接剔除
  if (singerParts.length > 2) return false
  // 歌名里写了歌手名（如「程响-怎么能忘了」）→ 元数据离谱，剔除
  const rawName = t2s(name).toLowerCase().replace(/\s+/g, '')
  const titleNorm = normalizeTitle(name, singer)
  for (const part of singerParts) {
    const key = normalizeTag(part).replace(/\s+/g, '')
    if (key.length >= 2 && (rawName.includes(key) || (titleNorm && titleNorm.includes(key)))) return false
  }
  // 歌名里几乎没有有效字符（纯符号/乱码）
  const usefulChars = (t2s(name).match(/[一-鿿A-Za-z0-9]/g) ?? []).length
  if (usefulChars < Math.min(2, name.length)) return false
  return true
}

interface RadioQueryResult {
  query: RadioQuery
  list: AnyListen.Music.MusicInfoOnline[]
}
const SEARCH_CACHE_TTL = 10 * 60 * 1000
const searchQueryCache = new Map<string, { at: number; list: AnyListen.Music.MusicInfoOnline[] }>()
const searchOnlineSongs = async (queries: RadioQuery[]): Promise<RadioQueryResult[]> => {
  const sources = getRadioMusicSearchSources()
  if (!queries.length || !sources.length) return queries.map((query) => ({ query, list: [] }))
  const taskResults: AnyListen.Music.MusicInfoOnline[][] = queries.map(() => [])
  const result = () => queries.map((query, i) => ({ query, list: taskResults[i] ?? [] }))
  // 边搜边收：凑够一批候选或到等待上限就先开始，不等慢的源
  return new Promise((resolve) => {
    let finished = 0
    let done = false
    const totalTasks = queries.reduce((sum, _q) => sum + (sources.length > 1 ? 2 : 1), 0)
    const totalCollected = () => taskResults.reduce((sum, list) => sum + list.length, 0)
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(result())
    }
    // 到等待上限时如果已有结果就先返回；一条都没收到则继续等任务自己返回（最多 SEARCH_TASK_WAIT）
    const timer = setTimeout(() => {
      if (totalCollected()) finish()
    }, SEARCH_MAX_WAIT)
    queries.forEach((query, qi) => {
      const picked = sources.length > 1 ? pickRandom(sources, 2) : sources
      // 搜索缓存：相同搜索词 10 分钟内直接复用，省掉重复网络往返
      const page = query.page ?? 1
      const cacheKey = page > 1 ? `${query.text}#p${page}` : query.text
      const cached = query.isTag ? undefined : searchQueryCache.get(cacheKey)
      if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL) {
        taskResults[qi]?.push(...cached.list)
        finished += picked.length
        return
      }
      for (const source of picked) {
        const queryTitle = query.isTag ? normalizeTitle(query.text) : ''
        void waitWithFallback(
          (async () => {
            const { promise } = search(source.extensionId, source.id, query.text, '', page, 45)
            const res = await promise
            let list = res.list ?? []
            if (queryTitle) list = list.filter((item) => normalizeTitle(item.name ?? '', item.singer) !== queryTitle)
            list = list.filter(isUsableOnlineSong)
            // 按歌手名搜索：只留真正是这位歌手的歌，拦掉「歌名/标题擦边」的路人翻唱与同名垃圾
            if (!query.isTag) list = list.filter((item) => singerMatchesArtist(item.singer, query.text))
            return list
          })(),
          SEARCH_TASK_WAIT,
          [] as AnyListen.Music.MusicInfoOnline[]
        ).then((list) => {
          finished++
          if (done) return
          taskResults[qi]?.push(...list)
          if (list.length && !query.isTag) {
            searchQueryCache.set(cacheKey, { at: Date.now(), list: [...(taskResults[qi] ?? [])] })
          }
          // 等所有查询都返回再汇总（或到 8 秒上限兜底）：提前在第一条查询凑够 24 条就结束时，
          // 慢一点的其余查询结果会被整个丢弃，只剩一个歌手的歌，队列直接退化成 1-2 首
          if (finished >= totalTasks) finish()
        })
      }
    })
    if (finished >= totalTasks) finish()
  })
}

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
      if (query.isTag && themeKind && themeKey && !heartbeatClues) {
        mineThemeArtists(themeIdOf(themeKind, themeKey), songs, query.text)
      }
      streams.push({ style, songs })
    }
  }
  return streams
}

// 加权随机排序（不设上限）：权重越高越可能靠前
const weightShuffleOrder = <T extends AnyListen.Music.MusicInfo>(songs: T[], weights: number[]): T[] =>
  songs
    .map((song, idx) => ({
      song,
      key: Math.pow(Math.random(), 1 / Math.max(weights[idx] ?? 0.001, 0.001)),
    }))
    .sort((a, b) => b.key - a.key)
    .map((entry) => entry.song)

// 多路交错：每轮按随机顺序从每条流各取 1 首，保证风格/歌手交替出现
const interleaveOrderedStreams = (streams: AnyListen.Music.MusicInfo[][]): AnyListen.Music.MusicInfo[] => {
  const lists = streams.filter((list) => list.length).map((list) => [...list])
  const result: AnyListen.Music.MusicInfo[] = []
  while (lists.length) {
    const order = lists.map((_, idx) => idx)
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
    for (const idx of order) {
      const list = lists[idx]
      if (list?.length) result.push(list.shift()!)
    }
    for (let i = lists.length - 1; i >= 0; i--) {
      if (!lists[i]!.length) lists.splice(i, 1)
    }
  }
  return result
}

// 队列规则：同歌手最多 2 首且之间至少隔 5 首；同歌名（含翻唱版本）最多 1 首
const QUEUE_CAPS = { maxPerSinger: 2, maxPerTitle: 1, minSingerGap: 5 }
interface QueueTracker {
  titles: Set<string>
  singerCount: Map<string, number>
  singerLastIdx: Map<string, number>
  nextIdx: number
}
const singerKeysOf = (song: AnyListen.Music.MusicInfo) =>
  splitSingers(song.singer ?? '').map(canonicalSingerTag).filter(Boolean)
const acceptIntoTracker = (tracker: QueueTracker, song: AnyListen.Music.MusicInfo, idx: number) => {
  tracker.titles.add(normalizeTitle(song.name ?? '', song.singer))
  for (const key of singerKeysOf(song)) {
    tracker.singerCount.set(key, (tracker.singerCount.get(key) ?? 0) + 1)
    tracker.singerLastIdx.set(key, idx)
  }
}
const createQueueTracker = (initPlaylist?: AnyListen.Player.PlayMusicInfo[]): QueueTracker => {
  const tracker: QueueTracker = { titles: new Set(), singerCount: new Map(), singerLastIdx: new Map(), nextIdx: 0 }
  if (initPlaylist) {
    for (const item of initPlaylist) {
      if (item.playLater) continue
      acceptIntoTracker(tracker, item.musicInfo, tracker.nextIdx)
      tracker.nextIdx++
    }
  }
  return tracker
}
const trackerAllows = (tracker: QueueTracker, song: AnyListen.Music.MusicInfo, idx: number): boolean => {
  const title = normalizeTitle(song.name ?? '', song.singer)
  if (tracker.titles.has(title)) return false
  for (const key of singerKeysOf(song)) {
    if ((tracker.singerCount.get(key) ?? 0) >= QUEUE_CAPS.maxPerSinger) return false
    const last = tracker.singerLastIdx.get(key)
    if (last != null && idx - last <= QUEUE_CAPS.minSingerGap) return false
  }
  return true
}
// 宽松规则（候选池太小、严格规则凑不满队列时兜底）：同歌手最多 3 首、不能连排；同歌名仍只留 1 首
const LOOSE_QUEUE_CAPS = { maxPerSinger: 3, maxGapSkipped: 1 }
const trackerAllowsLoose = (tracker: QueueTracker, song: AnyListen.Music.MusicInfo, idx: number): boolean => {
  const title = normalizeTitle(song.name ?? '', song.singer)
  if (tracker.titles.has(title)) return false
  for (const key of singerKeysOf(song)) {
    if ((tracker.singerCount.get(key) ?? 0) >= LOOSE_QUEUE_CAPS.maxPerSinger) return false
    const last = tracker.singerLastIdx.get(key)
    if (last != null && idx - last <= LOOSE_QUEUE_CAPS.maxGapSkipped) return false
  }
  return true
}
// ---- 队列节奏编排（个人电台）：按曲风/歌名估个粗略「能量分」，把一批队列排成
// 高能开场 → 中段平缓 → 收尾上扬的曲线，同时不违反同歌手/同歌名队列规则 ----
const ENERGY_BY_STYLE: Record<string, number> = {
  edm: 0.95,
  rap: 0.88,
  rock: 0.82,
  korean: 0.68,
  'japan-kr': 0.65,
  western: 0.62,
  japanese: 0.62,
  pop: 0.6,
  rnb: 0.55,
  other: 0.5,
  country: 0.45,
  cantonese: 0.45,
  guofeng: 0.4,
  folk: 0.35,
}
const ENERGY_HIGH_RXP = /dj|remix|舞曲|嗨|狂欢|派对|party|蹦迪|高燃|热血/i
const ENERGY_LOW_RXP = /安静|抒情|伤感|泪|失眠|晚安|摇篮|慢歌|温柔|思念|失恋/i
const estimateSongEnergy = (song: AnyListen.Music.MusicInfo): number => {
  const style = getSongStyle(song) || inferStyleFromSinger(song.singer)
  let energy = ENERGY_BY_STYLE[style] ?? 0.5
  const text = `${song.name ?? ''} ${song.singer ?? ''}`
  if (ENERGY_HIGH_RXP.test(text)) energy += 0.12
  else if (ENERGY_LOW_RXP.test(text)) energy -= 0.12
  return Math.max(0, Math.min(1, energy))
}
const energyArcTarget = (t: number): number => {
  if (t < 0.22) return 0.82 - t * 0.7
  if (t < 0.72) return 0.48
  return 0.48 + ((t - 0.72) / 0.28) * 0.32
}
const arrangeEnergyArc = (songs: AnyListen.Music.MusicInfo[]): AnyListen.Music.MusicInfo[] => {
  if (songs.length < 8) return songs
  const remaining = [...songs]
  const energies = new Map<AnyListen.Music.MusicInfo, number>(remaining.map((song) => [song, estimateSongEnergy(song)]))
  const result: AnyListen.Music.MusicInfo[] = []
  const tracker = createQueueTracker()
  while (remaining.length) {
    const target = energyArcTarget(result.length / Math.max(1, songs.length - 1))
    let bestIdx = -1
    let bestScore = Infinity
    for (let i = 0; i < remaining.length; i++) {
      const song = remaining[i]!
      if (!trackerAllows(tracker, song, tracker.nextIdx)) continue
      const score = Math.abs((energies.get(song) ?? 0.5) - target) + Math.random() * 0.06
      if (score < bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    if (bestIdx < 0) {
      // 规则约束下没有可选：退而求其次，直接取最贴近目标能量的剩余歌
      bestScore = Infinity
      for (let i = 0; i < remaining.length; i++) {
        const score = Math.abs((energies.get(remaining[i]!) ?? 0.5) - target)
        if (score < bestScore) {
          bestScore = score
          bestIdx = i
        }
      }
    }
    const [song] = remaining.splice(bestIdx, 1)
    if (!song) break
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
    result.push(song)
  }
  return result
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
    if (radioState.heartbeat || themeKind) return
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
  if (!clues && !themeKind) {
    let localPool = loadLocalCandidatePool(32)
    if (localPool.length < 6) {
      // 本机候选池为空/过期时用云端共享候选池兜底（另一台设备预热过 / 本机刚启动还没预热完）
      localPool = await loadCandidatePool(32).catch(() => [])
    }
    if (localPool.length >= 6) {
      const seen = new Set<string>()
      const poolSongs: AnyListen.Music.MusicInfo[] = []
      const fastData = radioDataCache?.data ?? EMPTY_RADIO_DATA
      const hasFastData = !!radioDataCache?.data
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
  if (!countStreams() && !clues && themeKind) {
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
  if (!clues && !themeKind && interleaved.length) {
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
  const diversified = !clues && !themeKind ? arrangeEnergyArc(mmrOrdered) : mmrOrdered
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
  if (remaining.length && !clues && !themeKind) saveCandidatePool(remaining)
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
  const { queue, data, usedKeys, remaining } = await buildRadioQueue(heartbeatMode ? getActiveHeartbeatClues() : null)
  console.log('[radio] build done', { queue: queue.length, buildSeq, radioBuildSeq, active: radioState.active, startSeq, seq: getListPlaySeq() })
  // 构建期间用户可能已点了别的歌/切换了列表（电台已被置为未激活）或又发起了新的电台构建，此时放弃本次结果
  if (isRadioPlayStale(buildSeq, startSeq)) return false
  if (!queue.length) {
    showNotify('没有可播放的歌曲')
    return false
  }
  if (getPlayMethod() !== 'listLoop') await updateSetting({ 'player.togglePlayMethod': 'listLoop' })
  if (isRadioPlayStale(buildSeq, startSeq)) return false
  radioSessionId++
  const listId = `radio_${Date.now()}_${radioSessionId}`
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
  if (!heartbeatMode && !themeKind) {
    void appendExplorationSongs(listId, data, usedKeys, queue.length < 5 ? 0 : Math.max(2, Math.round(queue.length * 0.25)))
  }
  if (remaining?.length) {
    void fillRadioQueueBackground(listId, data, remaining, Math.max(0, (themeKind ? 12 : 10) - queue.length))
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
  const threshold = themeKind ? 9 : REPLENISH_THRESHOLD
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
    if (!heartbeatMode && !themeKind) {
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
    const activeClues = heartbeatMode ? getActiveHeartbeatClues() : null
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
    const batchMax = themeKind ? 12 : REPLENISH_BATCH_MAX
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
    if (appended > 0 && !heartbeatMode && !themeKind) {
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
    mode: heartbeatMode,
    clue: heartbeatSongClue,
    extraClues: heartbeatExtraClues,
    themeKind,
    themeKey,
    themeState: radioState.theme,
  }
  heartbeatMode = !!options.heartbeat
  themeKind = heartbeatMode ? null : (options.theme?.kind ?? null)
  themeKey = heartbeatMode ? null : (options.theme?.key ?? null)
  const allClues = heartbeatMode ? [options.heartbeatSong, ...(options.heartbeatSongs ?? [])].filter((c): c is AnyListen.Music.MusicInfo => !!c) : []
  heartbeatSongClue = allClues[0] ?? null
  const seenClueIds = new Set<string>()
  if (heartbeatSongClue) seenClueIds.add(heartbeatSongClue.id)
  heartbeatExtraClues = allClues.filter((clue) => {
    if (seenClueIds.has(clue.id)) return false
    seenClueIds.add(clue.id)
    return true
  }).slice(0, 4)
  resetSessionSignals()
  sessionOnlineSingers.clear()
  if (prevPlayMethod == null) prevPlayMethod = getPlayMethod()
  radioState.active = true
  radioState.open = true
  radioState.heartbeat = heartbeatMode
  radioState.theme = themeKind && themeKey ? { kind: themeKind, key: themeKey } : null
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
    heartbeatMode = prevState.mode
    heartbeatSongClue = prevState.clue
    heartbeatExtraClues = prevState.extraClues
    themeKind = prevState.themeKind
    themeKey = prevState.themeKey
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
  heartbeatMode = false
  heartbeatSongClue = null
  heartbeatExtraClues = []
  themeKind = null
  themeKey = null
  radioState.skipPrompt = null
  skipSingerCounts.clear()
  skipPromptedSingers.clear()
  setHeartbeatLearningContext('')
  if (prevPlayMethod != null) {
    const method = prevPlayMethod
    prevPlayMethod = null
    if (getPlayMethod() !== method) void updateSetting({ 'player.togglePlayMethod': method })
  }
}

export const setRadioMode = async (mode: RadioMode) => {
  if (radioState.mode === mode) return
  saveRadioMode(mode)
  if (!radioState.active) return
  heartbeatMode = false
  heartbeatSongClue = null
  heartbeatExtraClues = []
  themeKind = null
  themeKey = null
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
    if (!themeKind || !themeKey || themeKind === 'style') {
      showNotify('当前不在场景/心情主题电台里', 2)
      return null
    }
    const themeSnapshot = { kind: themeKind, key: themeKey }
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
    const style = songStyle || (themeKind === 'style' && themeKey ? themeKey : '')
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
  if (heartbeatMode && heartbeatSongClue) {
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
  heartbeatMode = false
  heartbeatSongClue = null
  heartbeatExtraClues = []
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
  themeKind = null
  themeKey = null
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
  if (!radioState.active || !heartbeatMode || !heartbeatSongClue) {
    await startRadio({ heartbeat: true, heartbeatSong: valid[0], heartbeatSongs: valid.slice(1) })
    return
  }
  const existingIds = new Set(getActiveHeartbeatClues().map((clue) => clue.id))
  const next = [...heartbeatExtraClues]
  let added = 0
  for (const song of valid) {
    if (existingIds.has(song.id)) continue
    if (next.length >= 4) break
    next.push(song)
    existingIds.add(song.id)
    added++
  }
  if (!added) return
  heartbeatExtraClues = next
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
  heartbeatSongClue = clues[0] ?? null
  heartbeatExtraClues = clues.slice(1, 5)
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
  if (!heartbeatMode || !heartbeatSongClue) return
  const all = getActiveHeartbeatClues()
  if (all.length <= 1) {
    showNotify(i18n.t('radio__heartbeat_keep_one'), 2)
    return
  }
  await applyHeartbeatClues(all.filter((clue) => clue.id !== songId))
}

export const setHeartbeatPrimaryClue = async (songId: string) => {
  if (!heartbeatMode || !heartbeatSongClue) return
  const all = getActiveHeartbeatClues()
  const target = all.find((clue) => clue.id === songId)
  if (!target || target.id === heartbeatSongClue.id) return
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
          folderStyleOverrides = cfg.radioFolderStyles
          localStorage.setItem(FOLDER_STYLE_KEY, JSON.stringify(folderStyleOverrides))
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
