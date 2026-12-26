// 跨会话的听歌反馈闭环 + 风格偏好学习 + 近期已听保护 + 听歌统计（周报）
// 反馈闭环：完整听完→歌手/歌曲/风格流权重提升；几秒切走→降权。随时间衰减（14 天半衰期）
// 近期已听保护：24 小时内电台不再推荐已经听过的歌

import { getExtensionConfigValues, updateExtensionSettings } from '@/shared/ipc/extension'
import { getTempMuteCloudPayload, mergeTempMutesFromCloud } from './softReduce'
import { getThemeArtistCloudPayload, mergeThemeArtistsFromCloud } from './themeArtists'
import { t2s } from './t2s'

const FEEDBACK_KEY = 'radioListeningFeedback'
const STYLE_KEY = 'radioStyleFeedback'
const SONG_STYLE_KEY = 'radioSongStyles'
const RECENT_KEY = 'radioRecentPlayed'
const STATS_KEY = 'radioListenStats'
const RECENT_TTL = 24 * 60 * 60 * 1000
const FEEDBACK_HALF_LIFE = 14 * 24 * 60 * 60 * 1000

interface ScoreEntry {
  score: number
  updatedAt: number
}
interface FeedbackState {
  singers: Record<string, ScoreEntry>
  songs: Record<string, ScoreEntry>
}

const splitSingerParts = (singer?: string) =>
  (singer ?? '')
    .split(/[、,，&/／;；]+/)
    .map((s) => t2s(s.trim()).toLowerCase())
    .filter(Boolean)

const normalizedSingerKey = (singer?: string) => splitSingerParts(singer).sort().join('|')
const songKeyOf = (song: { name?: string; singer?: string }) =>
  `${t2s((song.name ?? '').trim()).toLowerCase()}::${normalizedSingerKey(song.singer)}`

const loadJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const data = JSON.parse(raw) as T
    return data && typeof data === 'object' ? data : fallback
  } catch {
    return fallback
  }
}
const saveJson = (key: string, data: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(data))
  } catch {}
}

const loadFeedback = (): FeedbackState => {
  const data = loadJson<Partial<FeedbackState>>(FEEDBACK_KEY, { singers: {}, songs: {} })
  return {
    singers: data.singers && typeof data.singers === 'object' ? data.singers : {},
    songs: data.songs && typeof data.songs === 'object' ? data.songs : {},
  }
}
const feedback = loadFeedback()
const persistFeedback = () => saveJson(FEEDBACK_KEY, feedback)
const decayedScore = (entry: ScoreEntry | undefined, now: number): number => {
  if (!entry) return 0
  const factor = Math.pow(0.5, Math.max(0, now - entry.updatedAt) / FEEDBACK_HALF_LIFE)
  return (entry.score ?? 0) * factor
}
const bump = (map: Record<string, ScoreEntry>, key: string, delta: number) => {
  if (!key || key === '::') return
  const now = Date.now()
  const current = decayedScore(map[key], now)
  map[key] = { score: Math.max(-2.5, Math.min(2.5, current + delta)), updatedAt: now }
}

// ---- 风格流反馈（pop/cantonese/guofeng/western/rap/country/other/taste/heartbeat） ----
const styleFeedback: Record<string, ScoreEntry> = loadJson<Record<string, ScoreEntry>>(STYLE_KEY, {})
const songStyles: Record<string, string> = loadJson<Record<string, string>>(SONG_STYLE_KEY, {})

export const setSongStyle = (song: { name?: string; singer?: string }, style?: string) => {
  const key = songKeyOf(song)
  if (!style || !key || key === '::') return
  if (songStyles[key] === style) return
  songStyles[key] = style
  saveJson(SONG_STYLE_KEY, songStyles)
  // 只保留最近 2000 条
  const keys = Object.keys(songStyles)
  if (keys.length > 2000) {
    for (const k of keys.slice(0, keys.length - 2000)) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete songStyles[k]
    }
  }
}

