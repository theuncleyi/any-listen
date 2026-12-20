import { get } from 'svelte/store'

import { LIST_IDS } from '@any-listen/common/constants'
import { createPlayMusicInfoList } from '@any-listen/common/tools'

import { showNotify } from '@/components/apis/notify'
import { hasDislike } from '@/modules/dislikeList/store/actions'
import { resourceList } from '@/modules/extension/reactive.svelte'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
import { play, skipNext, stop } from '@/modules/player/actions'
import { addPlayListMusic, getListPlaySeq, playList } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'
import { ratingState } from '@/modules/rating/state.svelte'
import { getData as getHotSearchData } from '@/modules/resource/search/hot'
import { search } from '@/modules/resource/search/music/actions'
import { updateSetting } from '@/modules/setting/store/action'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { getDownloadedSongs, getPlayStatistics } from '@/shared/ipc/list'

import { getSessionMultiplier, ignoreNextFastSkip, resetSessionSignals } from './sessionSignals'
import { addSoftSignal, getSoftWeightMultiplier, loadSoftSignals, removeSoftSignal } from './softReduce'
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
let currentSeed: AnyListen.Music.MusicInfo | null = null
let replenishing = false
let radioBuildSeq = 0
const sessionOnlineSingers = new Set<string>()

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

const normalizeTag = (val?: string) => (val ?? '').trim().toLocaleLowerCase()
const normalizeSingerParts = (singer: string) =>
  splitSingers(singer).map((s) => normalizeTag(s).replace(/\s+/g, ''))
