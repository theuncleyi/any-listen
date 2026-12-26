// 主题电台自生长歌手池：查询种子挑选、从关键词搜索结果挖掘、被不喜欢/封禁时从所有主题剔除
import { getSingerFeedbackMultiplier } from './feedback'
import { normalizeTag, pickRandom, splitSingers } from './queueRules'
import { radioRuntime } from './runtime'
import { isSingerTempMuted } from './softReduce'
import { loadThemeArtistStore, saveThemeArtistStore } from './themeArtists'

// ---- 主题歌手自生长池：从关键词搜索结果里挖掘未收录的歌手，后续批次直接按歌手搜索（越用池子越大）----
const THEME_ARTISTS_MAX = 80
export const getDiscoveredThemeArtists = (themeId: string): string[] => {
  const entry = loadThemeArtistStore()[themeId]
  return Array.isArray(entry?.artists) ? entry.artists : []
}
export const pickDiscoveredArtist = (themeId: string, excludeNorms: Set<string>): string => {
  const pool = getDiscoveredThemeArtists(themeId).filter(
    (name) => !excludeNorms.has(normalizeTag(name)) && !radioRuntime.recentQuerySingers.includes(name) && !isSingerTempMuted(name)
  )
  return pickRandom(pool, 1)[0] ?? ''
}
/** 把歌手从所有主题的自生长池里剔除（用户点「不喜欢这个歌手」/临时封禁时调用） */
export const removeDiscoveredThemeArtist = (singer: string | undefined) => {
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
export const mineThemeArtists = (themeId: string, songs: AnyListen.Music.MusicInfo[], keyword?: string) => {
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

