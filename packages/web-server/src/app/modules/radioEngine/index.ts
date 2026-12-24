// 服务端电台引擎：App 没开的时候也在后台维护电台「云端候选池 + 预检结果」，
// 让下次打开电台直接命中已可播的歌（秒开），不再依赖浏览器预热。
// 低强度循环：每 ~4 分钟一次，串行少量请求，单首失败不影响整体，所有步骤可安全跳过。
import { getExtensionConfigValues, getResourceList, updateExtensionSettings } from '@/app/modules/extension'
import { getMusicUrl } from '@/app/modules/music'
import { getSockets } from '@/modules/ipc/websocket'
import { musicSearch } from '@any-listen/app/modules/resources'
import { RADIO_OTHER_EXPLORE_ARTISTS, RADIO_STYLE_POOLS, type RadioStylePool } from '@any-listen/common/radioPools'
import { isRadioCoverJunk, radioSingerMatchesArtist } from '@any-listen/common/radioQuality'
import { buildRealPublicPath, VIRTUAL_PROTOCOL } from '@any-listen/common/tools'

const EXTENSION_ID = 'musicfree-source-loader'
const CLOUD_POOL_KEY = 'radioCandidateCloud'
const PREFLIGHT_CLOUD_KEY = 'radioPreflightCloud2'
const FEEDBACK_CLOUD_KEY = 'radioFeedbackCloud'

const POOL_MAX = 40
const POOL_MAX_PER_SINGER = 3
const POOL_MIN_KEEP = 10
const POOL_REFRESH_INTERVAL = 10 * 60 * 1000
const ENGINE_TICK = 60 * 1000
const CYCLE_INTERVAL = 4 * 60 * 1000
const STARTUP_DELAY = 20 * 1000
const PREFLIGHT_TTL = 30 * 60 * 1000
const PREFLIGHT_FAIL_RETRY = 12 * 60 * 1000
const PREFLIGHT_CLOUD_MAX = 400
const PREFLIGHT_BUDGET = 6
const ARTISTS_PER_REFRESH = 4
const SEARCH_LIMIT = 40
const REQUEST_TIMEOUT = 18_000
const PREFLIGHT_RESOLVE_TIMEOUT = 10_000
const MIN_INTERVAL_SECONDS = 120
const MIN_AUDIO_BYTES = 800_000
const STREAM_PROBE_CHUNK = 16384
const STREAM_PROBE_MIN_BYTES = 4096
const PROBE_TIMEOUT = 7_000
const FEEDBACK_HALF_LIFE = 14 * 24 * 60 * 60 * 1000

type PoolSong = AnyListen.Music.MusicInfoOnline
interface PoolPayload {
  at: number
  songs: PoolSong[]
}
type PreflightMap = Record<string, { ok: boolean; at: number }>
interface ScoreEntry {
  score: number
  updatedAt: number
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(label))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    )
  })
const shuffle = <T>(list: T[]): T[] => {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j]!, arr[i]!]
  }
  return arr
}

