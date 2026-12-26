// 电台在线歌曲搜索：搜索源过滤、带缓存的并发搜索、垃圾元数据/劣质版本过滤
import { get } from 'svelte/store'

import { resourceList } from '@/modules/extension/reactive.svelte'
import { search } from '@/modules/resource/search/music/actions'
import { settingState } from '@/modules/setting/store/state'

import { normalizeTag, normalizeTitle, pickRandom, splitSingers } from './queueRules'
import { isCoverJunk, singerMatchesArtist } from './songFilter'
import { t2s } from './t2s'

// ===== 全网在线歌曲 =====

export interface RadioSearchSource {
  extensionId: string
  id: string
}

export const getRadioSearchSources = (): RadioSearchSource[] => {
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
export const getRadioMusicSearchSources = (): RadioSearchSource[] => {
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


export interface RadioQuery {
  text: string
  /** 曲风分类关键词：搜出来同名词的（如「古风 - xxx」）是噪音，要过滤 */
  isTag?: boolean
  /** 这条查询所属的风格流（pop/cantonese/guofeng/western/rap/country/other/random/taste/heartbeat） */
  style?: string
  /** 搜索结果页码（默认 1） */
  page?: number
}


export const SEARCH_TASK_WAIT = 22000
export const SEARCH_MAX_WAIT = 8000
export const waitWithFallback = <T>(promise: Promise<T>, timeout: number, fallback: T): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(fallback), timeout)
    }),
  ]).catch(() => fallback)

// 过滤：高光片段/短音频、伴奏/纯音乐、名字或歌手乱填的在线结果
export const MIN_RADIO_INTERVAL_SECONDS = 120
export const JUNK_SONG_RXP =
  /伴奏|纯音乐|纯音|纯享|消音|伴唱|卡拉\s*ok|karaoke|off\s*vocal|instrument|演奏版|钢琴版|吉他版|八音盒|铃声|试听|片段|串烧|车载|\bdj\b|dj版|remix|轻音乐|纯享|钢琴曲|钢琴|小提琴|大提琴|古筝|二胡|笛子|葫芦丝|萨克斯|吉他曲|吉他独奏|独奏|器乐|民乐|交响|管弦|协奏|奏鸣|练习曲|变奏曲|组曲|圆舞曲|摇篮曲|助眠|白噪音|冥想|瑜伽|胎教|bgm|ost|soundtrack|sonata|concerto|etude|symphony|nocturne|waltz|bolero|hifi无损|简谱|钢琴谱|吉他谱|红白歌会|精华版|无损|歌单|音乐库|\s\+\s.*\s\+\s/i
export const parseIntervalSeconds = (interval?: string | null): number | null => {
  if (!interval) return null
  const parts = interval.split(':').map((n) => parseInt(n, 10))
  if (parts.some((n) => Number.isNaN(n))) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  const sec = parseInt(interval, 10)
  return Number.isNaN(sec) ? null : sec
}
export const WEIRD_META_RXP = /(?:https?:\/\/|www\.|\.com\b|\.cn\b|\.net\b|\.mp3\b|\.flac\b|_cl\b|_mv\b)/i
export const isUsableOnlineSong = (item: AnyListen.Music.MusicInfoOnline) => {
  const name = (item.name ?? '').trim()
  const singer = (item.singer ?? '').trim()
  if (!name || !singer) return false
  if (name.length > 40 || singer.length > 28) return false
  if (/未知|unknown|佚名/i.test(singer)) return false
  if (JUNK_SONG_RXP.test(name) || JUNK_SONG_RXP.test(singer)) return false
  // 翻唱/现场/伴奏等非原版劣质版本
  if (isCoverJunk(name, singer)) return false
  // 离谱元数据：链接/文件名后缀类垃圾
  if (WEIRD_META_RXP.test(name) || WEIRD_META_RXP.test(singer)) return false
  const interval = parseIntervalSeconds(item.interval)
  if (interval != null && interval < MIN_RADIO_INTERVAL_SECONDS) return false
  const singerParts = splitSingers(singer)
  // 歌手字段塞一堆名字（离谱合作/杜撰）直接剔除
  if (singerParts.length > 2) return false
  // 歌名里写了歌手名（如「程响-怎么能忘了」）→ 元数据离谱，剔除
  const rawName = t2s(name).toLowerCase().replace(/\s+/g, '')
  const titleNorm = normalizeTitle(name, singer)
  for (const part of singerParts) {
    const key = normalizeTag(part).replace(/\s+/g, '')
    if (key.length >= 2 && (rawName.includes(key) || (titleNorm && titleNorm.includes(key)))) return false
  }
  // 歌名里几乎没有有效字符（纯符号/乱码）
  const usefulChars = (t2s(name).match(/[一-鿿A-Za-z0-9]/g) ?? []).length
  if (usefulChars < Math.min(2, name.length)) return false
  return true
}

