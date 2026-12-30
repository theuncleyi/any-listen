// 电台预检：取链 + 音频流探测 + 30 分钟本地缓存 + 云端共享 + 批量/快速预检（滑动窗口）
import { buildUrl } from '@any-listen/web'

import { appState } from '@/modules/app/store/state'
import { getMusicUrl } from '@/modules/player/store/playerRemoteAction'
import { search } from '@/modules/resource/search/music/actions'
import { settingState } from '@/modules/setting/store/state'
import { getExtensionConfigValues, updateExtensionSettings } from '@/shared/ipc/extension'

import { getSongPlatform, isPlatformAccepted, recordPlatformResult } from './platformHealth'
import {
  acceptIntoTracker,
  isSameSinger,
  normalizeSingerKey,
  normalizeTitle,
  trackerAllows,
  trackerAllowsLoose,
  type QueueTracker,
} from './queueRules'
import { radioState } from './state.svelte'
import { getRadioMusicSearchSources, isUsableOnlineSong, waitWithFallback } from './songSearch'

// 进电台队列前的逐首预检：能拿到可用播放链接的歌才入队，避免播到一半才发现连接失败被换掉
// 实际拉一下音频流（Range 0-1 字节探测），确认链接真的能出声而不只是「解析出了个 URL」，
// 顺带从 Content-Range / Content-Length 读总字节数，做片段时长的第二道校验
export interface StreamCheck {
  ok: boolean
  bytes: number | null
}
// 双保险时长校验：小于该体积的音频按片段处理（约 1 分钟低码率 / 更短的片段）
export const MIN_AUDIO_BYTES = 800_000
export const STREAM_PROBE_CHUNK = 16384
export const STREAM_PROBE_MIN_BYTES = 4096
export interface StreamProbeResult {
  ok: boolean
  total: number | null
}
// 真正读取一小段音频流：只拿到响应头不算通过（很多坏链会 200 后正文卡死/秒断，播到一半才卡几秒然后被跳过）
export const probeStreamRange = async (finalUrl: string, range: string, timeoutMs: number): Promise<StreamProbeResult> => {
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
    const statusOk =
      (res.status === 200 || res.status === 206) && !contentType.includes('json') && !contentType.startsWith('text/')
    if (!statusOk) {
      void res.body?.cancel?.().catch(() => {})
      return { ok: false, total }
    }
    // 期望收到的字节数：小范围抽检（如中段 1KB）按请求量算门槛，不能统一按 4KB 判否则中段探测永远失败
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
      } catch {
        // 读取过程被中断按失败处理
      }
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
export const verifyStreamable = async (url: string): Promise<StreamCheck> => {
  try {
    const finalUrl = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
    const first = await probeStreamRange(finalUrl, `bytes=0-${STREAM_PROBE_CHUNK - 1}`, 6000)
    if (!first.ok) return { ok: false, bytes: null }
    // 总大小已知且足够长时再抽测中段：剔除只能开头、后半段是死链/卡死的音源
    if (first.total != null && first.total > 300_000) {
      const midStart = Math.floor(first.total * 0.5)
      const mid = await probeStreamRange(finalUrl, `bytes=${midStart}-${midStart + 1023}`, 4500)
      if (!mid.ok) return { ok: false, bytes: first.total }
    }
    return { ok: true, bytes: first.total }
  } catch {
    return { ok: false, bytes: null }
  }
}
// 预检单曲取链最长等 8 秒（慢/挂的源没耐心等，直接换下一首候选，别把整批预检拖住）
export const PREFLIGHT_RESOLVE_TIMEOUT = 8_000
export const withResolveTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('preflight timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
// 预检取链并发限流：一次性并发太多会让源插件超时被重置（插件「xx」调用超时），
// 反而导致取链失败/卡顿；这里全局限制同时进行的取链请求数
export let preflightResolving = 0
export const preflightResolveQueue: Array<() => void> = []
export const PREFLIGHT_RESOLVE_CONCURRENCY = 2
export const runPreflightResolve = async (task: () => Promise<{ url: string }>): Promise<{ url: string }> => {
  if (preflightResolving >= PREFLIGHT_RESOLVE_CONCURRENCY) {
    await new Promise<void>((resolve) => preflightResolveQueue.push(resolve))
  }
  preflightResolving++
  try {
    return await task()
  } finally {
    preflightResolving--
    const next = preflightResolveQueue.shift()
    if (next) next()
  }
}
// 预检结果缓存 30 分钟：同一首歌不用反复测
export const PREFLIGHT_CACHE_KEY = 'radioPreflightCache2'
export const PREFLIGHT_CACHE_TTL = 30 * 60 * 1000
export let preflightCache: Record<string, { ok: boolean; at: number }> = (() => {
  try {
    const raw = localStorage.getItem(PREFLIGHT_CACHE_KEY)
    const data = raw ? (JSON.parse(raw) as Record<string, { ok: boolean; at: number }>) : {}
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
})()
export const savePreflightCache = () => {
  const now = Date.now()
  const entries = Object.entries(preflightCache)
    .filter(([, entry]) => now - entry.at < PREFLIGHT_CACHE_TTL)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 600)
  preflightCache = Object.fromEntries(entries)
  try {
    localStorage.setItem(PREFLIGHT_CACHE_KEY, JSON.stringify(preflightCache))
  } catch {}
}
// 预检结果上云共享（跨设备复用）：loader 扩展配置 key radioPreflightCloud
export const PREFLIGHT_CLOUD_KEY = 'radioPreflightCloud2'
export let preflightCloudLoaded = false
export let preflightCloudLoadedAt = 0
export let preflightCloudLoading: Promise<void> | null = null
export const loadPreflightCloud = (): Promise<void> => {
  // 5 分钟内不重复拉取；之后允许再同步一次，拿到其它设备新预检出来的可播歌
  if (preflightCloudLoaded && Date.now() - preflightCloudLoadedAt < 5 * 60 * 1000) return Promise.resolve()
  if (preflightCloudLoading) return preflightCloudLoading
  preflightCloudLoading = (async () => {
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [PREFLIGHT_CLOUD_KEY])) as Record<string, unknown>
      const cloud = cfg[PREFLIGHT_CLOUD_KEY] as Record<string, { ok?: unknown; at?: unknown }> | undefined
      if (cloud && typeof cloud === 'object') {
        let merged = 0
        for (const [id, entry] of Object.entries(cloud)) {
          if (!entry || typeof entry.ok !== 'boolean' || typeof entry.at !== 'number') continue
          const local = preflightCache[id]
          if (!local || entry.at > local.at) {
            preflightCache[id] = { ok: entry.ok, at: entry.at }
            merged++
          }
        }
        if (merged) savePreflightCache()
      }
    } catch {}
    preflightCloudLoaded = true
    preflightCloudLoadedAt = Date.now()
    preflightCloudLoading = null
  })()
  return preflightCloudLoading
}
export let lastPreflightCloudPush = 0
export let preflightPushTimer: number | null = null
export const pushPreflightCloud = () => {
  // 延迟 2.5 秒再写云端（避开开播瞬间的 IPC 队列）
  if (preflightPushTimer != null) return
  preflightPushTimer = window.setTimeout(() => {
    preflightPushTimer = null
    if (Date.now() - lastPreflightCloudPush < 60_000) return
    lastPreflightCloudPush = Date.now()
    const now = Date.now()
    const entries = Object.entries(preflightCache)
      .filter(([, entry]) => now - entry.at < PREFLIGHT_CACHE_TTL)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 400)
    void updateExtensionSettings('musicfree-source-loader', { [PREFLIGHT_CLOUD_KEY]: Object.fromEntries(entries) }).catch(() => {})
  }, 2500)
}
export const inflightPreflight = new Map<string, Promise<boolean>>()
// 跨平台兜底：同歌换一个平台取链（搜索结果里同歌名同歌手的其它平台版本，缓存查一次）
export const altSourceLookup = new Map<string, Promise<AnyListen.Music.MusicInfoOnline | null>>()
export const findAlternativeMusicInfo = (song: AnyListen.Music.MusicInfo): Promise<AnyListen.Music.MusicInfoOnline | null> => {
  if (song.isLocal) return Promise.resolve(null)
  const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
  const cached = altSourceLookup.get(key)
  if (cached) return cached
  const task = (async () => {
    try {
      const sources = getRadioMusicSearchSources()
      if (!sources.length) return null
      const query = `${song.name ?? ''} ${song.singer ?? ''}`.trim()
      if (!query) return null
      const source = sources[0]!
      const list = await waitWithFallback(
        (async () => {
          const { promise } = search(source.extensionId, source.id, query, '', 1, 20)
          const res = await promise
          return (res.list ?? []).filter(isUsableOnlineSong)
        })(),
        6000,
        [] as AnyListen.Music.MusicInfoOnline[]
      )
      const title = normalizeTitle(song.name ?? '', song.singer)
      const currentPlatform = getSongPlatform(song)
      return (
        list.find((item) => {
          if (getSongPlatform(item) === currentPlatform) return false
          if (normalizeTitle(item.name ?? '', item.singer) !== title) return false
          if (!isSameSinger(item.singer ?? '', song.singer ?? '')) return false
          return isPlatformAccepted(getSongPlatform(item))
        }) ?? null
      )
    } catch {
      return null
    }
  })()
  altSourceLookup.set(key, task)
  return task
}
export const preflightMusicUrl = (song: AnyListen.Music.MusicInfo): Promise<boolean> => {
  const cacheKey = song.id
  const cached = preflightCache[cacheKey]
  if (cached && Date.now() - cached.at < PREFLIGHT_CACHE_TTL) return Promise.resolve(cached.ok)
  const inflight = inflightPreflight.get(cacheKey)
  if (inflight) return inflight
  const task = (async () => {
    const platform = getSongPlatform(song)
    let ok = false
    const tryResolve = async (info: AnyListen.Music.MusicInfo): Promise<boolean> => {
      try {
        const { url } = await runPreflightResolve(() =>
          withResolveTimeout(getMusicUrl({ musicInfo: info }), PREFLIGHT_RESOLVE_TIMEOUT)
        )
        if (!url) return false
        const check = await verifyStreamable(url)
        return check.ok && (check.bytes == null || check.bytes >= MIN_AUDIO_BYTES)
      } catch {
        return false
      }
    }
    try {
      ok = await tryResolve(song)
      recordPlatformResult(platform, ok)
      if (!ok) {
        // 跨平台兜底：同歌换一个平台再取链；成功则把歌曲的取链信息换成备选平台版本
        const alt = await findAlternativeMusicInfo(song)
        if (alt) {
          const altPlatform = getSongPlatform(alt)
          const altOk = await tryResolve(alt)
          recordPlatformResult(altPlatform, altOk)
          if (altOk) {
            ;(song as { meta: unknown }).meta = { ...alt.meta }
            ok = true
            console.log('[radio] cross-platform fallback ok:', song.name, '-', song.singer, '->', altPlatform)
          }
        }
      }
    } catch {
      recordPlatformResult(platform, false)
    }
    preflightCache[cacheKey] = { ok, at: Date.now() }
    savePreflightCache()
    return ok
  })()
  inflightPreflight.set(cacheKey, task)
  void task.finally(() => {
    inflightPreflight.delete(cacheKey)
  })
  return task
}
/** 按顺序并发（每批 16 首）预检取链，取到 want 首可用的为止；尽量保持同歌手/同歌名不重复 */
export interface PreflightOutcome {
  accepted: AnyListen.Music.MusicInfo[]
  consumed: number
}
/** 按顺序并发（每批 16 首）预检取链+流探测，取到 want 首可用的为止；按 tracker 规则收歌（不满足规则直接跳过，宁少不浑） */
export const preflightPlayableBatch = async (
  ordered: AnyListen.Music.MusicInfo[],
  want: number,
  tracker: QueueTracker
): Promise<PreflightOutcome> => {
  const accepted: AnyListen.Music.MusicInfo[] = []
  const ruleRejected: AnyListen.Music.MusicInfo[] = []
  // 滑动窗口预检：谁先出结果先看谁，凑够 want 首立即返回，不再等慢歌/整批 Promise.all
  const MAX_INFLIGHT = 4
  // 整批预检总预算 25 秒：源全挂/全慢时不能一路串行硬等（曾出现超过 4 分钟仍卡在 building），
  // 超时先返回已拿到的结果，上层会用未验证兜底歌开播
  const deadline = Date.now() + 25_000
  let nextStart = 0
  let consumed = 0
  const inFlight: Array<{ idx: number; promise: Promise<{ idx: number; ok: boolean }> }> = []
  const pump = () => {
    while (inFlight.length < MAX_INFLIGHT && nextStart < ordered.length) {
      const idx = nextStart++
      inFlight.push({ idx, promise: preflightMusicUrl(ordered[idx]!).then((ok) => ({ idx, ok })) })
    }
  }
  pump()
  while (inFlight.length && accepted.length < want) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    let raceTimer: ReturnType<typeof setTimeout> | null = null
    const timeoutResult = new Promise<{ idx: number; ok: boolean }>((resolve) => {
      raceTimer = setTimeout(() => resolve({ idx: -1, ok: false }), remaining)
    })
    const { idx, ok } = await Promise.race([...inFlight.map((entry) => entry.promise), timeoutResult])
    if (raceTimer != null) clearTimeout(raceTimer)
    if (idx < 0) break
    const pos = inFlight.findIndex((entry) => entry.idx === idx)
    if (pos >= 0) inFlight.splice(pos, 1)
    consumed = Math.max(consumed, idx + 1)
    pump()
    if (!ok) continue
    const song = ordered[idx]!
    if (!trackerAllows(tracker, song, tracker.nextIdx)) {
      ruleRejected.push(song)
      continue
    }
    accepted.push(song)
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
  }
  // 候选池太小（严格规则凑不满 want）时，用宽松规则从「可播但被规则拒掉」的歌里补位
  if (accepted.length < want && ruleRejected.length) {
    for (const song of ruleRejected) {
      if (accepted.length >= want) break
      if (!trackerAllowsLoose(tracker, song, tracker.nextIdx)) continue
      acceptIntoTracker(tracker, song, tracker.nextIdx)
      tracker.nextIdx++
      accepted.push(song)
    }
  }
  console.log('[radio] preflight done', {
    want,
    accepted: accepted.length,
    rejected: ruleRejected.length,
    checked: consumed,
    total: ordered.length,
  })
  pushPreflightCloud()
  return { accepted, consumed: Math.min(Math.max(consumed, 0), ordered.length) }
}
/** 快速预检（快速通道用）：滑动窗口并发，谁先通过谁先入批（不等慢的），凑够 want 首立即返回；
 *  缓存命中时瞬时返回，未命中时给足取链+探测窗口（最多 9 秒），尽量用验证过的歌开播，减少未验证兜底 */