const splitSingers = (singer: string) =>
  singer
    .split(/[、,，&/／;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
const normalizeTag = (val?: string) => (val ?? '').trim().toLowerCase()
const normalizeSingerKey = (singer: string) => splitSingers(singer).map((s) => normalizeTag(s).replace(/\s+/g, '')).sort().join('|')
const normalizeTitle = (name: string) => normalizeTag(name).replace(/[（(【\[].*?[）)】\]]/g, '').replace(/\s+/g, '')
const songKeyOf = (song: { name?: string; singer?: string }) => `${normalizeTitle(song.name ?? '')}::${normalizeSingerKey(song.singer ?? '')}`
const parseIntervalSeconds = (interval?: string | null): number | null => {
  if (!interval) return null
  const parts = interval.split(':').map((n) => parseInt(n, 10))
  if (parts.some((n) => Number.isNaN(n))) return null
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
  const sec = parseInt(interval, 10)
  return Number.isNaN(sec) ? null : sec
}

// 与前端一致的垃圾过滤（伴奏/片段/离谱元数据等）
const JUNK_SONG_RXP =
  /伴奏|纯音乐|纯音|纯享|消音|伴唱|卡拉\s*ok|karaoke|off\s*vocal|instrument|演奏版|钢琴版|吉他版|八音盒|铃声|试听|片段|串烧|车载|\bdj\b|dj版|remix|轻音乐|钢琴曲|钢琴|小提琴|大提琴|古筝|二胡|笛子|葫芦丝|萨克斯|吉他曲|吉他独奏|独奏|器乐|民乐|交响|管弦|协奏|奏鸣|练习曲|变奏曲|组曲|圆舞曲|摇篮曲|助眠|白噪音|冥想|瑜伽|胎教|bgm|ost|soundtrack|sonata|concerto|etude|symphony|nocturne|waltz|bolero|hifi无损|简谱|钢琴谱|吉他谱|红白歌会|精华版|无损|歌单|音乐库|\s\+\s.*\s\+\s/i
const WEIRD_META_RXP = /(?:https?:\/\/|www\.|\.com\b|\.cn\b|\.net\b|\.mp3\b|\.flac\b|_cl\b|_mv\b)/i
const isPoolSong = (value: unknown): value is PoolSong => {
  if (!value || typeof value !== 'object') return false
  const song = value as Partial<PoolSong>
  return typeof song.id === 'string' && typeof song.name === 'string' && song.isLocal === false && !!song.meta && typeof song.meta === 'object'
}
const isUsableSong = (item: PoolSong): boolean => {
  const name = (item.name ?? '').trim()
  const singer = (item.singer ?? '').trim()
  if (!item.id || !name || !singer) return false
  if (name.length > 40 || singer.length > 28) return false
  if (/未知|unknown|佚名/i.test(singer)) return false
  if (JUNK_SONG_RXP.test(name) || JUNK_SONG_RXP.test(singer)) return false
  // 翻唱/现场/伴奏等非原版劣质版本
  if (isRadioCoverJunk(name, singer)) return false
  if (WEIRD_META_RXP.test(name) || WEIRD_META_RXP.test(singer)) return false
  const interval = parseIntervalSeconds(item.interval)
  if (interval != null && interval < MIN_INTERVAL_SECONDS) return false
  const singerParts = splitSingers(singer)
  if (singerParts.length > 2) return false
  const rawName = name.toLowerCase().replace(/\s+/g, '')
  const titleNorm = normalizeTitle(name)
  for (const part of singerParts) {
    const key = normalizeTag(part).replace(/\s+/g, '')
    if (key.length >= 2 && (rawName.includes(key) || (titleNorm && titleNorm.includes(key)))) return false
  }
  const usefulChars = (name.match(/[一-鿿A-Za-z0-9]/g) ?? []).length
  if (usefulChars < Math.min(2, name.length)) return false
  return true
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

interface CloudState {
  pool: PoolPayload | null
  preflight: PreflightMap
  styles: Record<string, ScoreEntry>
  /** 用户反馈里得分较高的歌手（口味清单） */
  likedSingers: Array<{ name: string; score: number }>
  enabledPluginIds: Set<string> | null
}
const collectPluginIds = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item) : []
const readCloudState = async (): Promise<CloudState> => {
  try {
    const cfg = (await getExtensionConfigValues(EXTENSION_ID, [
      CLOUD_POOL_KEY,
      PREFLIGHT_CLOUD_KEY,
      FEEDBACK_CLOUD_KEY,
      'enabledSubscriptionSources',
      'enabledPlugins',
    ])) as Record<string, unknown>
    const rawPool = cfg[CLOUD_POOL_KEY] as Partial<PoolPayload> | undefined
    const pool =
      rawPool && typeof rawPool.at === 'number' && Array.isArray(rawPool.songs)
        ? { at: rawPool.at, songs: rawPool.songs.filter(isPoolSong) }
        : null
    const preflight: PreflightMap = {}
    const rawPf = cfg[PREFLIGHT_CLOUD_KEY]
    if (rawPf && typeof rawPf === 'object') {
      for (const [id, entry] of Object.entries(rawPf as Record<string, unknown>)) {
        const e = entry as { ok?: unknown; at?: unknown } | null
        if (e && typeof e.ok === 'boolean' && typeof e.at === 'number') preflight[id] = { ok: e.ok, at: e.at }
      }
    }
    const styles: Record<string, ScoreEntry> = {}
    const likedSingers: Array<{ name: string; score: number }> = []
    const rawFeedback = cfg[FEEDBACK_CLOUD_KEY] as
      | { styles?: Record<string, unknown>; singers?: Record<string, unknown> }
      | undefined
    if (rawFeedback?.styles && typeof rawFeedback.styles === 'object') {
      for (const [key, entry] of Object.entries(rawFeedback.styles)) {
        const e = entry as Partial<ScoreEntry> | null
        if (e && typeof e.score === 'number' && typeof e.updatedAt === 'number') styles[key] = { score: e.score, updatedAt: e.updatedAt }
      }
    }
    if (rawFeedback?.singers && typeof rawFeedback.singers === 'object') {
      const now = Date.now()
      for (const [name, entry] of Object.entries(rawFeedback.singers)) {
        const e = entry as Partial<ScoreEntry> | null
        if (!e || typeof e.score !== 'number' || typeof e.updatedAt !== 'number') continue
        const score = decayedScore({ score: e.score, updatedAt: e.updatedAt }, now)
        if (score > 0.15 && name.trim()) likedSingers.push({ name: name.trim(), score })
      }
      likedSingers.sort((a, b) => b.score - a.score)
    }
    const pluginIds = [...collectPluginIds(cfg.enabledSubscriptionSources), ...collectPluginIds(cfg.enabledPlugins)]
    const enabledPluginIds = pluginIds.length ? new Set(pluginIds) : null
    return { pool, preflight, styles, likedSingers, enabledPluginIds }
  } catch (err) {
    console.warn('[radio-engine] read config failed', err instanceof Error ? err.message : String(err))
    return { pool: null, preflight: {}, styles: {}, likedSingers: [], enabledPluginIds: null }
  }
}
const isSongPluginEnabled = (song: PoolSong, enabledPluginIds: Set<string> | null): boolean => {
  if (!enabledPluginIds) return true
  const pluginId = (song.meta as { pluginId?: unknown }).pluginId
  if (typeof pluginId !== 'string' || !pluginId) return true
  return enabledPluginIds.has(pluginId)
}

interface SearchSource {
  extensionId: string
  id: string
}
const findMusicSource = async (): Promise<SearchSource | null> => {
  try {
    const list = await getResourceList()
    const searchSources = (list.resources.musicSearch ?? []).filter((s) => !!s?.extensionId && !!s?.id && s.id !== 'wy')
    if (!searchSources.length) return null
    const urlIds = new Set((list.resources.musicUrl ?? []).map((s) => s.id))
    const resolvable = searchSources.filter((s) => urlIds.has(s.id))
    const candidates = resolvable.length ? resolvable : searchSources
    const preferred = candidates.find((s) => s.extensionId === EXTENSION_ID) ?? candidates[0]!
    return { extensionId: preferred.extensionId, id: preferred.id }
  } catch {
    return null
  }
}
const searchArtistSongs = async (source: SearchSource, artist: string): Promise<PoolSong[]> => {
  try {
    const res = await withTimeout(
      musicSearch({ extensionId: source.extensionId, source: source.id, name: artist, page: 1, limit: SEARCH_LIMIT }),
      REQUEST_TIMEOUT,
      `search timeout: ${artist}`
    )
    const list = res.list ?? []
    // 只留真正是这位歌手的歌：拦掉「歌名擦边」的路人翻唱与同名垃圾
    return list
      .filter((item) => item && item.isLocal !== true && isUsableSong(item) && radioSingerMatchesArtist(item.singer, artist))
      .map(compactSong)
  } catch (err) {
    console.warn('[radio-engine] search failed', artist, err instanceof Error ? err.message : String(err))
    return []
  }
}

// 歌手池（与前端同一份）；按反馈云端的曲风得分做轻度加权（懂我），无数据时按基础权重
const ENGINE_POOLS: RadioStylePool[] = [...RADIO_STYLE_POOLS, { key: 'other', weight: 1.2, artists: RADIO_OTHER_EXPLORE_ARTISTS }]
const ARTIST_DISPLAY_BY_NORM = new Map<string, string>()
for (const pool of ENGINE_POOLS) {
  for (const artist of pool.artists) {
    ARTIST_DISPLAY_BY_NORM.set(artist.toLowerCase().replace(/\s+/g, ''), artist)
  }
}
// 反馈云端的歌手键是归一化后的（小写、多歌手用 | 连接），转回可搜索的歌手名：
// 多歌手组合跳过；能在歌手池里匹配到就用原始写法，否则原样可用（中文/英文小写都能搜）
const toSearchableArtist = (key: string): string | null => {
  if (!key || key.includes('|')) return null
  return ARTIST_DISPLAY_BY_NORM.get(key.replace(/\s+/g, '')) ?? key
}
let recentArtists: string[] = []
const decayedScore = (entry: ScoreEntry | undefined, now: number) => {
  if (!entry) return 0
  const factor = Math.pow(0.5, Math.max(0, now - entry.updatedAt) / FEEDBACK_HALF_LIFE)
  return entry.score * factor
}
const pickArtists = (
  count: number,
  styles: Record<string, ScoreEntry>,
  likedSingers: Array<{ name: string; score: number }>
): string[] => {
  const now = Date.now()
  const weighted = ENGINE_POOLS.map((pool) => {
    const score = decayedScore(styles[pool.key], now)
    const adj = score >= 0 ? score * 0.16 : score * 0.3
    const multiplier = Math.max(0.4, Math.min(1.4, 1 + adj))
    return { pool, weight: Math.max(0.05, pool.weight * multiplier) }
  })
  const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0)
  const recent = new Set(recentArtists)
  const picked: string[] = []
  const tasteSingers = likedSingers
    .map((s) => ({ name: toSearchableArtist(s.name), score: s.score }))
    .filter((s): s is { name: string; score: number } => !!s.name)
  let guard = 0
  while (picked.length < count && guard++ < 100) {
    // 偏口味：近一半概率优先从用户反馈里喜欢的歌手中抽（被收藏/听完的歌手）
    const tastePool = tasteSingers.filter((s) => s.score > 0 && !recent.has(s.name) && !picked.includes(s.name))
    if (tastePool.length && Math.random() < 0.45) {
      const total = tastePool.reduce((sum, s) => sum + s.score, 0)
      let r = Math.random() * total
      const hit = tastePool.find((s) => (r -= s.score) < 0) ?? tastePool[0]
      if (hit) {
        picked.push(hit.name)
        continue
      }
    }
    let r = Math.random() * totalWeight
    const target = weighted.find((item) => (r -= item.weight) < 0) ?? weighted[0]!
    const artist = target.pool.artists[Math.floor(Math.random() * target.pool.artists.length)]
    if (!artist || recent.has(artist) || picked.includes(artist)) continue
    picked.push(artist)
  }
  return picked
}

const mergePool = (oldSongs: PoolSong[], freshSongs: PoolSong[], preflight: PreflightMap): PoolSong[] => {
  const now = Date.now()
  const isOkFresh = (song: PoolSong) => {
    const entry = preflight[song.id]
    return !!entry && entry.ok && now - entry.at < PREFLIGHT_TTL
  }
  const isBadFresh = (song: PoolSong) => {
    const entry = preflight[song.id]
    return !!entry && !entry.ok && now - entry.at < PREFLIGHT_FAIL_RETRY
  }
  const oldOk = shuffle(oldSongs.filter(isOkFresh))
  const oldOther = shuffle(oldSongs.filter((song) => !isOkFresh(song) && !isBadFresh(song)))
  const keepOkCount = Math.floor(POOL_MAX * 0.35)
  const ordered = [...oldOk.slice(0, keepOkCount), ...shuffle(freshSongs), ...oldOther, ...oldOk.slice(keepOkCount)]
  const seenIds = new Set<string>()
  const seenKeys = new Set<string>()
  const singerCount = new Map<string, number>()
  const result: PoolSong[] = []
  for (const song of ordered) {
    if (result.length >= POOL_MAX) break
    if (seenIds.has(song.id) || !isUsableSong(song)) continue
    const key = songKeyOf(song)
    if (!key || key === '::' || seenKeys.has(key)) continue
    const singerKey = normalizeSingerKey(song.singer ?? '')
    if ((singerCount.get(singerKey) ?? 0) >= POOL_MAX_PER_SINGER) continue
    seenIds.add(song.id)
    seenKeys.add(key)
    singerCount.set(singerKey, (singerCount.get(singerKey) ?? 0) + 1)
    result.push(compactSong(song))
  }
  return interleaveBySinger(result)
}
// 同歌手的歌交错排开（每个歌手轮流出一首），避免池子前几首全是同一人
const interleaveBySinger = (songs: PoolSong[]): PoolSong[] => {
  const groups = new Map<string, PoolSong[]>()
  for (const song of songs) {
    const key = normalizeSingerKey(song.singer ?? '') || song.id
    const list = groups.get(key)
    if (list) list.push(song)
    else groups.set(key, [song])
  }
  const queues = Array.from(groups.values())
  const result: PoolSong[] = []
  let added = true
  while (added) {
    added = false
    for (const queue of queues) {
      const song = queue.shift()
      if (!song) continue
      result.push(song)
      added = true
    }
  }
  return result
}

const buildLocalUrl = (url: string): string => {
  if (!url.startsWith(VIRTUAL_PROTOCOL)) return url
  const config = global.anylisten.config
  let host = config.bindIp || '127.0.0.1'
  if (host === '0.0.0.0' || host === '::') host = '127.0.0.1'
  return buildRealPublicPath(url, `http://${host}:${config.port}`)
}
interface StreamProbeResult {
  ok: boolean
  total: number | null
}
const probeStreamRange = async (finalUrl: string, range: string, timeoutMs: number): Promise<StreamProbeResult> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(finalUrl, { headers: { Range: range }, signal: controller.signal })
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    let total: number | null = null
    const rangeTotal = res.headers.get('content-range')?.match(/\/(\d+)\s*$/)
    if (rangeTotal) {
      const parsed = parseInt(rangeTotal[1]!, 10)
      if (!Number.isNaN(parsed)) total = parsed
    } else if (res.status === 200) {
      const len = parseInt(res.headers.get('content-length') ?? '', 10)
      if (!Number.isNaN(len)) total = len
    }
    const statusOk = (res.status === 200 || res.status === 206) && !contentType.includes('json') && !contentType.startsWith('text/')
    if (!statusOk) {
      void res.body?.cancel?.().catch(() => {})
      return { ok: false, total }
    }
    const rangeMatch = range.match(/bytes=(\d+)-(\d+)/)
    const requested = rangeMatch ? parseInt(rangeMatch[2]!, 10) - parseInt(rangeMatch[1]!, 10) + 1 : STREAM_PROBE_CHUNK
    const minBytes = Math.min(STREAM_PROBE_MIN_BYTES, requested > 0 ? requested : STREAM_PROBE_MIN_BYTES)
    let received = 0
    const reader = res.body?.getReader()
    if (reader) {
      try {
        while (received < STREAM_PROBE_CHUNK) {
          const { done, value } = await reader.read()
          if (done) break
          received += value?.byteLength ?? 0
        }
      } catch {}
      void reader.cancel().catch(() => {})
    } else {
      try {
        received = (await res.arrayBuffer()).byteLength
      } catch {}
    }
    return { ok: received >= minBytes, total }
  } catch {
    return { ok: false, total: null }
  } finally {
    clearTimeout(timer)
  }
}
const verifyStreamable = async (url: string): Promise<boolean> => {
  try {
    const finalUrl = buildLocalUrl(url)
    const first = await probeStreamRange(finalUrl, `bytes=0-${STREAM_PROBE_CHUNK - 1}`, PROBE_TIMEOUT)
    if (!first.ok) return false
    // 总大小已知且足够长时再抽测中段：剔除只能开头、后半段死链的音源
    if (first.total != null && first.total > 300_000) {
      const midStart = Math.floor(first.total * 0.5)
      const mid = await probeStreamRange(finalUrl, `bytes=${midStart}-${midStart + 1023}`, 4500)
      if (!mid.ok) return false
    }
    if (first.total != null && first.total < MIN_AUDIO_BYTES) return false
    return true
  } catch {
    return false
  }
}

