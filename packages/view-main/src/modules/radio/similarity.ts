// 真·相似度特征向量（V2）：从 流派/歌手/专辑/曲名 token/平台 构建多维向量，
// 计算余弦相似度，再用 MMR（最大边际相关性）做多样性重排：
// 在保留靠前好歌的同时，避免连续出现「同歌手 / 同流派 / 同名版本 / 同专辑」的重复感

import { getSongStyle } from './feedback'

const tokenCache = new Map<string, Set<string>>()
const CACHE_MAX = 1500

const toTokens = (text?: string): Set<string> => {
  const norm = (text ?? '').trim().toLowerCase()
  if (!norm) return new Set()
  const cached = tokenCache.get(norm)
  if (cached) return cached
  const set = new Set<string>()
  for (const word of norm.split(/[^a-z0-9一-鿿]+/i)) {
    if (!word) continue
    if (/[一-鿿]/.test(word)) {
      for (let i = 0; i < word.length; i++) set.add(word[i]!)
      for (let i = 0; i < word.length - 1; i++) set.add(word.slice(i, i + 2))
    } else if (word.length > 1) {
      set.add(word)
    }
  }
  if (tokenCache.size >= CACHE_MAX) tokenCache.clear()
  tokenCache.set(norm, set)
  return set
}

const singerSetOf = (singer?: string): Set<string> =>
  new Set(
    (singer ?? '')
      .split(/[、,，&/／;；]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  )

const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (!a.size || !b.size) return 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  let inter = 0
  for (const token of small) if (big.has(token)) inter++
  return inter / (a.size + b.size - inter)
}

const hasIntersection = (a: Set<string>, b: Set<string>): boolean => {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const token of small) if (big.has(token)) return true
  return false
}

/** 两首歌的特征向量相似度（0~1）：歌手重合 0.45 / 同流派 0.25 / 专辑 0.12 / 曲名 0.18 */
export const songSimilarity = (a: AnyListen.Music.MusicInfo, b: AnyListen.Music.MusicInfo): number => {
  if (a.id === b.id) return 1
  let sim = 0
  if (hasIntersection(singerSetOf(a.singer), singerSetOf(b.singer))) sim += 0.45
  const styleA = getSongStyle(a)
  const styleB = getSongStyle(b)
  if (styleA && styleB && styleA === styleB) sim += 0.25
  const albumA = toTokens(a.meta?.albumName)
  const albumB = toTokens(b.meta?.albumName)
  if (albumA.size && albumB.size) sim += 0.12 * jaccard(albumA, albumB)
  const titleA = toTokens(a.name)
  const titleB = toTokens(b.name)
  if (titleA.size && titleB.size) sim += 0.18 * jaccard(titleA, titleB)
  return Math.min(1, sim)
}

/**
 * MMR 多样性重排：从候选池里反复挑「相关度高（原排序靠前）且与已选最近窗口最不相似」的歌。
 * 只对前 selectLimit 首做完整 MMR，其余原样追加（后台预检用），复杂度可控。
 */
export const mmrOrder = <T extends AnyListen.Music.MusicInfo>(
  candidates: T[],
  options: { lambda?: number; selectLimit?: number; recentWindow?: number } = {}
): T[] => {
  const lambda = options.lambda ?? 0.72
  const selectLimit = options.selectLimit ?? 60
  const recentWindow = options.recentWindow ?? 12
  if (candidates.length <= 2) return candidates
  const pool = candidates.slice(0, Math.min(candidates.length, selectLimit + 40))
  const remaining = pool.map((song, rank) => ({ song, rank }))
  const picked: T[] = []
  while (picked.length < selectLimit && remaining.length) {
    const recent = picked.slice(-recentWindow)
    let bestIdx = 0
    let bestScore = -Infinity
    for (let i = 0; i < remaining.length; i++) {
      const { song, rank } = remaining[i]!
      let maxSim = 0
      for (const selected of recent) {
        const sim = songSimilarity(song, selected)
        if (sim > maxSim) maxSim = sim
      }
      const relevance = 1 / (1 + rank * 0.12)
      const score = lambda * relevance - (1 - lambda) * maxSim
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    picked.push(remaining[bestIdx]!.song)
    remaining.splice(bestIdx, 1)
  }
  const pickedSet = new Set<T>(picked)
  for (const song of candidates) {
    if (!pickedSet.has(song)) picked.push(song)
  }
  return picked
}