export const preflightFastBatch = async (
  ordered: AnyListen.Music.MusicInfo[],
  want: number,
  tracker: QueueTracker
): Promise<{ accepted: AnyListen.Music.MusicInfo[]; remaining: AnyListen.Music.MusicInfo[] }> => {
  const accepted: AnyListen.Music.MusicInfo[] = []
  const acceptedIds = new Set<string>()
  // 拿到至少 1 首就够开播（剩下的交给后台补）
  const target = Math.max(1, want)
  const MAX_INFLIGHT = 4
  const deadline = Date.now() + 9000
  let nextStart = 0
  const inFlight: Array<{ idx: number; promise: Promise<{ idx: number; ok: boolean }> }> = []
  const pump = () => {
    while (inFlight.length < MAX_INFLIGHT && nextStart < ordered.length && accepted.length < target) {
      const idx = nextStart++
      inFlight.push({ idx, promise: preflightMusicUrl(ordered[idx]!).then((ok) => ({ idx, ok })) })
    }
  }
  pump()
  while (inFlight.length && accepted.length < target) {
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) break
    let raceTimer: ReturnType<typeof setTimeout> | null = null
    const timeoutResult = new Promise<{ idx: number; ok: boolean }>((resolve) => {
      raceTimer = setTimeout(() => resolve({ idx: -1, ok: false }), remainingMs)
    })
    const { idx, ok } = await Promise.race([...inFlight.map((entry) => entry.promise), timeoutResult])
    if (raceTimer != null) clearTimeout(raceTimer)
    if (idx < 0) break
    const pos = inFlight.findIndex((entry) => entry.idx === idx)
    if (pos >= 0) inFlight.splice(pos, 1)
    if (ok) {
      const song = ordered[idx]!
      if (!acceptedIds.has(song.id) && trackerAllows(tracker, song, tracker.nextIdx)) {
        acceptIntoTracker(tracker, song, tracker.nextIdx)
        tracker.nextIdx++
        accepted.push(song)
        acceptedIds.add(song.id)
      }
    }
    pump()
  }
  pushPreflightCloud()
  const remaining = ordered.filter((song) => !acceptedIds.has(song.id))
  return { accepted, remaining }
}