export const getStyleFeedbackMultiplier = (style?: string): number => {
  if (!style) return 1
  const score = decayedScore(styleFeedback[style], Date.now())
  // 反馈对风格选择的调整：负向更敏感（总快跳的风格自动缩小比例），正向适度增强
  const adj = score >= 0 ? score * 0.16 : score * 0.3
  return Math.max(0.4, Math.min(1.4, 1 + adj))
}

export const getSongStyle = (song: { name?: string; singer?: string }): string => songStyles[songKeyOf(song)] ?? ''

/** 手动调整风格反馈（「不想听这个曲风」= 负值；撤销 = 正值） */
export const bumpStyleFeedback = (style: string | undefined, delta: number): void => {
  if (!style || !delta) return
  bump(styleFeedback, style, delta)
  saveJson(STYLE_KEY, styleFeedback)
  scheduleCloudPush()
}

/** 清空所有负面风格反馈（口味面板「全部清空」用） */
export const clearStyleDislikes = (): void => {
  let changed = false
  for (const key of Object.keys(styleFeedback)) {
    if ((styleFeedback[key]?.score ?? 0) < 0) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete styleFeedback[key]
      changed = true
    }
  }
  if (!changed) return
  saveJson(STYLE_KEY, styleFeedback)
  scheduleCloudPush()
}

// ---- 听歌统计（周报）：按天记录 ----
interface DayStats {
  songs: number
  seconds: number
  finished: number
  skipped: number
  singers: Record<string, number>
  styles: Record<string, number>
  hours?: Record<string, number>
}
const stats: Record<string, DayStats> = loadJson<Record<string, DayStats>>(STATS_KEY, {})
const todayKey = () => {
  const d = new Date()
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}
const ensureDay = (key: string): DayStats => {
  let day = stats[key]
  if (!day) {
    day = { songs: 0, seconds: 0, finished: 0, skipped: 0, singers: {}, styles: {}, hours: {} }
    stats[key] = day
  }
  if (!day.singers || typeof day.singers !== 'object') day.singers = {}
  if (!day.styles || typeof day.styles !== 'object') day.styles = {}
  if (!day.hours || typeof day.hours !== 'object') day.hours = {}
  return day
}
const pruneStats = () => {
  const keys = Object.keys(stats).sort()
  if (keys.length <= 21) return
  for (const key of keys.slice(0, keys.length - 21)) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete stats[key]
  }
}

export type SongOutcome = 'finished' | 'skip' | 'partial' | 'ignored'
/** 歌曲播放结束时调用：完整听完/听完大半为正向，几秒就切走为负向（跨会话记忆）；返回结果类型供队列实时调整 */
export const recordSongOutcome = (
  song: { name?: string; singer?: string },
  playedSeconds: number,
  maxSeconds: number
): SongOutcome => {
  if (!(maxSeconds > 0) || !(playedSeconds > 0)) return 'ignored'
  const ratio = playedSeconds / maxSeconds
  const finished = playedSeconds >= maxSeconds - 3 || ratio >= 0.85
  const skippedFast = playedSeconds < 12 && ratio < 0.25
  const key = songKeyOf(song)
  const style = songStyles[key]
  const day = ensureDay(todayKey())
  day.songs += 1
  day.seconds += playedSeconds
  const hourKey = String(new Date().getHours())
  day.hours![hourKey] = (day.hours![hourKey] ?? 0) + 1
  day.styles[style ?? 'unknown'] = (day.styles[style ?? 'unknown'] ?? 0) + 1
  const mainSinger = (song.singer ?? '').trim()
  if (mainSinger) day.singers[mainSinger] = (day.singers[mainSinger] ?? 0) + 1
  if (!finished && !skippedFast) {
    pruneStats()
    saveJson(STATS_KEY, stats)
    return 'partial'
  }
  const delta = finished ? 0.35 : -0.5
  if (finished) day.finished += 1
  else day.skipped += 1
  bump(feedback.singers, normalizedSingerKey(song.singer), delta)
  bump(feedback.songs, key, delta)
  if (style) bump(styleFeedback, style, delta)
  if (activeHeartbeatCtx) {
    const bucket = heartbeatLearn[activeHeartbeatCtx] ?? (heartbeatLearn[activeHeartbeatCtx] = { singers: {}, at: 0 })
    bucket.at = Date.now()
    bump(bucket.singers, normalizedSingerKey(song.singer), delta)
    pruneHeartbeatLearn()
    saveJson(HEARTBEAT_LEARN_KEY, heartbeatLearn)
  }
  persistFeedback()
  saveJson(STYLE_KEY, styleFeedback)
  pruneStats()
  saveJson(STATS_KEY, stats)
  scheduleCloudPush()
  return finished ? 'finished' : 'skip'
}

