// 电台偏好基础数据：本地曲库/收藏/下载/播传统计收集 + 缓存 + 排除判定（收藏/下载/本地曲库不进电台）
import { get } from 'svelte/store'

import { LIST_IDS } from '@any-listen/common/constants'

import { getListMusics } from '@/modules/musicLibrary/actions'
import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
import { getDownloadedSongs, getPlayStatistics } from '@/shared/ipc/list'

import { isSameSinger, isSameTitleNorm, normalizeSingerKey, normalizeTag, normalizeTitle } from './queueRules'

export interface ExclusionEntry {
  title: string
  singer: string
}

export interface RadioData {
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

export const classifySong = (title: string, singer: string, exclusions: ExclusionEntry[]): 'none' | 'rare' | 'ban' => {
  let titleHit = false
  for (const entry of exclusions) {
    if (!isSameTitleNorm(title, entry.title)) continue
    if (isSameSinger(singer, entry.singer)) return 'ban'
    titleHit = true
  }
  return titleHit ? 'rare' : 'none'
}

const buildExclusionEntries = (
  downloaded: AnyListen.IPCList.DownloadedSong[],
  loveSongs: AnyListen.Music.MusicInfo[]
): ExclusionEntry[] => {
  const exclusions: ExclusionEntry[] = []
  for (const item of downloaded) {
    exclusions.push({ title: normalizeTitle(item.name ?? '', item.singer), singer: item.singer ?? '' })
  }
  for (const song of loveSongs) {
    exclusions.push({ title: normalizeTitle(song.name ?? '', song.singer), singer: song.singer ?? '' })
  }
  return exclusions
}

// 收藏/下载排除表快照：进电台/补货前强制刷新，收藏或下载后立刻生效（不受 15 分钟曲库缓存影响）
let exclusionSnapshot: ExclusionEntry[] | null = null
let exclusionSnapshotAt = 0
let exclusionRefreshing: Promise<ExclusionEntry[]> | null = null
export const refreshExclusions = (maxAgeMs = 0): Promise<ExclusionEntry[]> => {
  if (exclusionRefreshing) return exclusionRefreshing
  if (exclusionSnapshot && maxAgeMs > 0 && Date.now() - exclusionSnapshotAt < maxAgeMs) return Promise.resolve(exclusionSnapshot)
  const task = (async (): Promise<ExclusionEntry[]> => {
    try {
      const [downloaded, loveSongs] = await Promise.all([getDownloadedSongs(), getListMusics(LIST_IDS.LOVE)])
      exclusionSnapshot = buildExclusionEntries(downloaded, loveSongs)
      exclusionSnapshotAt = Date.now()
      if (radioDataCache) radioDataCache.data.exclusions = exclusionSnapshot
    } catch {
      // 取排除表失败时沿用上一次快照，避免误把已收藏/已下载的歌放进来
    }
    return exclusionSnapshot ?? radioDataCache?.data.exclusions ?? []
  })()
  exclusionRefreshing = task
  void task.finally(() => {
    if (exclusionRefreshing === task) exclusionRefreshing = null
  })
  return task
}
export const getLatestExclusions = (): ExclusionEntry[] =>
  exclusionSnapshot ?? radioDataCache?.data.exclusions ?? []
// 同一会话里收藏/取消收藏后立刻刷新排除表，避免刚收藏的歌继续被搜出来或从候选池补进队列
musicLibraryEvent.on('listMusicChanged', (ids) => {
  if (!ids.includes(LIST_IDS.LOVE)) return
  exclusionSnapshotAt = 0
  void refreshExclusions()
})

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
  const exclusions = buildExclusionEntries(downloaded, loveSongs)
  exclusionSnapshot = exclusions
  exclusionSnapshotAt = Date.now()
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
export const EMPTY_RADIO_DATA: RadioData = {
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
export const collectRadioDataCached = async (): Promise<RadioData> => {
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


/** 已缓存的曲库数据（未加载时返回 null；快速通道同步读取用） */
export const getCachedRadioData = (): RadioData | null => radioDataCache?.data ?? null
