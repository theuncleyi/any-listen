// 音源平台（musicfree 插件）健康度：按真实取链/播放结果自适应打分，
// 取代写死的平台白名单——好源自动占优，坏源自动淡出，恢复后自动回归

import { executeCommand } from '@/modules/command/actions'
import { getExtensionConfigValues, updateExtensionSettings } from '@/shared/ipc/extension'

const STORAGE_KEY = 'radioPlatformHealth'
const PROBE_STORAGE_KEY = 'radioSourceProbe'
// 进电台时的源探测结果有效期：5 分钟内不重复测（探测本身约 10~15 秒）
const PROBE_MAX_AGE = 5 * 60 * 1000
// 探测结果对选择的影响期：30 分钟内优先用最近一次探测结果决定哪些源可用
const PROBE_FRESH = 30 * 60 * 1000
// 统计半衰期 6 小时：旧的成败记录会随时间衰减，避免一次坏体验永久拉黑
const HALF_LIFE = 6 * 60 * 60 * 1000
// 最少样本数：太少的记录先不下结论
const MIN_SAMPLES = 3
// 低于该健康分暂时不进入电台候选
const MIN_HEALTH = 0.3

interface PlatformHealthEntry {
  ok: number
  fail: number
  updatedAt: number
}

type PlatformHealthMap = Record<string, PlatformHealthEntry>

const load = (): PlatformHealthMap => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const data = JSON.parse(raw) as unknown
    return data && typeof data === 'object' ? (data as PlatformHealthMap) : {}
  } catch {
    return {}
  }
}
let healthMap = load()

