// 主题电台（曲风/场景/心情）自生长歌手池的本地存储 + 云端同步合并
export interface ThemeArtistEntry {
  artists: string[]
  at: number
}
export type ThemeArtistStore = Record<string, ThemeArtistEntry>

const KEY = 'radioThemeDiscoveredArtists'
let cache: ThemeArtistStore | null = null

export const loadThemeArtistStore = (): ThemeArtistStore => {
  if (cache) return cache
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    cache = raw && typeof raw === 'object' ? (raw as ThemeArtistStore) : {}
  } catch {
    cache = {}
  }
  return cache
}
export const saveThemeArtistStore = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache ?? {}))
  } catch {}
}

/** 云端同步导出（只带有内容的主题） */
export const getThemeArtistCloudPayload = (): ThemeArtistStore => {
  const store = loadThemeArtistStore()
  const out: ThemeArtistStore = {}
  for (const [id, entry] of Object.entries(store)) {
    if (!entry || !Array.isArray(entry.artists) || !entry.artists.length) continue
    out[id] = { artists: entry.artists.slice(0, 80), at: entry.at ?? 0 }
  }
  return out
}

/** 云端同步合并：每个主题取 updatedAt 更新的一份（保留本地删除/剔除结果） */
export const mergeThemeArtistsFromCloud = (remote: unknown) => {
  if (!remote || typeof remote !== 'object') return
  const store = loadThemeArtistStore()
  let changed = false
  for (const [id, rawEntry] of Object.entries(remote as Record<string, unknown>)) {
    const entry = rawEntry as Partial<ThemeArtistEntry> | null
    if (!entry || !Array.isArray(entry.artists)) continue
    const incoming = entry.artists.filter((a): a is string => typeof a === 'string' && !!a.trim()).slice(0, 80)
    if (!incoming.length) continue
    const local = store[id]
    const incomingAt = typeof entry.at === 'number' ? entry.at : 0
    if (!local || incomingAt > (local.at ?? 0)) {
      store[id] = { artists: Array.from(new Set(incoming)), at: incomingAt }
      changed = true
    }
  }
  if (changed) saveThemeArtistStore()
}