const preflightSong = async (song: PoolSong): Promise<boolean> => {
  let url = ''
  try {
    const info = await withTimeout(getMusicUrl({ musicInfo: song }), PREFLIGHT_RESOLVE_TIMEOUT, 'resolve music url timeout')
    url = info?.url ?? ''
  } catch (err) {
    console.warn('[radio-engine] resolve failed', song.name, err instanceof Error ? err.message : String(err))
    return false
  }
  if (!url) return false
  return verifyStreamable(url)
}

const hasActiveClient = () => getSockets().some((socket) => socket.isInited)

let running = false
let started = false
let lastCycleAt = 0

const runCycle = async () => {
  if (running) return
  // 有客户端在线时不抢音源插件：由前端自己预热/预检，避免两边并发把源插件压超时
  if (hasActiveClient()) {
    console.log('[radio-engine] skip: client connected')
    return
  }
  running = true
  try {
    const source = await findMusicSource()
    const { pool, preflight, styles, likedSingers, enabledPluginIds } = await readCloudState()
    const now = Date.now()
    let songs = (pool?.songs ?? []).filter((song) => isSongPluginEnabled(song, enabledPluginIds))
    const poolAge = pool ? now - pool.at : Infinity
    let poolChanged = songs.length !== (pool?.songs.length ?? 0)
    let refreshedArtists: string[] = []
    let foundCount = 0
    if (source && (poolAge > POOL_REFRESH_INTERVAL || songs.length < POOL_MIN_KEEP)) {
      // 池子偏小（刚启动/刚清过旧残留）时多搜几个歌手，加快铺满
      const artists = pickArtists(songs.length < POOL_MIN_KEEP + 2 ? 5 : ARTISTS_PER_REFRESH, styles, likedSingers)
      const freshSongs: PoolSong[] = []
      for (const artist of artists) {
        const found = await searchArtistSongs(source, artist)
        freshSongs.push(...found.filter((song) => isSongPluginEnabled(song, enabledPluginIds)))
        await sleep(900)
      }
      refreshedArtists = artists
      recentArtists = [...recentArtists, ...artists].slice(-60)
      foundCount = freshSongs.length
      if (freshSongs.length) {
        // 整池重建：每次刷新用本轮新搜到的歌整体替换旧池，旧池来路不明的残留（旧版未过滤的翻唱/垃圾）自然淘汰
        const merged = mergePool([], freshSongs, preflight)
        if (merged.length) {
          songs = merged
          poolChanged = true
        }
      }
      console.log('[radio-engine] pool refresh', {
        artists: refreshedArtists,
        found: foundCount,
        total: songs.length,
        poolAgeMin: poolAge === Infinity ? 'inf' : Math.round(poolAge / 60000),
      })
    }

    // 预检：优先刷新最旧的 ok 记录；失败记录低频重试（每轮最多 1 首）
    const preflightUpdates: PreflightMap = {}
    const eligibleOk: Array<{ song: PoolSong; age: number }> = []
    const eligibleFailed: Array<{ song: PoolSong; age: number }> = []
    for (const song of songs) {
      if (preflightUpdates[song.id]) continue
      const entry = preflight[song.id]
      if (!entry) {
        eligibleOk.push({ song, age: Infinity })
        continue
      }
      const age = now - entry.at
      if (entry.ok) {
        if (age >= PREFLIGHT_TTL) eligibleOk.push({ song, age })
      } else if (age >= PREFLIGHT_FAIL_RETRY) {
        eligibleFailed.push({ song, age })
      }
    }
    eligibleOk.sort((a, b) => b.age - a.age)
    eligibleFailed.sort((a, b) => b.age - a.age)
    const targets: PoolSong[] = []
    if (eligibleFailed.length && eligibleOk.length < PREFLIGHT_BUDGET) targets.push(eligibleFailed[0]!.song)
    for (const item of eligibleOk) {
      if (targets.length >= PREFLIGHT_BUDGET) break
      targets.push(item.song)
    }
    if (!targets.length && eligibleFailed.length) {
      for (const item of eligibleFailed) {
        if (targets.length >= PREFLIGHT_BUDGET) break
        targets.push(item.song)
      }
    }
    let okCount = 0
    for (const song of targets) {
      // 客户端中途上线：立刻停手，剩下的交给前端
      if (hasActiveClient()) break
      const ok = await preflightSong(song)
      const at = Date.now()
      preflightUpdates[song.id] = { ok, at }
      if (ok) okCount++
      await sleep(600)
    }

    // 写回前重新读取配置，和客户端并发写入做合并，避免互相覆盖
    const latest = await readCloudState()
    const mergedPreflight: PreflightMap = { ...latest.preflight }
    for (const [id, entry] of Object.entries(preflightUpdates)) {
      const current = mergedPreflight[id]
      if (!current || entry.at >= current.at) mergedPreflight[id] = entry
    }
    const cutoff = Date.now() - PREFLIGHT_TTL
    const pruned = Object.entries(mergedPreflight)
      .filter(([, entry]) => entry.at >= cutoff)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, PREFLIGHT_CLOUD_MAX)
    const updates: Record<string, unknown> = { [PREFLIGHT_CLOUD_KEY]: Object.fromEntries(pruned) }
    if (poolChanged && songs.length) {
      let finalSongs = songs
      if (latest.pool && latest.pool.at > (pool?.at ?? 0)) {
        // 本轮运行期间客户端又刷新过云端池：以客户端的新池为基础并入我们的结果
        finalSongs = mergePool(latest.pool.songs, songs, { ...mergedPreflight })
      }
      updates[CLOUD_POOL_KEY] = { at: Date.now(), songs: finalSongs } satisfies PoolPayload
    }
    await updateExtensionSettings(EXTENSION_ID, updates)
    console.log('[radio-engine] cycle done', {
      preflighted: Object.keys(preflightUpdates).length,
      ok: okCount,
      pool: songs.length,
      poolChanged,
    })
  } catch (err) {
    console.warn('[radio-engine] cycle failed', err instanceof Error ? err.message : String(err))
  } finally {
    running = false
  }
}

let timer: ReturnType<typeof setTimeout> | null = null
const scheduleNext = (delay: number) => {
  timer = setTimeout(() => {
    void tick()
  }, delay)
  timer.unref?.()
}
const tick = async () => {
  try {
    if (Date.now() - lastCycleAt >= CYCLE_INTERVAL) {
      lastCycleAt = Date.now()
      await runCycle()
    }
  } finally {
    scheduleNext(ENGINE_TICK)
  }
}
export const startRadioEngine = () => {
  if (started) return
  started = true
  console.log('[radio-engine] started')
  scheduleNext(STARTUP_DELAY)
}