export const getSingerFeedbackMultiplier = (singer?: string): number => {
  const key = normalizedSingerKey(singer)
  if (!key) return 1
  const score = decayedScore(feedback.singers[key], Date.now())
  // 正向只取小部分、负向全量：负反馈更谨慎
  const adj = score >= 0 ? score * 0.15 : score * 0.22
  return Math.max(0.55, Math.min(1.3, 1 + adj))
}

export const getSongFeedbackMultiplier = (song: { name?: string; singer?: string }): number => {
  const score = decayedScore(feedback.songs[songKeyOf(song)], Date.now())
  const adj = score >= 0 ? score * 0.2 : score * 0.35
  return Math.max(0.4, Math.min(1.35, 1 + adj))
}

// ---- 歌手负反馈连坐：不喜欢/快跳某歌手时，同文件夹/同专辑/合唱的相近歌手一起小幅降权 ----
const CO_PENALTY_KEY = 'radioSingerCoPenalty'
const coPenalty: Record<string, ScoreEntry> = loadJson<Record<string, ScoreEntry>>(CO_PENALTY_KEY, {})
export const recordSingerCoPenalty = (singers: string[], delta = -0.5): void => {
  if (!singers.length || !delta) return
  for (const singer of singers) {
    const key = normalizedSingerKey(singer)
    if (key && key !== '::') bump(coPenalty, key, delta)
  }
  saveJson(CO_PENALTY_KEY, coPenalty)
}
export const clearSingerCoPenalty = (): void => {
  for (const key of Object.keys(coPenalty)) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete coPenalty[key]
  }
  saveJson(CO_PENALTY_KEY, coPenalty)
}
export const getSingerCoPenaltyMultiplier = (singer?: string): number => {
  const key = normalizedSingerKey(singer)
  if (!key) return 1
  const score = decayedScore(coPenalty[key], Date.now())
  if (score >= 0) return 1
  return Math.max(0.55, 1 + score * 0.22)
}

// ---- 近期已听保护（24h 内不重复推荐） ----
const recentPlayed: Record<string, number> = loadJson<Record<string, number>>(RECENT_KEY, {})
const pruneRecent = () => {
  const now = Date.now()
  for (const key of Object.keys(recentPlayed)) {
    if (now - (recentPlayed[key] ?? 0) > RECENT_TTL) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete recentPlayed[key]
    }
  }
}
export const recordRecentPlayed = (song: { name?: string; singer?: string }) => {
  const key = songKeyOf(song)
  if (!key || key === '::') return
  recentPlayed[key] = Date.now()
  pruneRecent()
  saveJson(RECENT_KEY, recentPlayed)
}
export const isRecentlyPlayed = (song: { name?: string; singer?: string }): boolean => {
  const ts = recentPlayed[songKeyOf(song)]
  return ts != null && Date.now() - ts < RECENT_TTL
}

