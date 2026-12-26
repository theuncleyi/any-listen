// 电台多臂老虎机：风格流 / 歌手 的 Thompson 采样
// 完播 = 赢、快跳 = 输，实时更新 Beta 后验；风格按时段分桶（深夜/早晨/下午/晚上）
import { t2s } from './t2s'

const BANDIT_KEY = 'radioBanditV1'
const MAX_COUNT = 30

interface BanditArm {
  a: number
  b: number
  t?: number
}
interface BanditStore {
  styles: Record<string, Record<string, BanditArm>>
  artists: Record<string, BanditArm>
}
let cache: BanditStore | null = null
const load = (): BanditStore => {
  if (cache) return cache
  try {
    const raw = JSON.parse(localStorage.getItem(BANDIT_KEY) ?? '{}') as Partial<BanditStore> | null
    cache = {
      styles: raw?.styles && typeof raw.styles === 'object' ? raw.styles : {},
      artists: raw?.artists && typeof raw.artists === 'object' ? raw.artists : {},
    }
  } catch {
    cache = { styles: {}, artists: {} }
  }
  return cache
}
const save = () => {
  try {
    localStorage.setItem(BANDIT_KEY, JSON.stringify(cache ?? { styles: {}, artists: {} }))
  } catch {}
}

/** 时段分桶：深夜 22-6 / 早晨 6-11 / 下午 11-18 / 晚上 18-22 */
export const getBanditTimeBucket = (hour = new Date().getHours()): string => {
  if (hour >= 22 || hour < 6) return 'night'
  if (hour < 11) return 'morning'
  if (hour < 18) return 'afternoon'
  return 'evening'
}

// Beta(a, b) 采样：Marsaglia-Tsang 生成 Gamma(a)、Gamma(b)，再归一化
const sampleGamma = (shape: number): number => {
  if (shape < 1) return sampleGamma(shape + 1) * Math.pow(Math.random(), 1 / shape)
  const d = shape - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  for (;;) {
    let x: number
    let v: number
    do {
      const u1 = Math.random()
      const u2 = Math.random()
      x = Math.sqrt(-2 * Math.log(u1 || 1e-12)) * Math.cos(2 * Math.PI * u2)
      v = 1 + c * x
    } while (v <= 0)
    v = v * v * v
    const u = Math.random()
    if (u < 1 - 0.0331 * x * x * x * x) return d * v
    if (Math.log(u || 1e-12) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
  }
}
const sampleBeta = (a: number, b: number): number => {
  const x = sampleGamma(Math.max(1, a))
  const y = sampleGamma(Math.max(1, b))
  return x / (x + y)
}

const bumpArm = (arm: BanditArm | undefined, win: boolean): BanditArm => {
  const next = arm ?? { a: 1, b: 1 }
  if (win) next.a = Math.min(MAX_COUNT, next.a + 1)
  else next.b = Math.min(MAX_COUNT, next.b + 1)
  next.t = Date.now()
  return next
}

const normalizeArtist = (name?: string) => t2s((name ?? '').trim()).toLocaleLowerCase()

export const recordStyleBandit = (style: string | undefined, win: boolean) => {
  if (!style) return
  const store = load()
  const bucket = getBanditTimeBucket()
  const bucketMap = (store.styles[bucket] ??= {})
  bucketMap[style] = bumpArm(bucketMap[style], win)
  save()
}
const ARTISTS_MAX = 400
export const recordArtistBandit = (singer: string | undefined, win: boolean) => {
  const store = load()
  const parts = (singer ?? '')
    .split(/[、,，&/／;；]+/)
    .map((s) => normalizeArtist(s))
    .filter(Boolean)
  if (!parts.length) return
  for (const part of parts) store.artists[part] = bumpArm(store.artists[part], win)
  // 歌手表上限：超出时淘汰最久未更新的一半（localStorage 体积可控）
  const keys = Object.keys(store.artists)
  if (keys.length > ARTISTS_MAX) {
    keys
      .sort((a, b) => (store.artists[a]?.t ?? 0) - (store.artists[b]?.t ?? 0))
      .slice(0, keys.length - Math.floor(ARTISTS_MAX / 2))
      .forEach((key) => {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete store.artists[key]
      })
  }
  save()
}
/** 电台歌曲播完/快跳时更新老虎机（非 finished/skip 不记） */
export const recordRadioBanditOutcome = (song: { name?: string; singer?: string }, style: string | undefined, outcome: string) => {
  if (outcome !== 'finished' && outcome !== 'skip') return
  const win = outcome === 'finished'
  if (style) recordStyleBandit(style, win)
  recordArtistBandit(song.singer, win)
}
/** 风格 Thompson 系数（无数据时为 1；有数据时约 0.3~1.7） */
export const getStyleThompsonFactor = (style: string): number => {
  const arm = load().styles[getBanditTimeBucket()]?.[style]
  if (!arm) return 1
  return 0.3 + 1.4 * sampleBeta(arm.a, arm.b)
}
/** 歌手 Thompson 系数（无数据时为 1；有数据时约 0.35~1.6） */
export const getArtistThompsonFactor = (artist: string): number => {
  const arm = load().artists[normalizeArtist(artist)]
  if (!arm) return 1
  return 0.35 + 1.25 * sampleBeta(arm.a, arm.b)
}
