import { getRadioSoftSignals, updateRadioSoftSignal } from '@/shared/ipc/list'

const LEGACY_SIGNAL_KEY = 'radioSoftSignals'
const LEGACY_REDUCE_KEY = 'radioSoftReduce'

const normalize = (val?: string) => (val ?? '').trim().toLocaleLowerCase()

const splitSingerNames = (singer?: string) =>
  (singer ?? '')
    .split(/[、,，&/／;；]+/)
    .map((s) => normalize(s))
    .filter(Boolean)

export const getVersionKey = (musicInfo: {
  name?: string
  singer?: string
  meta?: { albumName?: string }
}) => `${normalize(musicInfo.name)}::${normalize(musicInfo.singer)}::${normalize(musicInfo.meta?.albumName)}`

export const getSongKey = (musicInfo: { name?: string; singer?: string }) =>
  `${normalize(musicInfo.name)}::${normalize(musicInfo.singer)}`

export type SoftSignalKind = 'version' | 'singer' | 'song'

// 三档软信号降权系数：不喜欢这首歌 > 不喜欢这个歌手 > 只是不喜欢这个版本（永远不会是 0，不会一棒子打死）
const SOFT_MULTIPLIER: Record<SoftSignalKind, number> = {
  version: 0.25,
  singer: 0.08,
  song: 0.02,
}

interface SoftSignalSets {
  version: Set<string>
  singer: Set<string>
  song: Set<string>
}

const KINDS: SoftSignalKind[] = ['version', 'singer', 'song']

const emptySets = (): SoftSignalSets => ({
  version: new Set(),
  singer: new Set(),
  song: new Set(),
})

let sets: SoftSignalSets | null = null
let loadingPromise: Promise<void> | null = null
let migratedLegacy = false

const parseLocalLegacy = (): Record<SoftSignalKind, string[]> | null => {
  const result: Record<SoftSignalKind, string[]> = { version: [], singer: [], song: [] }
  let found = false
  try {
    const raw = localStorage.getItem(LEGACY_SIGNAL_KEY)
    if (raw) {
      found = true
      const data = JSON.parse(raw) as Record<string, unknown> | null
      for (const kind of KINDS) {
        const arr = data?.[kind]
        if (Array.isArray(arr)) {
          for (const v of arr) {
            if (typeof v === 'string' && v) result[kind].push(v)
          }
        }
      }
    }
  } catch {}
  try {
    const raw = localStorage.getItem(LEGACY_REDUCE_KEY)
    if (raw) {
      found = true
      const arr: unknown = JSON.parse(raw)
      if (Array.isArray(arr)) {
        for (const v of arr) {
          if (typeof v === 'string' && v) result.version.push(v)
        }
      }
    }
  } catch {}
  return found ? result : null
}

const migrateLegacyLocal = async () => {
  if (migratedLegacy) return
  migratedLegacy = true
  const legacy = parseLocalLegacy()
  if (!legacy) return
  const current = (sets ??= emptySets())
  for (const kind of KINDS) {
    const newKeys: string[] = []
    for (const key of legacy[kind]) {
      if (current[kind].has(key)) continue
      current[kind].add(key)
      newKeys.push(key)
    }
    if (newKeys.length) {
      try {
        await updateRadioSoftSignal({ op: 'add', kind, keys: newKeys })
      } catch {}
    }
  }
  try {
    localStorage.removeItem(LEGACY_SIGNAL_KEY)
    localStorage.removeItem(LEGACY_REDUCE_KEY)
  } catch {}
}

const fetchSignals = async () => {
  try {
    const data = await getRadioSoftSignals()
    sets = {
      version: new Set(Array.isArray(data?.version) ? data.version : []),
      singer: new Set(Array.isArray(data?.singer) ? data.singer : []),
      song: new Set(Array.isArray(data?.song) ? data.song : []),
    }
  } catch {
    sets ??= emptySets()
  }
  await migrateLegacyLocal()
}

/** 从共享同步文件加载软信号（force 时重新拉取，拿到其他端的改动） */
export const loadSoftSignals = async (force = false): Promise<void> => {
  if (!force && sets) return
  if (!force && loadingPromise) return loadingPromise
  const promise = fetchSignals()
  loadingPromise = promise
  try {
    await promise
  } finally {
    if (loadingPromise === promise) loadingPromise = null
  }
}

const getKeysForKind = (
  kind: SoftSignalKind,
  musicInfo: { name?: string; singer?: string; meta?: { albumName?: string } }
): string[] => {
  switch (kind) {
    case 'version':
      return [getVersionKey(musicInfo)]
    case 'song':
      return [getSongKey(musicInfo)]
    case 'singer':
      return splitSingerNames(musicInfo.singer)
  }
}

/** 添加软信号并返回写入的 key，用于撤销 */
export const addSoftSignal = async (
  kind: SoftSignalKind,
  musicInfo: { name?: string; singer?: string; meta?: { albumName?: string } }
): Promise<string[]> => {
  await loadSoftSignals()
  const keys = getKeysForKind(kind, musicInfo)
  const target = (sets ??= emptySets())[kind]
  const added: string[] = []
  for (const key of keys) {
    if (!key) continue
    if (!target.has(key)) {
      target.add(key)
      added.push(key)
    }
  }
  if (added.length) {
    try {
      await updateRadioSoftSignal({ op: 'add', kind, keys: added })
    } catch {}
  }
  return keys.filter(Boolean)
}