// ---- 周报聚合（最近 7 天） ----
export interface WeeklyReport {
  days: number
  songs: number
  minutes: number
  finished: number
  skipped: number
  topSingers: Array<{ name: string; count: number }>
  styles: Array<{ style: string; count: number }>
  /** 近 4 周的每周听歌数（最旧 → 本周） */
  weeklyTrend: number[]
  /** 24 小时时段听歌分布 */
  hourDist: number[]
  /** 最常听的小时（0-23），无数据为 null */
  peakHour: number | null
  /** 完播率 0~1 */
  completionRate: number
}
export const getWeeklyReport = (): WeeklyReport => {
  const now = new Date()
  const singers: Record<string, number> = {}
  const styles: Record<string, number> = {}
  const hourDist = Array.from({ length: 24 }, () => 0)
  const report: WeeklyReport = {
    days: 7,
    songs: 0,
    minutes: 0,
    finished: 0,
    skipped: 0,
    topSingers: [],
    styles: [],
    weeklyTrend: [],
    hourDist,
    peakHour: null,
    completionRate: 0,
  }
  let totalSeconds = 0
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getTime() - i * 86400_000)
    const key = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`
    const day = stats[key]
    if (!day) continue
    report.songs += day.songs ?? 0
    totalSeconds += day.seconds ?? 0
    report.finished += day.finished ?? 0
    report.skipped += day.skipped ?? 0
    for (const [hour, count] of Object.entries(day.hours ?? {})) {
      const h = parseInt(hour, 10)
      if (h >= 0 && h < 24) hourDist[h] = (hourDist[h] ?? 0) + count
    }
    for (const [name, count] of Object.entries(day.singers ?? {})) {
      singers[name] = (singers[name] ?? 0) + count
    }
    for (const [style, count] of Object.entries(day.styles ?? {})) {
      if (style === 'unknown') continue
      styles[style] = (styles[style] ?? 0) + count
    }
  }
  report.minutes = Math.round(totalSeconds / 60)
  report.topSingers = Object.entries(singers)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }))
  report.styles = Object.entries(styles)
    .sort((a, b) => b[1] - a[1])
    .map(([style, count]) => ({ style, count }))
  let peak = -1
  let peakCount = 0
  hourDist.forEach((count, hour) => {
    if (count > peakCount) {
      peakCount = count
      peak = hour
    }
  })
  report.peakHour = peak >= 0 ? peak : null
  const judged = report.finished + report.skipped
  report.completionRate = judged > 0 ? report.finished / judged : 0
  const weeks: number[] = []
  for (let w = 0; w < 4; w++) {
    let total = 0
    for (let i = w * 7; i < (w + 1) * 7; i++) {
      const d = new Date(now.getTime() - i * 86400_000)
      const key = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`
      total += stats[key]?.songs ?? 0
    }
    weeks.unshift(total)
  }
  report.weeklyTrend = weeks
  return report
}