export interface RadioQueryResult {
  query: RadioQuery
  list: AnyListen.Music.MusicInfoOnline[]
}
export const SEARCH_CACHE_TTL = 10 * 60 * 1000
export const searchQueryCache = new Map<string, { at: number; list: AnyListen.Music.MusicInfoOnline[] }>()
export const searchOnlineSongs = async (queries: RadioQuery[]): Promise<RadioQueryResult[]> => {
  const sources = getRadioMusicSearchSources()
  if (!queries.length || !sources.length) return queries.map((query) => ({ query, list: [] }))
  const taskResults: AnyListen.Music.MusicInfoOnline[][] = queries.map(() => [])
  const result = () => queries.map((query, i) => ({ query, list: taskResults[i] ?? [] }))
  // 边搜边收：凑够一批候选或到等待上限就先开始，不等慢的源
  return new Promise((resolve) => {
    let finished = 0
    let done = false
    const totalTasks = queries.reduce((sum, _q) => sum + (sources.length > 1 ? 2 : 1), 0)
    const totalCollected = () => taskResults.reduce((sum, list) => sum + list.length, 0)
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(result())
    }
    // 到等待上限时如果已有结果就先返回；一条都没收到则继续等任务自己返回（最多 SEARCH_TASK_WAIT）
    const timer = setTimeout(() => {
      if (totalCollected()) finish()
    }, SEARCH_MAX_WAIT)
    queries.forEach((query, qi) => {
      const picked = sources.length > 1 ? pickRandom(sources, 2) : sources
      // 搜索缓存：相同搜索词 10 分钟内直接复用，省掉重复网络往返
      const page = query.page ?? 1
      const cacheKey = page > 1 ? `${query.text}#p${page}` : query.text
      const cached = query.isTag ? undefined : searchQueryCache.get(cacheKey)
      if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL) {
        taskResults[qi]?.push(...cached.list)
        finished += picked.length
        return
      }
      for (const source of picked) {
        const queryTitle = query.isTag ? normalizeTitle(query.text) : ''
        void waitWithFallback(
          (async () => {
            const { promise } = search(source.extensionId, source.id, query.text, '', page, 45)
            const res = await promise
            let list = res.list ?? []
            if (queryTitle) list = list.filter((item) => normalizeTitle(item.name ?? '', item.singer) !== queryTitle)
            list = list.filter(isUsableOnlineSong)
            // 按歌手名搜索：只留真正是这位歌手的歌，拦掉「歌名/标题擦边」的路人翻唱与同名垃圾
            if (!query.isTag) list = list.filter((item) => singerMatchesArtist(item.singer, query.text))
            return list
          })(),
          SEARCH_TASK_WAIT,
          [] as AnyListen.Music.MusicInfoOnline[]
        ).then((list) => {
          finished++
          if (done) return
          taskResults[qi]?.push(...list)
          if (list.length && !query.isTag) {
            searchQueryCache.set(cacheKey, { at: Date.now(), list: [...(taskResults[qi] ?? [])] })
          }
          // 等所有查询都返回再汇总（或到 8 秒上限兜底）：提前在第一条查询凑够 24 条就结束时，
          // 慢一点的其余查询结果会被整个丢弃，只剩一个歌手的歌，队列直接退化成 1-2 首
          if (finished >= totalTasks) finish()
        })
      }
    })
    if (finished >= totalTasks) finish()
  })
}