export const warmPoolPreflight = async (songs: AnyListen.Music.MusicInfo[]): Promise<void> => {
  for (let i = 0; i < songs.length; i += 4) {
    // 用户开始用电台了就让路，别和开播抢预检并发
    if (radioState.active || radioState.building) return
    await Promise.all(songs.slice(i, i + 4).map((song) => preflightMusicUrl(song).catch(() => false)))
  }
  pushPreflightCloud()
}


/** 预检缓存是否新鲜且可播（快速通道/排序使用） */
export const isSongPreflightOk = (songId: string): boolean => {
  const entry = preflightCache[songId]
  return !!entry && entry.ok && Date.now() - entry.at < PREFLIGHT_CACHE_TTL
}
/** 播放时加载超时/出错被自动跳过：把这首歌的预检缓存标为不可播，避免继续从池子里反复排出坏歌 */
export const markSongPreflightFailed = (songId?: string | null) => {
  if (!songId) return
  preflightCache[songId] = { ok: false, at: Date.now() }
  savePreflightCache()
  pushPreflightCloud()
}
/** 预检缓存条目是否仍在有效期内（无论通过与否，warmup 补检使用） */
export const isSongPreflightCached = (songId: string): boolean => {
  const entry = preflightCache[songId]
  return !!entry && Date.now() - entry.at < PREFLIGHT_CACHE_TTL
}
