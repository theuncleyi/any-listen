// 电台队列规则（纯函数）：歌手/歌名归一化、歌手→曲风推断、加权洗牌/交错、队列约束 tracker、能量曲线编排
import { RADIO_STYLE_POOLS as STYLE_STREAM_POOLS } from '@any-listen/common/radioPools'

import { getSongStyle } from './feedback'
import { t2s } from './t2s'

export const splitSingers = (singer: string) => singer.split(/[、,，&/／;；]+/).map((s) => s.trim()).filter(Boolean)

// 归一化：统一转简体（繁简体写法视为同一人/同一歌）+ 小写
export const normalizeTag = (val?: string) => t2s((val ?? '').trim()).toLocaleLowerCase()
export const normalizeSingerParts = (singer: string) =>
  splitSingers(singer).map((s) => normalizeTag(s).replace(/\s+/g, ''))
// 歌手归一化（用于队列多样性判定）：去掉括号别名（如「周杰伦 (Jay Chou)」）、feat. 后缀与符号，
// 避免同一歌手的别名写法绕过「同歌手间隔/上限」规则导致连着几首同歌手
export const canonicalSingerTag = (val?: string) => {
  let s = t2s((val ?? '').trim()).toLocaleLowerCase()
  s = s.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, ' ')
  s = s.replace(/(?:\s|\b)(?:feat\.?|ft\.?|featuring)\b.*$/i, ' ')
  return s.replace(/[\s·•\-_.'’"]/g, '')
}
export const normalizeSingerKey = (singer: string) => normalizeSingerParts(singer).sort().join('|')
export const normalizeTitle = (name: string, singer?: string) => {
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
export const isSameTitleNorm = (a: string, b: string) => {
  if (!a || !b) return false
  if (a === b) return true
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  return shorter.length >= 2 && longer.includes(shorter)
}
// 是否同一歌手：任一侧歌手名相同或互相包含（如「蒋雪儿」与「蒋雪儿Snow.J」）；歌手信息缺失时按同一歌手处理
export const isSameSinger = (a: string, b: string) => {
  const aParts = normalizeSingerParts(a)
  const bParts = normalizeSingerParts(b)
  if (!aParts.length || !bParts.length) return true
  return aParts.some((x) => bParts.some((y) => x === y || x.includes(y) || y.includes(x)))
}

export const SINGER_MIN_GAP = 6
export interface DiversityOptions {
  maxPerSinger?: number
  maxPerTitle?: number
}
export const diverseWeightedOrder = <T extends AnyListen.Music.MusicInfo>(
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


// 歌手池（EXPLORE_ARTISTS / STYLE_STREAM_POOLS / OTHER_EXPLORE_ARTISTS）来自 @any-listen/common/radioPools，前后端共用
// 风格向量 V2：艺人 → 风格池索引 + 语种识别 + 相似度打分（不依赖本地文件夹也能精准匹配）
export const ARTIST_STYLE_INDEX = new Map<string, string>()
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

// 加权随机排序（不设上限）：权重越高越可能靠前
export const weightShuffleOrder = <T extends AnyListen.Music.MusicInfo>(songs: T[], weights: number[]): T[] =>
  songs
    .map((song, idx) => ({
      song,
      key: Math.pow(Math.random(), 1 / Math.max(weights[idx] ?? 0.001, 0.001)),
    }))
    .sort((a, b) => b.key - a.key)
    .map((entry) => entry.song)

// 多路交错：每轮按随机顺序从每条流各取 1 首，保证风格/歌手交替出现
export const interleaveOrderedStreams = (streams: AnyListen.Music.MusicInfo[][]): AnyListen.Music.MusicInfo[] => {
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
export const QUEUE_CAPS = { maxPerSinger: 2, maxPerTitle: 1, minSingerGap: 5 }
export interface QueueTracker {
  titles: Set<string>
  singerCount: Map<string, number>
  singerLastIdx: Map<string, number>
  nextIdx: number
}
export const singerKeysOf = (song: AnyListen.Music.MusicInfo) =>
  splitSingers(song.singer ?? '').map(canonicalSingerTag).filter(Boolean)
export const acceptIntoTracker = (tracker: QueueTracker, song: AnyListen.Music.MusicInfo, idx: number) => {
  tracker.titles.add(normalizeTitle(song.name ?? '', song.singer))
  for (const key of singerKeysOf(song)) {
    tracker.singerCount.set(key, (tracker.singerCount.get(key) ?? 0) + 1)
    tracker.singerLastIdx.set(key, idx)
  }
}
export const createQueueTracker = (initPlaylist?: AnyListen.Player.PlayMusicInfo[]): QueueTracker => {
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
export const trackerAllows = (tracker: QueueTracker, song: AnyListen.Music.MusicInfo, idx: number): boolean => {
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
export const LOOSE_QUEUE_CAPS = { maxPerSinger: 3, maxGapSkipped: 1 }
export const trackerAllowsLoose = (tracker: QueueTracker, song: AnyListen.Music.MusicInfo, idx: number): boolean => {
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
export const ENERGY_BY_STYLE: Record<string, number> = {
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
export const ENERGY_HIGH_RXP = /dj|remix|舞曲|嗨|狂欢|派对|party|蹦迪|高燃|热血/i
export const ENERGY_LOW_RXP = /安静|抒情|伤感|泪|失眠|晚安|摇篮|慢歌|温柔|思念|失恋/i
export const estimateSongEnergy = (song: AnyListen.Music.MusicInfo): number => {
  const style = getSongStyle(song) || inferStyleFromSinger(song.singer)
  let energy = ENERGY_BY_STYLE[style] ?? 0.5
  const text = `${song.name ?? ''} ${song.singer ?? ''}`
  if (ENERGY_HIGH_RXP.test(text)) energy += 0.12
  else if (ENERGY_LOW_RXP.test(text)) energy -= 0.12
  return Math.max(0, Math.min(1, energy))
}
export const energyArcTarget = (t: number): number => {
  if (t < 0.22) return 0.82 - t * 0.7
  if (t < 0.72) return 0.48
  return 0.48 + ((t - 0.72) / 0.28) * 0.32
}
export const arrangeEnergyArc = (songs: AnyListen.Music.MusicInfo[]): AnyListen.Music.MusicInfo[] => {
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

export const shuffleList = <T>(list: T[]): T[] => {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
export const pickRandom = <T>(list: T[], count: number): T[] => shuffleList(list).slice(0, count)