const normalizeSingerKey = (singer: string) => normalizeSingerParts(singer).sort().join('|')
const normalizeTitle = (name: string, singer?: string) => {
  let title = name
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
  return title || name.toLocaleLowerCase().replace(/\s+/g, '').trim()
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

const MIN_REASON_CONTRIB = 0.5

const buildWeights = (
  songs: AnyListen.Music.MusicInfo[],
  mode: RadioMode,
  seed: AnyListen.Music.MusicInfo | null,
  data: RadioData,
  reasons?: Record<string, RadioReason>
): number[] => {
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

  const seedSingers = new Set(seed ? splitSingers(seed.singer ?? '').map(normalizeTag) : [])
  const seedAlbum = seed ? normalizeTag(seed.meta.albumName) : ''
  const seedFolder = seed ? (folderMap.get(seed.id) ?? '') : ''

  return songs.map((song) => {
    if (hasDislike(song)) return 0
    let score = 3
    let bestVal = 0
    let bestReason: RadioReason = { kind: isPersonal ? 'fallback' : 'hot' }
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
        score += singerAff * 1.5
        consider(singerAff * 1.5, {
          kind: singerParts.some((s) => lovedSingerSet.has(s)) ? 'lovedSinger' : 'singer',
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
    if (seed) {
      // 以歌为临时锚点：同风格线索（文件夹分类 / 专辑）权重更高，同歌手只作一般加权
      const folder = folderMap.get(song.id) ?? ''
      if (seedFolder && folder && folder === seedFolder) {
        score += 3.5
        consider(3.5, { kind: 'seedFolder', value: folder })
      }
      const album = normalizeTag(song.meta.albumName)
      if (seedAlbum && album && album === seedAlbum) {
        score += 2.5
        consider(2.5, { kind: 'seedAlbum', value: song.meta.albumName })
      }
      if (splitSingers(song.singer).some((s) => seedSingers.has(normalizeTag(s)))) {
        score += 1.5
        consider(1.5, { kind: 'seedSinger', value: seed.singer })
      }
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

const SINGER_WINDOW = 4
const diverseWeightedOrder = <T extends AnyListen.Music.MusicInfo>(items: T[], weights: number[]): T[] => {
  const pool = items
    .map((item, idx) => ({ item, w: weights[idx] ?? 1 }))
    .filter((entry) => entry.w > 0)
  const singerKeys = (item: T) => new Set(splitSingers(item.singer ?? '').map(normalizeTag))
  const recent: Array<Set<string>> = []
  const result: T[] = []
  while (pool.length) {
    const allowed: number[] = []
    let total = 0
    for (let i = 0; i < pool.length; i++) {
      const keys = singerKeys(pool[i].item)
      const conflict = keys.size > 0 && recent.some((set) => Array.from(keys).some((k) => set.has(k)))
      if (conflict) continue
      allowed.push(i)
      total += pool[i].w
    }
    let pickIdx = 0
    if (allowed.length) {
      let roll = Math.random() * total
      pickIdx = allowed[0]
      for (const i of allowed) {
        roll -= pool[i].w
        if (roll <= 0) {
          pickIdx = i
          break
        }
      }
    } else {
      // 全部与最近窗口冲突时放开约束（候选池退化，例如剩下的都是同一歌手的歌）
      console.log('[radio] diversity fallback')
      const all = pool.reduce((sum, e) => sum + e.w, 0)
      let roll = Math.random() * all
      for (let i = 0; i < pool.length; i++) {
        roll -= pool[i].w
        if (roll <= 0) {
          pickIdx = i
          break
        }
      }
    }
    const picked = pool.splice(pickIdx, 1)[0]
    result.push(picked.item)
    const keys = singerKeys(picked.item)
    if (keys.size) {
      recent.push(keys)
      if (recent.length > SINGER_WINDOW) recent.shift()
    }
  }
  return result
}

// 同歌名不同歌手演绎的版本每次生成队列时只有小概率放入一首（很偶尔出现）
const RARE_SONG_CHANCE = 0.15

const pickWeightedSong = (
  songs: AnyListen.Music.MusicInfo[],
  weights: number[]
): AnyListen.Music.MusicInfo | null => {
  const candidates = songs
    .map((song, idx) => ({ song, weight: weights[idx] ?? 0 }))
    .filter((entry) => entry.weight > 0)
  if (!candidates.length) return null
  let roll = Math.random() * candidates.reduce((sum, entry) => sum + entry.weight, 0)
  for (const entry of candidates) {
    roll -= entry.weight
    if (roll <= 0) return entry.song
  }
  return candidates[candidates.length - 1].song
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

let cachedHotKeywords: string[] = []
const getRandomHotKeywords = async (): Promise<string[]> => {
  const sources = getRadioSearchSources()
  if (!sources.length) return []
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
  return cachedHotKeywords.length ? pickRandom(cachedHotKeywords, 4) : []
}

interface RadioQuery {
  text: string
  /** 曲风分类关键词：搜出来同名词的（如「古风 - xxx」）是噪音，要过滤 */
  isTag?: boolean
}

const buildSearchQueries = async (data: RadioData, seed: AnyListen.Music.MusicInfo | null): Promise<RadioQuery[]> => {
  if (seed) {
    // 以歌为锚：同歌手 / 同名（找其他歌手版本，按稀有规则处理）/ 同专辑 / 同曲风分类
    const album = (seed.meta?.albumName ?? '').trim()
    const tag = data.folderMap.get(seed.id)
    const queries: RadioQuery[] = [
      { text: splitSingers(seed.singer ?? '')[0] ?? '' },
      { text: seed.name ?? '' },
      { text: album },
      { text: tag ?? '', isTag: true },
    ]
    return uniqQueries(queries).slice(0, 4)
  }
  const { singers, tags } = buildTasteKeywords(data)
  if (radioState.mode === 'random') {
    const hot = await getRandomHotKeywords()
    return uniqQueries([
      ...hot.map((text) => ({ text })),
      ...pickWeightedKeyword(tags, 1).map((text) => ({ text, isTag: true })),
      ...pickWeightedKeyword(singers, 1).map((text) => ({ text })),
    ]).slice(0, 4)
  }
  // 个人模式：高权重曲风 tag + 高权重歌手 + 会话内发现的在线歌手 + 随机 tag/热榜词保新鲜度
  const [topSinger, fallbackSinger] = pickWeightedKeyword(singers, 2)
  const sessionSinger = pickRandom(
    Array.from(sessionOnlineSingers).filter((s) => s !== topSinger),
    1
  )[0]
  const freshTag = pickRandom(tags, 1)[0]?.name
  const freshKeyword = freshTag ?? (await getRandomHotKeywords())[0] ?? ''
  return uniqQueries([
    ...pickWeightedKeyword(tags, 1).map((text) => ({ text, isTag: true })),
    ...(topSinger ? [{ text: topSinger }] : []),
    { text: sessionSinger ?? fallbackSinger ?? '' },
    ...(freshKeyword ? [{ text: freshKeyword, isTag: !!freshTag }] : []),
  ]).slice(0, 4)
}

const uniqQueries = (queries: RadioQuery[]): RadioQuery[] => {
  const seen = new Set<string>()
  const result: RadioQuery[] = []
  for (const query of queries) {
    const text = query.text.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    result.push({ text, isTag: query.isTag })
  }
  return result
}

const SEARCH_TASK_WAIT = 3000
const SEARCH_MAX_WAIT = 2600
const SEARCH_MIN_RESULTS = 24
const waitWithFallback = <T>(promise: Promise<T>, timeout: number, fallback: T): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(fallback), timeout)
    }),
  ]).catch(() => fallback)

// 过滤：高光片段/短音频、伴奏/纯音乐、名字或歌手乱填的在线结果
const MIN_RADIO_INTERVAL_SECONDS = 90
const JUNK_SONG_RXP =
  /伴奏|纯音乐|消音|伴唱|卡拉\s*ok|karaoke|off\s*vocal|instrument|演奏版|钢琴版|吉他版|八音盒|铃声|试听|片段|串烧|车载|\bdj\b|dj版|remix/i
const parseIntervalSeconds = (interval?: string | null): number | null => {
  if (!interval) return null
  const parts = interval.split(':').map((n) => parseInt(n, 10))
  if (parts.some((n) => Number.isNaN(n))) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  const sec = parseInt(interval, 10)
  return Number.isNaN(sec) ? null : sec
}
const isUsableOnlineSong = (item: AnyListen.Music.MusicInfoOnline) => {
  const name = (item.name ?? '').trim()
  const singer = (item.singer ?? '').trim()
  if (!name || !singer) return false
  if (name.length > 45) return false
  if (/未知|unknown|佚名/i.test(singer)) return false
  if (JUNK_SONG_RXP.test(name) || JUNK_SONG_RXP.test(singer)) return false
  const interval = parseIntervalSeconds(item.interval)
  if (interval != null && interval < MIN_RADIO_INTERVAL_SECONDS) return false
  return true
}

const searchOnlineSongs = async (queries: RadioQuery[]): Promise<AnyListen.Music.MusicInfoOnline[]> => {
  const sources = getRadioMusicSearchSources()
  if (!queries.length || !sources.length) return []
  const tasks: Array<{ query: RadioQuery; source: RadioSearchSource }> = []
  for (const query of queries) {
    const picked = sources.length > 1 ? pickRandom(sources, 2) : sources
    for (const source of picked) tasks.push({ query, source })
  }
  // 边搜边收：凑够一批候选或到等待上限就先开始播放，不等慢的源
  return new Promise((resolve) => {
    const collected: AnyListen.Music.MusicInfoOnline[] = []
    let finished = 0
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(collected)
    }
    const timer = setTimeout(finish, SEARCH_MAX_WAIT)
    for (const { query, source } of tasks) {
      const queryTitle = query.isTag ? normalizeTitle(query.text) : ''
      void waitWithFallback(
        (async () => {
          const { promise } = search(source.extensionId, source.id, query.text, '', 1, 30)
          const res = await promise
          let list = res.list ?? []
          if (queryTitle) list = list.filter((item) => normalizeTitle(item.name ?? '', item.singer) !== queryTitle)
          return list.filter(isUsableOnlineSong)
        })(),
        SEARCH_TASK_WAIT,
        [] as AnyListen.Music.MusicInfoOnline[]
      ).then((list) => {
        finished++
        if (done) return
        collected.push(...list)
        if (collected.length >= SEARCH_MIN_RESULTS || finished >= tasks.length) finish()
      })
    }
  })
}

const collectOnlineCandidates = (
  results: AnyListen.Music.MusicInfoOnline[],
  data: RadioData
): { songs: AnyListen.Music.MusicInfo[]; rareSongs: AnyListen.Music.MusicInfo[] } => {
  const songs: AnyListen.Music.MusicInfo[] = []
  const rareSongs: AnyListen.Music.MusicInfo[] = []
  const seen = new Set<string>()
  for (const item of results) {
    if (!item?.name) continue
    for (const part of splitSingers(item.singer ?? '')) {
      const name = part.trim()
      if (name) sessionOnlineSingers.add(name)
    }
    const title = normalizeTitle(item.name, item.singer)
    if (!title) continue
    const key = `${title}::${normalizeSingerKey(item.singer ?? '')}`
    // 本地曲库已有的歌（含被禁的）不再重复出现在线版本
    if (seen.has(key) || data.localKeys.has(key)) continue
    seen.add(key)
    const kind = classifySong(title, item.singer ?? '', data.exclusions)
    if (kind === 'ban') continue
    if (kind === 'rare') rareSongs.push(item)
    else songs.push(item)
  }
  return { songs, rareSongs }
}

interface RadioBatch {
  queue: AnyListen.Music.MusicInfo[]
  data: RadioData
  usedKeys: Set<string>
}

const appendExplorationSongs = async (
  listId: string,
  data: RadioData,
  usedKeys: Set<string>,
  probeCount: number
): Promise<void> => {
  if (probeCount <= 0) return
  try {
    const hotKeywords = await getRandomHotKeywords()
    if (!hotKeywords.length) return
    const results = await searchOnlineSongs(pickRandom(hotKeywords, 1).map((text) => ({ text })))
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const cands = collectOnlineCandidates(results, data).songs
    const batch: AnyListen.Music.MusicInfo[] = []
    for (const song of cands) {
      if (batch.length >= probeCount) break
      const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
      if (usedKeys.has(key)) continue
      usedKeys.add(key)
      batch.push(song)
    }
    if (!batch.length) return
    const newItems = createPlayMusicInfoList({
      musicInfos: batch,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
    })
    await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
    for (const song of batch) radioState.reasons[song.id] = { kind: 'explore' }
    console.log(`[radio] explore appended ${batch.length}`)
  } catch (err) {
    console.warn('[radio] exploration failed', err)
  }
}

const buildRadioQueue = async (seed?: AnyListen.Music.MusicInfo | null): Promise<RadioBatch> => {
  await loadSoftSignals(true)
  const data = await collectRadioData()
  const queries = await buildSearchQueries(data, seed ?? null)
  const onlineResults = await searchOnlineSongs(queries)
  const online = collectOnlineCandidates(onlineResults, data)

  radioState.reasons = {}
  const reasons = radioState.reasons
  const queue: AnyListen.Music.MusicInfo[] = []
  if (seed) queue.push(seed)

  // 全网歌曲：个人模式按偏好与种子相似度加权，随机模式直接随机
  queue.push(...diverseWeightedOrder(online.songs, buildWeights(online.songs, radioState.mode, seed ?? null, data, reasons)))

  // 本地曲库里未收藏、不在下载列表内的歌
  const localRest = data.songs.filter((m) => m.id !== seed?.id)
  queue.push(...diverseWeightedOrder(localRest, buildWeights(localRest, radioState.mode, seed ?? null, data, reasons)))

  const rareSeen = new Set<string>()
  const rarePool = [...data.rareSongs, ...online.rareSongs].filter((m) => {
    if (m.id === seed?.id) return false
    const key = `${normalizeTitle(m.name ?? '', m.singer)}::${normalizeSingerKey(m.singer ?? '')}`
    if (rareSeen.has(key)) return false
    rareSeen.add(key)
    return true
  })
  if (rarePool.length) {
    if (!queue.length) {
      // 只剩同歌名不同歌手的版本时正常轮播，避免电台完全没歌可播
      queue.push(...diverseWeightedOrder(rarePool, buildWeights(rarePool, radioState.mode, seed ?? null, data, reasons)))
    } else if (Math.random() < RARE_SONG_CHANCE) {
      const picked = pickWeightedSong(rarePool, buildWeights(rarePool, radioState.mode, seed ?? null, data, reasons))
      if (picked) {
        const insertIndex = 1 + Math.floor(Math.random() * queue.length)
        queue.splice(insertIndex, 0, picked)
      }
    }
  }
  const usedKeys = new Set(
    queue.map((m) => `${normalizeTitle(m.name ?? '', m.singer)}::${normalizeSingerKey(m.singer ?? '')}`)
  )
  return { queue, data, usedKeys }
}

const isRadioPlayStale = (buildSeq: number, startSeq: number) =>
  buildSeq !== radioBuildSeq || !radioState.active || getListPlaySeq() !== startSeq

const playRadioQueue = async (seed?: AnyListen.Music.MusicInfo | null): Promise<boolean> => {
  const buildSeq = ++radioBuildSeq
  const startSeq = getListPlaySeq()
  const { queue, data, usedKeys } = await buildRadioQueue(seed)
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
  currentSeed = seed ?? null
  radioState.seedName = seed?.name ?? ''
  radioState.seedSinger = seed?.singer ?? ''
  await playList(listId, queue, 0, true)
  void appendExplorationSongs(listId, data, usedKeys, queue.length < 5 ? 0 : Math.max(1, Math.round(queue.length * 0.1)))
  return true
}

const REPLENISH_THRESHOLD = 5
const REPLENISH_BATCH_MAX = 30

export const checkReplenishRadioQueue = () => {
  if (!radioState.active || replenishing) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  const remaining = playerState.playList.length - 1 - playerState.playInfo.index
  if (remaining > REPLENISH_THRESHOLD) return
  void replenishRadioQueue(listId)
}

const replenishRadioQueue = async (listId: string) => {
  if (replenishing) return
  replenishing = true
  try {
    await loadSoftSignals(true)
    const data = await collectRadioData()
    const queries = await buildSearchQueries(data, currentSeed)
    const onlineResults = await searchOnlineSongs(queries)
    const online = collectOnlineCandidates(onlineResults, data)
    const usedKeys = new Set<string>()
    for (const m of playerState.playList) {
      if (m.playLater) continue
      usedKeys.add(
        `${normalizeTitle(m.musicInfo.name ?? '', m.musicInfo.singer)}::${normalizeSingerKey(m.musicInfo.singer ?? '')}`
      )
    }
    const fresh: AnyListen.Music.MusicInfo[] = []
    for (const song of online.songs) {
      const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
      if (usedKeys.has(key)) continue
      usedKeys.add(key)
      fresh.push(song)
    }
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const batchReasons: Record<string, RadioReason> = {}
    const weights = buildWeights(fresh, radioState.mode, currentSeed, data, batchReasons)
    const batch = diverseWeightedOrder(fresh, weights).slice(0, REPLENISH_BATCH_MAX)
    if (!batch.length) return
    const newItems = createPlayMusicInfoList({
      musicInfos: batch,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
    })
    await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
    for (const song of batch) {
      const reason = batchReasons[song.id]
      if (reason) radioState.reasons[song.id] = reason
    }
    console.log(`[radio] replenish appended ${batch.length}`)
    void appendExplorationSongs(listId, data, usedKeys, batch.length < 5 ? 0 : Math.max(1, Math.round(batch.length * 0.1)))
  } catch (err) {
    console.warn('[radio] replenish failed', err)
  } finally {
    replenishing = false
  }
}

export const startRadio = async (seed?: AnyListen.Music.MusicInfo) => {
  resetSessionSignals()
  sessionOnlineSingers.clear()
  if (prevPlayMethod == null) prevPlayMethod = getPlayMethod()
  radioState.active = true
  radioState.open = true
  radioState.seedOpen = !!seed
  radioState.lastDislike = null
  const ok = await playRadioQueue(seed ?? null)
  if (!ok) {
    radioState.active = false
    radioState.open = false
    radioState.seedOpen = false
    radioState.seedName = ''
    radioState.seedSinger = ''
  }
}

export const openRadioPage = () => {
  if (!radioState.active) return
  radioState.open = true
  radioState.seedOpen = false
  const listId = String(playerState.playInfo.listId ?? '')
  if (!playerState.playMusicInfo || playerState.isPlayedStop || !listId.startsWith('radio_')) {
    // 电台队列已失效（切过别的列表/定时停止等），重新生成队列并播放
    void playRadioQueue(null)
    return
  }
  // 电台仍激活但处于暂停或后台被系统打断的状态时，重新进入电台页即恢复播放
  if (!playerState.playing || !playerState.playerPlaying) play()
}

export const closeRadioPage = () => {
  radioState.open = false
  radioState.seedOpen = false
}

/** 从「种子电台」页面返回电台主页面 */
export const closeSeedPage = () => {
  radioState.seedOpen = false
}

export const exitRadio = () => {
  resetSessionSignals()
  // 退出电台 = 真正关闭：立即停止播放（收起是 RadioPage 的返回键，保持播放）
  stop()
  radioState.active = false
  radioState.open = false
  radioState.seedOpen = false
  radioState.seedName = ''
  radioState.seedSinger = ''
  radioState.lastDislike = null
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
  radioState.seedOpen = false
  radioState.lastDislike = null
  await playRadioQueue(null)
}

export const dislikeRadioMusic = async (reason: RadioDislikeReason): Promise<RadioLastDislike | null> => {
  const info = playerState.playMusicInfo?.musicInfo
  if (!info) return null
  const name = info.name ?? ''
  const singer = info.singer ?? ''
  // 三个选项都是软信号（只影响之后电台生成时的权重，不写 dislike 规则、不影响播放列表），按 版本 < 歌手 < 歌曲 递增强度
  const keys = await addSoftSignal(reason, info)
  const entry: RadioLastDislike = { kind: reason, name, singer, keys }
  radioState.lastDislike = entry
  // 点击后立即切到下一首
  window.setTimeout(() => {
    if (playerState.playMusicInfo?.musicInfo.id === info.id) {
      ignoreNextFastSkip()
      void skipNext()
    }
  }, 120)
  return entry
}

export const undoDislike = async (): Promise<boolean> => {
  const entry = radioState.lastDislike
  if (!entry) return false
  await removeSoftSignal(entry.kind, entry.keys)
  radioState.lastDislike = null
  return true
}

export const startHeartbeatRadio = async () => {
  const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
  if (!loveSongs.length) {
    showNotify(i18n.t('radio__heartbeat_empty'))
    return
  }
  const seed = loveSongs[Math.floor(Math.random() * loveSongs.length)]
  await startRadio(seed)
}