interface ProbeResultItem {
  searchOk: boolean
  mediaOk: boolean
  mediaMs?: number
}
interface ProbeCache {
  at: number
  results: Record<string, ProbeResultItem>
}
const loadProbe = (): ProbeCache | null => {
  try {
    const raw = localStorage.getItem(PROBE_STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as ProbeCache
    if (!data || typeof data.at !== 'number' || typeof data.results !== 'object') return null
    return data
  } catch {
    return null
  }
}
let probeCache = loadProbe()
let probingPromise: Promise<void> | null = null

const getFreshProbe = (): ProbeCache | null => {
  if (!probeCache) return null
  if (Date.now() - probeCache.at > PROBE_FRESH) return null
  // 整轮探活全失败（所有源 searchOk=false）多半是探活和搜索/预检抢插件上下文造成的假阴性：
  // 按无效处理，否则会把所有平台判成不可用、候选池全被筛空（电台退化成慢路径+没歌）
  if (!Object.values(probeCache.results).some((r) => r.searchOk)) return null
  return probeCache
}
// 媒体探测耗时紧贴超时上限（约 8s）的「失败」多半是慢/瞬时超时：kugou 探活耗时 7.9~8.0s 时
// 会被判死踢出启用源（实测源从 5→4），不该按坏源处理，按边界情况放行/中性对待
const BORDERLINE_MEDIA_MS = 7000
const isBorderlineProbe = (probe: ProbeResultItem) =>
  probe.searchOk && !probe.mediaOk && (probe.mediaMs ?? 0) >= BORDERLINE_MEDIA_MS

// 服务端共享：loader 的 checkSources 会把每个源的检测结果(health.at)写进扩展配置，
// 所有设备都能读——别人刚测过（30 分钟内）就直接用，不再重复跑 20 秒体检
const PROBE_SHARED_MAX_AGE = 30 * 60 * 1000
const readConfigHealth = async (): Promise<{ results: Record<string, ProbeResultItem>; fresh: boolean } | null> => {
  try {
    const cfg = (await getExtensionConfigValues('musicfree-source-loader', ['subscribedSources'])) as {
      subscribedSources?: Array<{
        platform?: string
        health?: { searchOk?: boolean; mediaOk?: boolean; mediaMs?: number; at?: number }
      }>
    }
    const results: Record<string, ProbeResultItem> = {}
    let oldestAt = Infinity
    let count = 0
    const rankOf = (item: ProbeResultItem) => (item.searchOk && item.mediaOk ? 2 : item.searchOk ? 1 : 0)
    for (const entry of cfg.subscribedSources ?? []) {
      const platform = entry.platform
      const health = entry.health
      if (!platform || !health || typeof health.at !== 'number') continue
      const item: ProbeResultItem = {
        searchOk: !!health.searchOk,
        mediaOk: !!health.mediaOk,
        mediaMs: typeof health.mediaMs === 'number' ? health.mediaMs : undefined,
      }
      const prev = results[platform]
      // 同平台多个源（主源 + 备用源）时取更健康的那个作为平台健康分
      if (!prev || rankOf(item) > rankOf(prev)) results[platform] = item
      oldestAt = Math.min(oldestAt, health.at)
      count++
    }
    if (!count) return null
    return { results, fresh: Date.now() - oldestAt < PROBE_SHARED_MAX_AGE }
  } catch {
    return null
  }
}
// 同时最多启用多少个源（宿主隔离上下文上限 10，给体检探测留 2~3 个并发上下文，设 7 最稳）
const MAX_ENABLED_SOURCES = 7
// 慢源/坏源彻底踢出搜索：体检结果同步到 loader 启用源列表（只留 search+media 都通过的源），
// 不够 3 个时用「搜索正常只是取链失败」的源凑数；之后体检发现恢复会再自动加回；
// 主源挂了且备用订阅里有同平台健康源时自动热切换启用备用源
const syncSourcesToProbe = async (results: Record<string, ProbeResultItem>) => {
  try {
    const cfg = (await getExtensionConfigValues('musicfree-source-loader', [
      'subscribedSources',
      'enabledSubscriptionSources',
    ])) as {
      subscribedSources?: Array<{
        id?: string
        platform?: string
        health?: { searchOk?: boolean; mediaOk?: boolean; mediaMs?: number; at?: number }
      }>
      enabledSubscriptionSources?: string[]
    }
    const sources = cfg.subscribedSources ?? []
    const current = cfg.enabledSubscriptionSources ?? []
    if (!sources.length || !current.length) return
    const currentSet = new Set(current)
    const healthy: Array<{ id: string; mediaMs: number }> = []
    const degraded: Array<{ id: string; mediaMs: number }> = []
    for (const src of sources) {
      const id = src.id
      const platform = src.platform
      if (!id || !platform) continue
      // 优先用该源自己的体检结果（同平台的主源/备用源互不混淆），缺失时回退到平台汇总结果
      const own = src.health
      const h: ProbeResultItem | undefined =
        own && typeof own.at === 'number'
          ? { searchOk: !!own.searchOk, mediaOk: !!own.mediaOk, mediaMs: typeof own.mediaMs === 'number' ? own.mediaMs : undefined }
          : results[platform]
      if (!h) continue
      // 边界超时（搜索正常、取链只是贴着超时上限）且历史健康度过的按健康保留，排序时靠后，不再误踢
      if (h.searchOk && (h.mediaOk || borderlineAccepted(h, platform))) healthy.push({ id, mediaMs: h.mediaMs ?? 9999 })
      else if (h.searchOk) degraded.push({ id, mediaMs: h.mediaMs ?? 9999 })
    }
    // 健康源排序：当前已启用的优先（避免每次探测都换源抖动），同分按取链耗时短的优先
    const rank = (item: { id: string; mediaMs: number }) => (currentSet.has(item.id) ? 0 : 100000) + item.mediaMs
    healthy.sort((a, b) => rank(a) - rank(b))
    degraded.sort((a, b) => rank(a) - rank(b))
    const chosen = new Set<string>()
    for (const item of healthy) {
      if (chosen.size >= MAX_ENABLED_SOURCES) break
      chosen.add(item.id)
    }
    if (chosen.size < 3) {
      for (const item of degraded) {
        if (chosen.size >= 3) break
        chosen.add(item.id)
      }
    }
    if (chosen.size < 2) return
    // 保持源在配置里的顺序（影响加载/轮换顺序）
    const desired = sources
      .map((s) => s.id)
      .filter((id): id is string => !!id && chosen.has(id))
      .slice(0, MAX_ENABLED_SOURCES)
    const same = desired.length === current.length && desired.every((id) => currentSet.has(id))
    if (same) return
    await updateExtensionSettings('musicfree-source-loader', { enabledSubscriptionSources: desired })
    console.log('[radio] enabled sources synced to probe:', desired.length, desired.join(','))
  } catch (err) {
    console.warn('[radio] sync enabled sources failed', err)
  }
}

const cacheProbeResults = (results: Record<string, ProbeResultItem>) => {
  if (!Object.keys(results).length) return
  if (!Object.values(results).some((r) => r.searchOk)) {
    console.warn('[radio] ignore invalid probe results (all sources search failed)')
    return
  }
  probeCache = { at: Date.now(), results }
  try {
    localStorage.setItem(PROBE_STORAGE_KEY, JSON.stringify(probeCache))
  } catch {}
}

// 进电台时最多等探测多久（探测本身继续在后台跑完并写回共享结果，下次直接用）
const PROBE_BLOCK_MAX = 8000
const PROBE_BLOCK_REUSE = 2500
const withTimeout = (promise: Promise<unknown>, ms: number) =>
  Promise.race([
    promise.catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms)
    }),
  ])
