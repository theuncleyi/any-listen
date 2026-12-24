// 候选预生成 + 云端缓存：队列构建/补给剩下的候选池写入本地（25 分钟有效）并同步到云端
// （loader 扩展配置），下次进电台 / 补给优先复用，几乎瞬时出歌；过期或已听/坏源自动过滤

import { getExtensionConfigValues, updateExtensionSettings } from '@/shared/ipc/extension'

import { isRecentlyPlayed } from './feedback'
import { getSongPlatform, isPlatformAccepted } from './platformHealth'
import { isCoverJunk } from './songFilter'

const LOCAL_POOL_KEY = 'radioCandidatePool2'
const CLOUD_POOL_KEY = 'radioCandidateCloud'
const POOL_TTL = 25 * 60 * 1000
const LOCAL_POOL_MAX = 60
const CLOUD_POOL_MAX = 40
const CLOUD_PUSH_INTERVAL = 3 * 60 * 1000

type PoolSong = AnyListen.Music.MusicInfoOnline
interface PoolPayload {
  at: number
  songs: PoolSong[]
}
const isPoolSong = (value: unknown): value is PoolSong => {
  if (!value || typeof value !== 'object') return false
  const song = value as Partial<PoolSong>
  return typeof song.id === 'string' && typeof song.name === 'string' && song.isLocal === false && !!song.meta && typeof song.meta === 'object'
}
const compactSong = (song: PoolSong): PoolSong =>
  ({
    id: song.id,
    name: song.name,
    singer: song.singer,
    interval: song.interval,
    isLocal: false,
    meta: song.meta,
  }) as PoolSong
const MIN_POOL_INTERVAL_SECONDS = 120
const parsePoolInterval = (interval?: string): number | null => {
  if (!interval) return null
  const parts = interval.split(':').map((n) => parseInt(n, 10))
  if (parts.some((n) => Number.isNaN(n))) return null
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
  const sec = parseInt(interval, 10)
  return Number.isNaN(sec) ? null : sec
}
const acceptSong = (song: PoolSong): boolean => {
  const interval = parsePoolInterval(song.interval)
  if (interval != null && interval < MIN_POOL_INTERVAL_SECONDS) return false
  if (isCoverJunk(song.name, song.singer)) return false
  if (isRecentlyPlayed(song)) return false
  const platform = getSongPlatform(song)
  if (platform && !isPlatformAccepted(platform)) return false
  return true
}

let lastCloudPushAt = 0
const writeLocal = (payload: PoolPayload) => {
  try {
    localStorage.setItem(LOCAL_POOL_KEY, JSON.stringify(payload))
  } catch {}
}

const filterSongs = (songs: PoolSong[], max: number): AnyListen.Music.MusicInfo[] => {
  const seen = new Set<string>()
  const result: AnyListen.Music.MusicInfo[] = []
  for (const song of songs) {
    if (seen.has(song.id)) continue
    seen.add(song.id)
    if (!acceptSong(song)) continue
    result.push(song)
    if (result.length >= max) break
  }
  return result
}

/** 只读本地候选池（同步、无 IPC，进电台快速通道用） */
export const loadLocalCandidatePool = (max = 24): AnyListen.Music.MusicInfo[] => {
  let songs: PoolSong[] = []
  try {
    const raw = localStorage.getItem(LOCAL_POOL_KEY)
    if (raw) {
      const payload = JSON.parse(raw) as PoolPayload
      if (payload && typeof payload.at === 'number' && Date.now() - payload.at < POOL_TTL && Array.isArray(payload.songs)) {
        songs = payload.songs.filter(isPoolSong)
      }
    }
  } catch {}
  return filterSongs(songs, max)
}

export const loadCandidatePool = async (max = 24): Promise<AnyListen.Music.MusicInfo[]> => {
  let songs: PoolSong[] = []
  let at = 0
  try {
    const raw = localStorage.getItem(LOCAL_POOL_KEY)
    if (raw) {
      const payload = JSON.parse(raw) as PoolPayload
      if (payload && typeof payload.at === 'number' && Date.now() - payload.at < POOL_TTL && Array.isArray(payload.songs)) {
        songs = payload.songs.filter(isPoolSong)
        at = payload.at
      }
    }
  } catch {}
  // 本地池缺失或偏旧（>10 分钟）时尝试读云端共享池
  if (!songs.length || Date.now() - at > 10 * 60 * 1000) {
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [CLOUD_POOL_KEY])) as Record<string, unknown>
      const cloud = cfg[CLOUD_POOL_KEY] as PoolPayload | undefined
      if (cloud && typeof cloud.at === 'number' && Date.now() - cloud.at < POOL_TTL && Array.isArray(cloud.songs)) {
        const seen = new Set(songs.map((song) => song.id))
        for (const song of cloud.songs) {
          if (!isPoolSong(song) || seen.has(song.id)) continue
          seen.add(song.id)
          songs.push(song)
        }
        if (songs.length) {
          at = Math.max(at, cloud.at)
          writeLocal({ at, songs: songs.slice(0, LOCAL_POOL_MAX) })
        }
      }
    } catch {}
  }
  return filterSongs(songs, max)
}

export const saveCandidatePool = (songs: AnyListen.Music.MusicInfo[], syncCloud = true) => {
  const online: PoolSong[] = []
  for (const song of songs) {
    if (song.isLocal) continue
    if (!isPoolSong(song)) continue
    online.push(compactSong(song))
    if (online.length >= LOCAL_POOL_MAX) break
  }
  if (!online.length) return
  const payload: PoolPayload = { at: Date.now(), songs: online }
  writeLocal(payload)
  if (!syncCloud || Date.now() - lastCloudPushAt < CLOUD_PUSH_INTERVAL) return
  lastCloudPushAt = Date.now()
  void updateExtensionSettings('musicfree-source-loader', {
    [CLOUD_POOL_KEY]: { at: payload.at, songs: online.slice(0, CLOUD_POOL_MAX) },
  }).catch(() => {})
}