export const removeSoftSignal = async (kind: SoftSignalKind, keys: string[]) => {
  await loadSoftSignals()
  const target = (sets ??= emptySets())[kind]
  const removed: string[] = []
  for (const key of keys) {
    if (target.delete(key)) removed.push(key)
  }
  if (removed.length) {
    try {
      await updateRadioSoftSignal({ op: 'remove', kind, keys: removed })
    } catch {}
  }
}

export const getSoftWeightMultiplier = (musicInfo: {
  name?: string
  singer?: string
  meta?: { albumName?: string }
}) => {
  let multiplier = 1
  const singerParts = splitSingerNames(musicInfo.singer)
  if (singerParts.some((singer) => isSingerTempMuted(singer))) multiplier *= 0.001
  else if (sets && singerParts.some((singer) => sets!.singer.has(singer))) {
    multiplier *= SOFT_MULTIPLIER.singer
  }
  if (!sets) return multiplier
  if (sets.version.has(getVersionKey(musicInfo))) multiplier *= SOFT_MULTIPLIER.version
  if (sets.song.has(getSongKey(musicInfo))) multiplier *= SOFT_MULTIPLIER.song
  return multiplier
}

/** 当前生效的软信号（口味管理面板展示） */
export const getSoftSignalEntries = (): Record<SoftSignalKind, string[]> => {
  const result: Record<SoftSignalKind, string[]> = { version: [], singer: [], song: [] }
  if (!sets) return result
  for (const kind of KINDS) result[kind] = [...sets[kind]]
  return result
}

/** 清空全部软信号 */
export const clearSoftSignals = async () => {
  await loadSoftSignals()
  if (!sets) return
  const pending: Array<Promise<void>> = []
  for (const kind of KINDS) {
    const keys = [...sets[kind]]
    if (!keys.length) continue
    sets[kind].clear()
    pending.push(
      updateRadioSoftSignal({ op: 'remove', kind, keys }).catch(() => {})
    )
  }
  if (pending.length) await Promise.all(pending)
}

// ---- 临时封禁歌手（如 7 天别再放）：到期自动恢复 ----
const TEMP_MUTE_KEY = 'radioTempMutedSingers'
interface TempMuteEntry {
  name: string
  until: number
}
type TempMuteStore = Record<string, TempMuteEntry>
let tempMuteCache: TempMuteStore | null = null
const loadTempMutes = (): TempMuteStore => {
  if (tempMuteCache) return tempMuteCache
  try {
    const raw = JSON.parse(localStorage.getItem(TEMP_MUTE_KEY) ?? '{}') as unknown
    tempMuteCache = raw && typeof raw === 'object' ? (raw as TempMuteStore) : {}
  } catch {
    tempMuteCache = {}
  }
  return tempMuteCache
}
const saveTempMutes = () => {
  try {
    localStorage.setItem(TEMP_MUTE_KEY, JSON.stringify(tempMuteCache ?? {}))
  } catch {}
}
const pruneTempMutes = (store: TempMuteStore) => {
  const now = Date.now()
  let changed = false
  for (const key of Object.keys(store)) {
    if (!store[key] || store[key].until <= now) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete store[key]
      changed = true
    }
  }
  if (changed) saveTempMutes()
}
export const muteSingerTemp = (singer: string | undefined, days = 7): { names: string[]; until: number } => {
  const store = loadTempMutes()
  pruneTempMutes(store)
  const until = Date.now() + Math.max(1, days) * 24 * 60 * 60 * 1000
  const names: string[] = []
  for (const raw of (singer ?? '').split(/[、,，&/／;；]+/).map((s) => s.trim()).filter(Boolean)) {
    const norm = normalize(raw)
    if (!norm) continue
    store[norm] = { name: raw, until }
    names.push(raw)
  }
  saveTempMutes()
  return { names, until }
}
export const unmuteSingers = (names: string[]) => {
  const store = loadTempMutes()
  let changed = false
  for (const name of names) {
    const norm = normalize(name)
    if (norm && store[norm]) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete store[norm]
      changed = true
    }
  }
  if (changed) saveTempMutes()
}
export const isSingerTempMuted = (singer?: string): boolean => {
  const store = loadTempMutes()
  pruneTempMutes(store)
  for (const part of (singer ?? '').split(/[、,，&/／;；]+/)) {
    const norm = normalize(part)
    if (norm && store[norm]) return true
  }
  return false
}
export const getTempMutedSingers = (): Array<{ name: string; until: number }> => {
  const store = loadTempMutes()
  pruneTempMutes(store)
  return Object.values(store)
    .filter((entry) => entry && entry.until > Date.now())
    .sort((a, b) => a.until - b.until)
    .map((entry) => ({ name: entry.name, until: entry.until }))
}
export const clearTempMutedSingers = () => {
  tempMuteCache = {}
  saveTempMutes()
}

// ---- 电台「不喜欢」历史记录（口味管理面板展示）----
const DISLIKE_LOG_KEY = 'radioDislikeLog'
export interface RadioDislikeLogEntry {
  at: number
  kind: string
  reason?: string
  name: string
  singer: string
  style?: string
  removed?: number
  mutedUntil?: number
}
export const getDislikeLog = (): RadioDislikeLogEntry[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(DISLIKE_LOG_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? (raw as RadioDislikeLogEntry[]) : []
  } catch {
    return []
  }
}
export const appendDislikeLog = (entry: RadioDislikeLogEntry) => {
  try {
    const next = [entry, ...getDislikeLog()].slice(0, 60)
    localStorage.setItem(DISLIKE_LOG_KEY, JSON.stringify(next))
  } catch {}
}
export const clearDislikeLog = () => {
  try {
    localStorage.removeItem(DISLIKE_LOG_KEY)
  } catch {}
}