const runSourceProbeTask = async (): Promise<void> => {
  try {
    await executeCommand('musicfree-source-loader:checkSources')
    const after = await readConfigHealth()
    if (after) {
      cacheProbeResults(after.results)
      await syncSourcesToProbe(after.results)
    } else {
      // 兜底：再读一次原始值（不带 at 时的老格式）
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', ['subscribedSources'])) as {
        subscribedSources?: Array<{
          platform?: string
          health?: { searchOk?: boolean; mediaOk?: boolean; mediaMs?: number }
        }>
      }
      const results: Record<string, ProbeResultItem> = {}
      for (const entry of cfg.subscribedSources ?? []) {
        const platform = entry.platform
        const health = entry.health
        if (!platform || !health) continue
        results[platform] = {
          searchOk: !!health.searchOk,
          mediaOk: !!health.mediaOk,
          mediaMs: typeof health.mediaMs === 'number' ? health.mediaMs : undefined,
        }
      }
      cacheProbeResults(results)
    }
  } catch (err) {
    console.warn('[radio] source probe failed', err)
  }
}

/**
 * 进电台前探测各音源质量：优先复用服务端共享的最近体检结果（30 分钟内）；
 * 否则调用 musicfree loader 的 checkSources 命令（逐源真实搜索+取链）。
 * 探测耗时长时最多阻塞开播 8 秒，其余在后台完成，下次进电台直接复用共享结果。
 */
// 后台探活调度：有旧的共享结果先顶上，20 秒后再在后台重新探活（避免开播瞬间被探活 CPU/上下文风暴拖慢）
let scheduledProbeTimer: number | null = null
let lastScheduledProbeAt = 0
const scheduleBackgroundProbe = (delay: number) => {
  if (scheduledProbeTimer != null) return
  if (Date.now() - lastScheduledProbeAt < 10 * 60 * 1000) return
  lastScheduledProbeAt = Date.now()
  scheduledProbeTimer = window.setTimeout(() => {
    scheduledProbeTimer = null
    void forceRadioSourceReprobe()
  }, delay)
}
export const ensureRadioSourceProbe = async (): Promise<void> => {
  if (probeCache && Date.now() - probeCache.at < PROBE_MAX_AGE) return
  const shared = await readConfigHealth()
  if (shared) {
    const usable = Object.values(shared.results).some((r) => r.searchOk)
    if (usable) {
      // 共享体检结果即使超过 30 分钟也先拿来用（旧结果也比没有好），过期的话安排后台重新探
      cacheProbeResults(shared.results)
      void syncSourcesToProbe(shared.results)
      if (shared.fresh) return
      scheduleBackgroundProbe(20_000)
      return
    }
    // 共享体检结果全失败（无效探活，多半是并发抢上下文导致的假阴性）：当成没有，直接重测
  }
  if (probingPromise) {
    await withTimeout(probingPromise, PROBE_BLOCK_REUSE)
    return
  }
  probingPromise = runSourceProbeTask().finally(() => {
    probingPromise = null
  })
  await withTimeout(probingPromise, PROBE_BLOCK_MAX)
}

/** 强制立即重测（忽略缓存）：后台跑完整 checkSources 并刷新启用源列表 */
const forceRadioSourceReprobe = async (): Promise<void> => {
  probeCache = null
  try {
    localStorage.removeItem(PROBE_STORAGE_KEY)
  } catch {}
  if (probingPromise) {
    await probingPromise
    return
  }
  probingPromise = runSourceProbeTask().finally(() => {
    probingPromise = null
  })
  await probingPromise
}

/** UI 手动「立即重测」按钮用：等整轮探测 + 启用源同步完成 */
export const runSourceProbeNow = (): Promise<void> => forceRadioSourceReprobe()