// ---- 自适应参数（ε-bandit）：近期完播率高→更大胆探索，快跳多→收紧回利用 ----
const getRecentCompletionRate = (): number => {
  const now = new Date()
  let finished = 0
  let skipped = 0
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getTime() - i * 86400_000)
    const key = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`
    const day = stats[key]
    if (!day) continue
    finished += day.finished ?? 0
    skipped += day.skipped ?? 0
  }
  return (finished + 1) / (finished + skipped + 2)
}
/** 探索率 0.08~0.3 */
const EXPLORE_OVERRIDE_KEY = 'radioExploreOverride'
const STYLE_BIAS_KEY = 'radioStyleBias'
export const getExplorationRateOverride = (): number | null => {
  try {
    const raw = localStorage.getItem(EXPLORE_OVERRIDE_KEY)
    if (raw == null) return null
    const val = Number(raw)
    return Number.isFinite(val) ? val : null
  } catch {
    return null
  }
}
export const setExplorationRateOverride = (value: number | null) => {
  try {
    if (value == null) localStorage.removeItem(EXPLORE_OVERRIDE_KEY)
    else localStorage.setItem(EXPLORE_OVERRIDE_KEY, String(Math.min(0.5, Math.max(0.03, value))))
  } catch {}
}
export const getExplorationRate = (): number => {
  const override = getExplorationRateOverride()
  if (override != null) return Math.min(0.5, Math.max(0.03, override))
  const rate = getRecentCompletionRate()
  return Math.min(0.3, Math.max(0.08, 0.08 + rate * 0.22))
}
// 用户手动风格偏好权重（口味画像里可调：0.5 少听 / 1 正常 / 2 多听）
let styleBiasCache: Record<string, number> | null = null
const loadStyleBias = (): Record<string, number> => {
  if (!styleBiasCache) styleBiasCache = loadJson<Record<string, number>>(STYLE_BIAS_KEY, {})
  return styleBiasCache
}
export const getStyleBias = (style?: string): number => {
  if (!style) return 1
  const val = loadStyleBias()[style]
  return typeof val === 'number' && Number.isFinite(val) ? Math.min(2.5, Math.max(0.3, val)) : 1
}
export const getAllStyleBias = (): Record<string, number> => ({ ...loadStyleBias() })
export const setStyleBias = (style: string, bias: number) => {
  const map = loadStyleBias()
  if (Math.abs(bias - 1) < 0.01) delete map[style]
  else map[style] = Math.min(2.5, Math.max(0.3, bias))
  styleBiasCache = map
  saveJson(STYLE_BIAS_KEY, map)
}
/** MMR 相关度权重 λ 0.55~0.85（听完越多越偏相关，快跳越多越偏多样） */
export const getAdaptiveMmrLambda = (): number => {
  const rate = getRecentCompletionRate()
  return Math.min(0.85, Math.max(0.55, 0.55 + rate * 0.3))
}
/** 红心/收藏显式信号：喜欢→歌手/歌曲小幅加权，取消喜欢→小幅降权 */
export const recordLoveSignal = (song: { name?: string; singer?: string }, loved: boolean) => {
  const key = songKeyOf(song)
  const delta = loved ? 0.3 : -0.2
  bump(feedback.singers, normalizedSingerKey(song.singer), delta)
  bump(feedback.songs, key, delta)
  const style = songStyles[key]
  if (style) bump(styleFeedback, style, delta)
  persistFeedback()
  saveJson(STYLE_KEY, styleFeedback)
  scheduleCloudPush()
}

// ---- 心动模式学习：按线索风格上下文记录歌手反馈（完整听完→加分，快跳→减分） ----
const HEARTBEAT_LEARN_KEY = 'radioHeartbeatLearn'
const HEARTBEAT_LEARN_MAX_CTX = 12
interface HeartbeatLearnBucket {
  singers: Record<string, ScoreEntry>
  at: number
}
const heartbeatLearn: Record<string, HeartbeatLearnBucket> = loadJson<Record<string, HeartbeatLearnBucket>>(
  HEARTBEAT_LEARN_KEY,
  {}
)
let activeHeartbeatCtx = ''
export const setHeartbeatLearningContext = (ctx: string) => {
  activeHeartbeatCtx = ctx
}
export const getHeartbeatSingerMultiplier = (ctx: string, singer?: string): number => {
  if (!ctx) return 1
  const entry = heartbeatLearn[ctx]?.singers[normalizedSingerKey(singer)]
  const score = decayedScore(entry, Date.now())
  const adj = score >= 0 ? score * 0.2 : score * 0.3
  return Math.max(0.55, Math.min(1.35, 1 + adj))
}
const pruneHeartbeatLearn = () => {
  const keys = Object.keys(heartbeatLearn)
  if (keys.length <= HEARTBEAT_LEARN_MAX_CTX) return
  keys
    .sort((a, b) => (heartbeatLearn[a]?.at ?? 0) - (heartbeatLearn[b]?.at ?? 0))
    .slice(0, keys.length - HEARTBEAT_LEARN_MAX_CTX)
    .forEach((key) => {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete heartbeatLearn[key]
    })
}

// ---- 心动专属「不喜欢」学习：按线索上下文记住被点名不喜欢的歌手/风格/语种，后续排歌强力降权 ----
const HEARTBEAT_AVOID_KEY = 'radioHeartbeatAvoid'
const AVOID_HALF_LIFE = 21 * 24 * 60 * 60 * 1000
interface HeartbeatAvoidBucket {
  singers: Record<string, number>
  styles: Record<string, number>
  langs: Record<string, number>
  at: number
}
const heartbeatAvoid: Record<string, HeartbeatAvoidBucket> = loadJson<Record<string, HeartbeatAvoidBucket>>(
  HEARTBEAT_AVOID_KEY,
  {}
)
const avoidDecay = (bucket: HeartbeatAvoidBucket, now: number) =>
  Math.pow(0.5, Math.max(0, now - (bucket.at || 0)) / AVOID_HALF_LIFE)
const pruneHeartbeatAvoid = () => {
  const keys = Object.keys(heartbeatAvoid)
  if (keys.length <= HEARTBEAT_LEARN_MAX_CTX) return
  keys
    .sort((a, b) => (heartbeatAvoid[a]?.at ?? 0) - (heartbeatAvoid[b]?.at ?? 0))
    .slice(0, keys.length - HEARTBEAT_LEARN_MAX_CTX)
    .forEach((key) => {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete heartbeatAvoid[key]
    })
}
export const recordHeartbeatDislike = (
  ctx: string,
  song: { singer?: string; name?: string },
  style?: string,
  lang?: string
): void => {
  if (!ctx) return
  const bucket = heartbeatAvoid[ctx] ?? (heartbeatAvoid[ctx] = { singers: {}, styles: {}, langs: {}, at: 0 })
  const now = Date.now()
  const decay = avoidDecay(bucket, now)
  for (const map of [bucket.singers, bucket.styles, bucket.langs]) {
    for (const key of Object.keys(map)) {
      map[key] = Math.min(4, (map[key] ?? 0) * decay)
    }
  }
  const singerKey = normalizedSingerKey(song.singer)
  if (singerKey && singerKey !== '::') bucket.singers[singerKey] = Math.min(4, (bucket.singers[singerKey] ?? 0) + 1)
  if (style) bucket.styles[style] = Math.min(4, (bucket.styles[style] ?? 0) + 1)
  if (lang && lang !== 'unknown') bucket.langs[lang] = Math.min(4, (bucket.langs[lang] ?? 0) + 1)
  bucket.at = now
  pruneHeartbeatAvoid()
  saveJson(HEARTBEAT_AVOID_KEY, heartbeatAvoid)
  scheduleCloudPush()
}
export const getHeartbeatAvoidMultiplier = (
  ctx: string,
  song: { singer?: string },
  style?: string,
  lang?: string
): number => {
  if (!ctx) return 1
  const bucket = heartbeatAvoid[ctx]
  if (!bucket) return 1
  const decay = avoidDecay(bucket, Date.now())
  let penalty = 0
  const singerKey = normalizedSingerKey(song.singer)
  if (singerKey) penalty += Math.min(2, (bucket.singers[singerKey] ?? 0) * decay) * 0.5
  if (style) penalty += Math.min(2, (bucket.styles[style] ?? 0) * decay) * 0.2
  if (lang) penalty += Math.min(2, (bucket.langs[lang] ?? 0) * decay) * 0.12
  if (penalty <= 0) return 1
  return Math.max(0.08, 1 - Math.min(0.92, penalty * 0.75))
}
/** 撤销一次 recordHeartbeatDislike（dislike 撤销时回滚主题上下文降权） */
export const revertHeartbeatDislike = (
  ctx: string,
  song: { singer?: string },
  style?: string,
  lang?: string
): void => {
  const bucket = heartbeatAvoid[ctx]
  if (!bucket) return
  const now = Date.now()
  const decay = avoidDecay(bucket, now)
  if (decay <= 0.001) return
  const sub = (key: string | undefined, map: Record<string, number>) => {
    if (!key || !(key in map)) return
    map[key] = Math.max(0, (map[key] ?? 0) - 1)
  }
  // 先把旧值折算到「现在」，再扣 1，最后重置 bucket 时间基准
  for (const map of [bucket.singers, bucket.styles, bucket.langs]) {
    for (const key of Object.keys(map)) {
      map[key] = Math.min(4, (map[key] ?? 0) * decay)
    }
  }
  sub(normalizedSingerKey(song.singer), bucket.singers)
  sub(style, bucket.styles)
  if (lang && lang !== 'unknown') sub(lang, bucket.langs)
  bucket.at = now
  saveJson(HEARTBEAT_AVOID_KEY, heartbeatAvoid)
  scheduleCloudPush()
}

// ---- 画像 + 反馈上云：借 loader 扩展配置当共享 KV，跨设备合并（按 updatedAt 取新） ----
const CLOUD_CONFIG_KEY = 'radioFeedbackCloud'
const CLOUD_SYNC_MIN_INTERVAL = 5 * 60 * 1000
const CLOUD_SCORE_MAX = 300
const CLOUD_STYLE_MAP_MAX = 1200
interface CloudFeedbackPayload {
  at: number
  singers?: Record<string, ScoreEntry>
  songs?: Record<string, ScoreEntry>
  styles?: Record<string, ScoreEntry>
  songStyles?: Record<string, string>
  recent?: Record<string, number>
  heartbeatLearn?: Record<string, HeartbeatLearnBucket>
  heartbeatAvoid?: Record<string, HeartbeatAvoidBucket>
  tempMutes?: Record<string, { name: string; until: number }>
  themeArtists?: Record<string, { artists: string[]; at: number }>
}
let cloudSyncPromise: Promise<void> | null = null
let lastCloudSyncAt = 0
let cloudPushTimer: ReturnType<typeof setTimeout> | null = null
const mergeScoreMap = (local: Record<string, ScoreEntry>, remote?: Record<string, ScoreEntry>) => {
  if (!remote || typeof remote !== 'object') return
  for (const [key, entry] of Object.entries(remote)) {
    if (!entry || typeof entry !== 'object' || typeof entry.score !== 'number' || typeof entry.updatedAt !== 'number') continue
    const current = local[key]
    if (!current || entry.updatedAt > current.updatedAt || (entry.updatedAt === current.updatedAt && Math.abs(entry.score) > Math.abs(current.score))) {
      local[key] = { score: entry.score, updatedAt: entry.updatedAt }
    }
  }
}
const trimScoreMap = (map: Record<string, ScoreEntry>, max: number): Record<string, ScoreEntry> => {
  const now = Date.now()
  const entries = Object.entries(map)
  if (entries.length <= max) return { ...map }
  entries.sort((a, b) => Math.abs(decayedScore(b[1], now)) - Math.abs(decayedScore(a[1], now)))
  return Object.fromEntries(entries.slice(0, max))
}
const trimStringMap = (map: Record<string, string>, max: number): Record<string, string> => {
  const entries = Object.entries(map)
  if (entries.length <= max) return { ...map }
  return Object.fromEntries(entries.slice(entries.length - max))
}
const trimRecent = (map: Record<string, number>): Record<string, number> => {
  const now = Date.now()
  return Object.fromEntries(
    Object.entries(map)
      .filter(([, ts]) => now - ts < RECENT_TTL)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300)
  )
}
export const syncFeedbackWithCloud = async (force = false): Promise<void> => {
  if (!force && Date.now() - lastCloudSyncAt < CLOUD_SYNC_MIN_INTERVAL) return
  if (cloudSyncPromise) return cloudSyncPromise
  cloudSyncPromise = (async () => {
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [CLOUD_CONFIG_KEY])) as Record<string, unknown>
      const rawCloud = cfg[CLOUD_CONFIG_KEY]
      const cloud = rawCloud && typeof rawCloud === 'object' ? (rawCloud as CloudFeedbackPayload) : null
      if (cloud) {
        mergeScoreMap(feedback.singers, cloud.singers)
        mergeScoreMap(feedback.songs, cloud.songs)
        mergeScoreMap(styleFeedback, cloud.styles)
        if (cloud.songStyles && typeof cloud.songStyles === 'object') {
          for (const [key, style] of Object.entries(cloud.songStyles)) {
            if (typeof style === 'string' && style && !songStyles[key]) songStyles[key] = style
          }
        }
        if (cloud.recent && typeof cloud.recent === 'object') {
          for (const [key, ts] of Object.entries(cloud.recent)) {
            if (typeof ts === 'number' && ts > (recentPlayed[key] ?? 0)) recentPlayed[key] = ts
          }
        }
        if (cloud.heartbeatLearn && typeof cloud.heartbeatLearn === 'object') {
          for (const [ctx, bucket] of Object.entries(cloud.heartbeatLearn)) {
            if (!bucket || typeof bucket !== 'object') continue
            const localBucket = heartbeatLearn[ctx] ?? (heartbeatLearn[ctx] = { singers: {}, at: 0 })
            mergeScoreMap(localBucket.singers, bucket.singers)
            localBucket.at = Math.max(localBucket.at, bucket.at ?? 0)
          }
          pruneHeartbeatLearn()
        }
        if (cloud.heartbeatAvoid && typeof cloud.heartbeatAvoid === 'object') {
          for (const [ctx, bucket] of Object.entries(cloud.heartbeatAvoid)) {
            if (!bucket || typeof bucket !== 'object') continue
            const local = heartbeatAvoid[ctx]
            if (!local || (bucket.at ?? 0) > local.at) {
              heartbeatAvoid[ctx] = {
                singers: bucket.singers && typeof bucket.singers === 'object' ? bucket.singers : {},
                styles: bucket.styles && typeof bucket.styles === 'object' ? bucket.styles : {},
                langs: bucket.langs && typeof bucket.langs === 'object' ? bucket.langs : {},
                at: bucket.at ?? 0,
              }
            }
          }
          pruneHeartbeatAvoid()
          saveJson(HEARTBEAT_AVOID_KEY, heartbeatAvoid)
        }
        if (cloud.tempMutes) mergeTempMutesFromCloud(cloud.tempMutes)
        if (cloud.themeArtists) mergeThemeArtistsFromCloud(cloud.themeArtists)
        persistFeedback()
        saveJson(STYLE_KEY, styleFeedback)
        saveJson(SONG_STYLE_KEY, songStyles)
        saveJson(RECENT_KEY, recentPlayed)
        saveJson(HEARTBEAT_LEARN_KEY, heartbeatLearn)
      }
      const payload: CloudFeedbackPayload = {
        at: Date.now(),
        singers: trimScoreMap(feedback.singers, CLOUD_SCORE_MAX),
        songs: trimScoreMap(feedback.songs, CLOUD_SCORE_MAX),
        styles: trimScoreMap(styleFeedback, CLOUD_SCORE_MAX),
        songStyles: trimStringMap(songStyles, CLOUD_STYLE_MAP_MAX),
        recent: trimRecent(recentPlayed),
        heartbeatLearn,
        heartbeatAvoid,
        tempMutes: getTempMuteCloudPayload(),
        themeArtists: getThemeArtistCloudPayload(),
      }
      await updateExtensionSettings('musicfree-source-loader', { [CLOUD_CONFIG_KEY]: payload })
      lastCloudSyncAt = Date.now()
    } catch (err) {
      console.warn('[radio] feedback cloud sync failed', err)
    } finally {
      cloudSyncPromise = null
    }
  })()
  return cloudSyncPromise
}
const scheduleCloudPush = () => {
  if (cloudPushTimer != null) return
  cloudPushTimer = setTimeout(() => {
    cloudPushTimer = null
    void syncFeedbackWithCloud(true)
  }, 20_000)
}