// 真实播放失败时安排一次后台强制重测（节流 10 分钟、延迟 15 秒避开开播瞬间），让刚坏的源/刚恢复的备用源尽快生效
let lastForceProbeAt = 0
const FORCE_PROBE_MIN_INTERVAL = 10 * 60 * 1000
const scheduleForceReprobe = () => {
  if (Date.now() - lastForceProbeAt < FORCE_PROBE_MIN_INTERVAL) return
  lastForceProbeAt = Date.now()
  setTimeout(() => {
    void forceRadioSourceReprobe()
  }, 15_000)
}

const decay = (entry: PlatformHealthEntry, now: number): PlatformHealthEntry => {
  const elapsed = now - entry.updatedAt
  if (elapsed <= 0) return entry
  const factor = Math.pow(0.5, elapsed / HALF_LIFE)
  return { ok: entry.ok * factor, fail: entry.fail * factor, updatedAt: now }
}

const getEntry = (platform: string, now = Date.now()): PlatformHealthEntry | null => {
  const raw = healthMap[platform]
  if (!raw) return null
  return decay(raw, now)
}

const persist = () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(healthMap))
  } catch {}
}

/** 在线歌曲所属平台（musicfree 的 pluginPlatform，如 kugou/qq/kuwo/netease；pluginId 是源条目哈希） */
export const getSongPlatform = (musicInfo?: AnyListen.Music.MusicInfo | null): string => {
  if (!musicInfo || musicInfo.isLocal) return ''
  const meta = musicInfo.meta as { pluginId?: unknown; pluginPlatform?: unknown }
  if (typeof meta.pluginPlatform === 'string' && meta.pluginPlatform) return meta.pluginPlatform
  if (typeof meta.pluginId === 'string' && meta.pluginId) return meta.pluginId
  return ''
}

export const recordPlatformResult = (platform: string, ok: boolean, triggerReprobe = false) => {
  if (!platform) return
  const now = Date.now()
  const entry = decay(healthMap[platform] ?? { ok: 0, fail: 0, updatedAt: now }, now)
  if (ok) entry.ok += 1
  else {
    entry.fail += 1
    // 只有真实播放失败才触发后台重测（预检失败很常见，不能一失败就重跑全量探活把服务器拖慢）
    if (triggerReprobe) scheduleForceReprobe()
  }
  healthMap[platform] = entry
  persist()
}

/** 0~1，拉普拉斯平滑；无记录给 0.5 中性分（先允许尝试，试过才知道现在好不好） */
// 历史健康度（不含探活结果）：边界放行只给历史上真成功过的平台（如偶尔慢到 7.9s 的 kugou），
// 一直失败的源（如 streetvoice 每次都取链超时）不能靠「边界」混进来
const historyHealth = (platform: string): number => {
  const entry = getEntry(platform)
  if (!entry) return 0.5
  return (entry.ok + 1) / (entry.ok + entry.fail + 2)
}
const borderlineAccepted = (probe: ProbeResultItem, platform: string): boolean => {
  if (!isBorderlineProbe(probe)) return false
  // 必须有成功记录历史才按「偶发慢超时」放行；全新设备没有任何记录时按失败处理（streetvoice 这类每次都超时的不能混进来）
  const entry = getEntry(platform)
  if (!entry) return false
  return (entry.ok + 1) / (entry.ok + entry.fail + 2) > 0.5
}

export const getPlatformHealth = (platform: string): number => {
  if (!platform) return 0.5
  // 最近一次进电台前的实测结果优先
  const probe = getFreshProbe()?.results[platform]
  if (probe) {
    if (!probe.searchOk) return 0.05
    if (borderlineAccepted(probe, platform)) return 0.6
    if (!probe.mediaOk) return 0.1
    return probe.mediaMs != null && probe.mediaMs > 3000 ? 0.75 : 0.95
  }
  return historyHealth(platform)
}

/**
 * 电台候选是否接受该平台的歌：
 * 记录不足先放行；失败明显多于成功才暂时过滤；
 * 记录按 6 小时半衰期衰减，坏源恢复后分数回升会自动重新进入候选
 */
export const isPlatformAccepted = (platform: string): boolean => {
  if (!platform) return true
  // 最近一次进电台前的实测结果优先：探测挂了/取不了链的源本次电台直接不用
  const probe = getFreshProbe()?.results[platform]
  if (probe) return probe.searchOk && (probe.mediaOk || borderlineAccepted(probe, platform))
  const entry = getEntry(platform)
  if (!entry) return true
  if (entry.ok + entry.fail < MIN_SAMPLES) return true
  return getPlatformHealth(platform) >= MIN_HEALTH
}
