// 电台队列主体：候选收集与过滤、队列构建（快/慢通道）、开播、补货、探索、预取、队列历史
import { createPlayMusicInfoList } from '@any-listen/common/tools'
import { RADIO_OTHER_EXPLORE_ARTISTS as OTHER_EXPLORE_ARTISTS } from '@any-listen/common/radioPools'
import { buildUrl } from '@any-listen/web'

import { showNotify } from '@/components/apis/notify'

import { appState } from '@/modules/app/store/state'
import { addPlayListMusic, getListPlaySeq, playList } from '@/modules/player/store/actions'
import { getMusicUrl } from '@/modules/player/store/playerRemoteAction'
import { playerState } from '@/modules/player/store/state'
import { updateSetting } from '@/modules/setting/store/action'
import { settingState } from '@/modules/setting/store/state'

import { loadCandidatePool, loadLocalCandidatePool, saveCandidatePool } from './candidatePool'
import { getAdaptiveMmrLambda, getSongStyle, isRecentlyPlayed, setHeartbeatLearningContext, setSongStyle, syncFeedbackWithCloud } from './feedback'
import { ensureRadioSourceProbe, getPlatformHealth, getSongPlatform, isPlatformAccepted } from './platformHealth'
import {
  isSongPreflightCached,
  isSongPreflightOk,
  loadPreflightCloud,
  preflightFastBatch,
  preflightMusicUrl,
  preflightPlayableBatch,
  warmPoolPreflight,
} from './preflight'
import {
  acceptIntoTracker,
  arrangeEnergyArc,
  canonicalSingerTag,
  createQueueTracker,
  interleaveOrderedStreams,
  isSameTitleNorm,
  normalizeSingerKey,
  normalizeTag,
  normalizeTitle,
  splitSingers,
  trackerAllows,
  trackerAllowsLoose,
  weightShuffleOrder,
} from './queueRules'
import {
  classifySong,
  collectRadioDataCached,
  EMPTY_RADIO_DATA,
  getCachedRadioData,
  getLatestExclusions,
  refreshExclusions,
  type ExclusionEntry,
  type RadioData,
} from './radioData'
import { getActiveHeartbeatClues, getPlayMethod, heartbeatContextKey, radioRuntime, rememberQuerySinger, sessionOnlineSingers, themeIdOf } from './runtime'
import { mmrOrder } from './similarity'
import { MIN_RADIO_INTERVAL_SECONDS, parseIntervalSeconds, searchOnlineSongs, type RadioQueryResult } from './songSearch'
import { isSingerTempMuted, loadSoftSignals } from './softReduce'
import { radioState, type RadioReason } from './state.svelte'
import { buildSearchQueries, buildThemeQueries, getClueProfile, getSongLang, pickExploreArtistFrom } from './tasteQueries'
import { mineThemeArtists } from './themeArtistPool'
import { buildWeights } from './weights'

export const POOL_MAX_PER_SINGER = 8
export const POOL_MAX_PER_TITLE = 4
export const collectOnlineCandidates = (
  results: AnyListen.Music.MusicInfoOnline[],
  data: RadioData,
  reliableOnly = true
): { songs: AnyListen.Music.MusicInfo[]; rareSongs: AnyListen.Music.MusicInfo[]; drops: Record<string, number> } => {
  const songs: AnyListen.Music.MusicInfo[] = []
  const rareSongs: AnyListen.Music.MusicInfo[] = []
  const drops: Record<string, number> = { platform: 0, recent: 0, local: 0, ban: 0, cap: 0, noTitle: 0 }
  const seen = new Set<string>()
  const poolSingerCounts = new Map<string, number>()
  const poolTitleCounts = new Map<string, number>()
  for (const item of results) {
    if (!item?.name) continue
    if (reliableOnly) {
      // 按平台健康度自适应过滤：最近总失败/取不了链的平台先不进电台队列
      const platform = getSongPlatform(item)
      if (platform && !isPlatformAccepted(platform)) {
        drops.platform!++
        continue
      }
    }
    // 近期已听保护：24 小时内听过的歌不再进电台
    if (isRecentlyPlayed(item)) {
      drops.recent!++
      continue
    }
    for (const part of splitSingers(item.singer ?? '')) {
      const name = part.trim()
      if (name) sessionOnlineSingers.add(name)
    }
    const title = normalizeTitle(item.name, item.singer)
    if (!title) {
      drops.noTitle!++
      continue
    }
    const key = `${title}::${normalizeSingerKey(item.singer ?? '')}`
    // 本地曲库已有的歌（含被禁的）不再重复出现在线版本
    if (seen.has(key) || data.localKeys.has(key)) {
      drops.local!++
      continue
    }
    seen.add(key)
    const kind = classifySong(title, item.singer ?? '', data.exclusions)
    if (kind === 'ban') {
      drops.ban!++
      continue
    }
    // 候选池预修剪：单歌手、单歌名在池子里最多各留 3 首，防止某歌手/某歌名的搜索结果淹没其他歌
    const singerKeys = splitSingers(item.singer ?? '').map(canonicalSingerTag).filter(Boolean)
    if ((poolTitleCounts.get(title) ?? 0) >= POOL_MAX_PER_TITLE || singerKeys.some((k) => (poolSingerCounts.get(k) ?? 0) >= POOL_MAX_PER_SINGER)) {
      drops.cap!++
      continue
    }
    poolTitleCounts.set(title, (poolTitleCounts.get(title) ?? 0) + 1)
    for (const k of singerKeys) poolSingerCounts.set(k, (poolSingerCounts.get(k) ?? 0) + 1)
    if (kind === 'rare') rareSongs.push(item)
    else songs.push(item)
  }
  return { songs, rareSongs, drops }
}

// 心动模式硬性去噪：现场/翻唱/remix/剪辑片段等一律不要
export const HEARTBEAT_JUNK_RXP =
  /\blive\b|現場|现场|演唱会|翻唱|cover|remix|\bdj\b|nightcore|slowed|sped\s*up|加速版|降速|片段|试听|剪辑|高能|来电|铃声|伴奏|纯音乐|instrumental|karaoke|串烧|鬼畜|mashup|reverb|0\.8x|1\.2x/i
// 心动模式剔除「太像」的：同歌手 / 同专辑 / 同曲名翻唱版本（支持多线索），
// 同时做语种保护（英文线索不会混进中文歌）与片段/垃圾版过滤
export const filterHeartbeatCandidates = (
  cands: { songs: AnyListen.Music.MusicInfo[]; rareSongs: AnyListen.Music.MusicInfo[] },
  heartbeatClues: AnyListen.Music.MusicInfo[] | null,
  data?: RadioData,
  queryStyle?: string
) => {
  if (!heartbeatClues || !heartbeatClues.length) return cands
  const profiles = heartbeatClues.map((clue) =>
    getClueProfile(clue, data?.folderMap ?? new Map<string, string>(), data?.allSongs ?? [clue])
  )
  const clueLangs = new Set(profiles.map((p) => p.lang).filter((lang) => lang !== 'unknown'))
  const styleHint = queryStyle && queryStyle !== 'heartbeat' && queryStyle !== 'taste' ? queryStyle : undefined
  const langAllowed = (song: AnyListen.Music.MusicInfo) => {
    if (!clueLangs.size) return true
    const candLang = getSongLang(song, styleHint)
    if (candLang === 'unknown') return true
    if (candLang === 'zh' || candLang === 'yue') return clueLangs.has('zh') || clueLangs.has('yue')
    return clueLangs.has(candLang)
  }
  const clueInfos = profiles.map((p) => ({
    title: normalizeTitle(p.song.name ?? '', p.song.singer ?? ''),
    album: normalizeTag(p.song.meta?.albumName),
    singers: splitSingers(p.song.singer ?? '').map(normalizeTag).filter(Boolean),
  }))
  const isTooClose = (song: AnyListen.Music.MusicInfo) => {
    if (HEARTBEAT_JUNK_RXP.test(`${song.name ?? ''} ${song.singer ?? ''}`)) return true
    const interval = parseIntervalSeconds((song as { interval?: string }).interval)
    if (interval != null && interval < MIN_RADIO_INTERVAL_SECONDS) return true
    const singers = splitSingers(song.singer ?? '').map(normalizeTag)
    const title = normalizeTitle(song.name ?? '', song.singer)
    const album = normalizeTag(song.meta.albumName)
    return clueInfos.some((clue) => {
      if (clue.singers.length && singers.some((s) => clue.singers.some((c) => s === c || s.includes(c) || c.includes(s)))) {
        return true
      }
      if (clue.title && isSameTitleNorm(title, clue.title)) return true
      if (clue.album && album && album === clue.album) return true
      return false
    })
  }
  return {
    songs: cands.songs.filter((song) => !isTooClose(song) && langAllowed(song)),
    rareSongs: [],
  }
}

// 按查询分路收集候选：每条搜索流一个池（用于交错混排风格）
export interface StreamPool {
  style: string
  songs: AnyListen.Music.MusicInfo[]
}
export const collectStreamPools = (
  queryResults: RadioQueryResult[],
  data: RadioData,
  heartbeatClues: AnyListen.Music.MusicInfo[] | null,
  reliableOnly = true
): StreamPool[] => {
  const streams: StreamPool[] = []
  const seenKeys = new Set<string>()
  for (const { query, list } of queryResults) {
    if (!list.length) continue
    const onlineCands = collectOnlineCandidates(list, data, reliableOnly)
    const cands = filterHeartbeatCandidates(onlineCands, heartbeatClues, data, query.style)
    if (heartbeatClues) {
      console.log(
        '[radio] hb stream ' +
          JSON.stringify({
            q: query.text,
            style: query.style ?? 'other',
            raw: list.length,
            online: onlineCands.songs.length,
            kept: cands.songs.length,
            drops: onlineCands.drops,
          })
      )
    }
    const songs = cands.songs.filter((song) => {
      const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
      if (seenKeys.has(key)) return false
      seenKeys.add(key)
      return true
    })
    if (songs.length) {
      const style = query.style ?? 'other'
      for (const song of songs) setSongStyle(song, style)
      // 主题电台的关键词搜索结果：挖出未收录歌手扩充自生长池（下次批次直接按歌手搜索）
      if (query.isTag && radioRuntime.themeKind && radioRuntime.themeKey && !heartbeatClues) {
        mineThemeArtists(themeIdOf(radioRuntime.themeKind, radioRuntime.themeKey), songs, query.text)
      }
      streams.push({ style, songs })
    }
  }
  return streams
}

// 队列尾部追加串行化：回填 / 补给 / 探索是并发跑的，各自用旧快照算 tracker 会互相踩踏，
// 导致同一个歌手的歌被多个批次同时追加到队尾；这里加锁并在锁内按最新队列重新过一遍规则
export let radioAppendChain: Promise<void> = Promise.resolve()
export const withRadioAppendLock = (task: () => Promise<void>): Promise<void> => {
  const run = radioAppendChain.then(task, task)
  radioAppendChain = run.catch(() => {})
  return run
}
export const filterAppendable = (songs: AnyListen.Music.MusicInfo[]): AnyListen.Music.MusicInfo[] => {
  const tracker = createQueueTracker(playerState.playList)
  const accepted: AnyListen.Music.MusicInfo[] = []
  const rejected: AnyListen.Music.MusicInfo[] = []
  for (const song of songs) {
    if (!trackerAllows(tracker, song, tracker.nextIdx)) {
      rejected.push(song)
      continue
    }
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
    accepted.push(song)
  }
  // 严格规则没吃下的用宽松规则补位，避免候选少时整批被丢光
  for (const song of rejected) {
    if (!trackerAllowsLoose(tracker, song, tracker.nextIdx)) continue
    acceptIntoTracker(tracker, song, tracker.nextIdx)
    tracker.nextIdx++
    accepted.push(song)
  }
  return accepted
}

export interface RadioBatch {
  queue: AnyListen.Music.MusicInfo[]
  data: RadioData
  usedKeys: Set<string>
  /** 剩余候选（按交错顺序），播放开始后在后台继续预检补进队列 */
  remaining?: AnyListen.Music.MusicInfo[]
}

export const appendExplorationSongs = async (
  listId: string,
  data: RadioData,
  _usedKeys: Set<string>,
  probeCount: number
): Promise<void> => {
  if (probeCount <= 0) return
  try {
    const exploreArtist = pickExploreArtistFrom(OTHER_EXPLORE_ARTISTS)
    if (!exploreArtist) return
    rememberQuerySinger(exploreArtist)
    const results = await searchOnlineSongs([{ text: exploreArtist }])
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const cands = collectOnlineCandidates(results[0]?.list ?? [], data).songs
    for (const song of cands) setSongStyle(song, 'other')
    const tracker = createQueueTracker(playerState.playList)
    const batch: AnyListen.Music.MusicInfo[] = []
    const ruleRejected: AnyListen.Music.MusicInfo[] = []
    for (const song of cands) {
      if (batch.length >= probeCount) break
      if (!trackerAllows(tracker, song, tracker.nextIdx)) {
        ruleRejected.push(song)
        continue
      }
      if (!(await preflightMusicUrl(song))) continue
      acceptIntoTracker(tracker, song, tracker.nextIdx)
      tracker.nextIdx++
      batch.push(song)
    }
    if (batch.length < probeCount && ruleRejected.length) {
      for (const song of ruleRejected) {
        if (batch.length >= probeCount) break
        if (!trackerAllowsLoose(tracker, song, tracker.nextIdx)) continue
        if (!(await preflightMusicUrl(song))) continue
        acceptIntoTracker(tracker, song, tracker.nextIdx)
        tracker.nextIdx++
        batch.push(song)
      }
    }
    if (!batch.length) return
    await withRadioAppendLock(async () => {
      if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
      const finalBatch = filterAppendable(batch)
      if (!finalBatch.length) return
      const newItems = createPlayMusicInfoList({
        musicInfos: finalBatch,
        listId,
        source: playerState.playInfo.source,
        playLater: false,
      })
      await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
      for (const song of finalBatch) radioState.reasons[song.id] = { kind: 'explore' }
      console.log(`[radio] explore appended ${finalBatch.length}`)
    })
  } catch (err) {
    console.warn('[radio] exploration failed', err)
  }
}

export const refreshCandidatePoolInBackground = async (data: RadioData): Promise<void> => {
  try {
    if (radioState.heartbeat || radioRuntime.themeKind) return
    const exclusions = await refreshExclusions().catch((): ExclusionEntry[] => [])
    if (exclusions.length) data.exclusions = exclusions
    const queries = await buildSearchQueries(data, null)
    const queryResults = await searchOnlineSongs(queries)
    const streams = collectStreamPools(queryResults, data, null)
    if (!streams.length) return
    const ordered = interleaveOrderedStreams(
      streams
        .map((pool) => weightShuffleOrder(pool.songs, buildWeights(pool.songs, radioState.mode, data, undefined, [])))
        .filter((list) => list.length)
    )
    if (!ordered.length) return
    const diversified = mmrOrder(ordered, { lambda: getAdaptiveMmrLambda() })
    saveCandidatePool(diversified)
    console.log('[radio] pool refreshed in background', diversified.length)
    // 后台预检池子前 16 首并回写预检缓存（下次进电台快速通道可直接命中）
    void warmPoolPreflight(diversified.slice(0, 16))
  } catch (err) {
    console.warn('[radio] pool refresh failed', err)
  }
}

// 开播后空闲补齐曲库数据缓存 + 刷新候选池（放到播放稳定后，避免和开播的 DB 写入抢 DB worker）
export const refreshRadioDataAfterPlayback = async (): Promise<void> => {
  try {
    if (!radioState.active) return
    await Promise.all([loadSoftSignals(true), collectRadioDataCached(), refreshExclusions()])
    if (!radioState.active) return
    const fullData = await collectRadioDataCached()
    void refreshCandidatePoolInBackground(fullData)
  } catch {}
}

export const buildRadioQueue = async (heartbeatClues: AnyListen.Music.MusicInfo[] | null): Promise<RadioBatch> => {
  const t0 = Date.now()
  const clues = heartbeatClues && heartbeatClues.length ? heartbeatClues : null
  setHeartbeatLearningContext(clues ? heartbeatContextKey(clues) : '')
  radioState.reasons = {}
  const reasons = radioState.reasons
  const keyOf = (song: AnyListen.Music.MusicInfo) =>
    `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
  // 预检云缓存先到先用（最多等 250ms，不等满）；收藏/下载排除表强制取最新，收藏或下载后立刻生效
  const [, exclusions] = await Promise.all([
    Promise.race([
      loadPreflightCloud().catch(() => {}),
      new Promise<void>((resolve) => {
        setTimeout(resolve, 250)
      }),
    ]),
    refreshExclusions().catch((): ExclusionEntry[] => []),
  ])
  // 超快通道（非心动、非主题电台）：本地候选池足够 → 不等曲库/探源/搜索，直接用池子并发预检出一批可播的歌（秒开），
  // 曲库数据、探源、反馈上云、搜索全部放后台补齐。曲风/场景/心情电台必须限定主题，不能复用混合风格的候选池
  if (!clues && !radioRuntime.themeKind) {
    let localPool = loadLocalCandidatePool(32)
    if (localPool.length < 6) {
      // 本机候选池为空/过期时用云端共享候选池兜底（另一台设备预热过 / 本机刚启动还没预热完）
      localPool = await loadCandidatePool(32).catch(() => [])
    }
    if (localPool.length >= 6) {
      const seen = new Set<string>()
      const poolSongs: AnyListen.Music.MusicInfo[] = []
      const cachedData = getCachedRadioData()
      const fastData = cachedData ?? { ...EMPTY_RADIO_DATA, exclusions }
      const hasFastData = !!cachedData
      for (const song of localPool) {
        const key = keyOf(song)
        if (seen.has(key)) continue
        if (isSingerTempMuted(song.singer)) continue
        const title = normalizeTitle(song.name ?? '', song.singer)
        // 候选池是之前预生成的，可能滞后：每次都用最新排除表核对已收藏/已下载（不依赖曲库缓存是否就绪）
        if (classifySong(title, song.singer ?? '', exclusions) !== 'none') continue
        if (hasFastData && fastData.localKeys.has(`${title}::${normalizeSingerKey(song.singer ?? '')}`)) continue
        seen.add(key)
        poolSongs.push(song)
        if (poolSongs.length >= 32) break
      }
      if (poolSongs.length >= 6) {
        // 池内已知可播（预检缓存 ok）的歌太少时，等一下云端预检缓存（另一台设备预热的结果）再排
        const luckyInPool = () => poolSongs.filter((song) => isSongPreflightOk(song.id)).length
        if (luckyInPool() < Math.min(4, poolSongs.length)) {
          await Promise.race([
            loadPreflightCloud().catch(() => {}),
            new Promise<void>((resolve) => {
              setTimeout(resolve, 900)
            }),
          ])
        }
        const poolStreams = new Map<string, AnyListen.Music.MusicInfo[]>()
        for (const song of poolSongs) {
          const style = getSongStyle(song) || 'other'
          const list = poolStreams.get(style)
          if (list) list.push(song)
          else poolStreams.set(style, [song])
        }
        const poolOrdered = Array.from(poolStreams.values())
          .map((list) => weightShuffleOrder(list, buildWeights(list, radioState.mode, fastData, reasons, [])))
          .filter((list) => list.length)
        const diversifiedPool = arrangeEnergyArc(
          mmrOrder(interleaveOrderedStreams(poolOrdered), { lambda: getAdaptiveMmrLambda() })
        )
        // 预检顺序：已知可播（预检缓存 ok）优先，其次快的平台优先，慢平台靠后，保证首曲尽快拿到链接
        const isCachedOk = (song: AnyListen.Music.MusicInfo) => isSongPreflightOk(song.id)
        const fastOrder = [...diversifiedPool].sort((a, b) => {
          const ca = isCachedOk(a) ? 1 : 0
          const cb = isCachedOk(b) ? 1 : 0
          if (ca !== cb) return cb - ca
          return getPlatformHealth(getSongPlatform(b)) - getPlatformHealth(getSongPlatform(a))
        })
        const trackerFast = createQueueTracker()
        // 预检缓存命中时是瞬时的：一次凑 4 首，开播瞬间待播就有货（缓存命不中时 5s 预算后走兜底）
        let preFast = await preflightFastBatch(fastOrder, 4, trackerFast)
        if (!preFast.accepted.length && fastOrder.length) {
          // 兜底：超时全没测出来时先用池子靠前且不违反歌手/歌名规则的歌开播（后台继续预检补队列）
          const trackerFb = createQueueTracker()
          const fb: AnyListen.Music.MusicInfo[] = []
          for (const song of fastOrder) {
            if (fb.length >= 2) break
            if (isSongPreflightCached(song.id) && !isSongPreflightOk(song.id)) continue
            if (!trackerAllows(trackerFb, song, trackerFb.nextIdx)) continue
            acceptIntoTracker(trackerFb, song, trackerFb.nextIdx)
            trackerFb.nextIdx++
            fb.push(song)
          }
          const pickedIds = new Set(fb.map((song) => song.id))
          preFast = { accepted: fb, remaining: fastOrder.filter((song) => !pickedIds.has(song.id)) }
        }
        if (preFast.accepted.length >= 1) {
          console.log('[radio] fast path from candidate pool', {
            queue: preFast.accepted.length,
            pool: poolSongs.length,
            t: Date.now() - t0,
          })
          // 后台任务（探源/反馈上云/曲库数据）统一等开播后再做，见 playRadioQueue，避免和开播抢 IPC/DB
          const usedKeysFast = new Set(preFast.accepted.map(keyOf))
          return { queue: preFast.accepted, data: fastData, usedKeys: usedKeysFast, remaining: preFast.remaining }
        }
      }
    }
  }
  // 慢路径：正常收集曲库/探源/搜索
  const syncTask = Promise.race([
    syncFeedbackWithCloud().catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 1000)
    }),
  ])
  const preflightCloudTask = Promise.race([
    loadPreflightCloud().catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 700)
    }),
  ])
  const [, data] = await Promise.all([
    loadSoftSignals(true),
    collectRadioDataCached(),
    ensureRadioSourceProbe(),
    syncTask,
    preflightCloudTask,
  ])
  // 曲库缓存可能还没到刷新时间：用刚取的排除表覆盖，保证收藏/下载与队列判定一致
  if (exclusions.length) data.exclusions = exclusions
  const t1 = Date.now()
  const queries = await buildSearchQueries(data, clues)
  console.log('[radio] queries', { queries: queries.map((q) => q.text).join(' | '), tPrep: t1 - t0, tQueries: Date.now() - t1 })
  let queryResults = await searchOnlineSongs(queries)
  let streams = collectStreamPools(queryResults, data, clues)
  const countStreams = () => streams.reduce((sum, pool) => sum + pool.songs.length, 0)
  const rawCount = () => queryResults.reduce((sum, r) => sum + r.list.length, 0)
  // 心动线索搜不到任何结果（如古典/英文曲名）时，退回常规偏好查询，保证还能生成队列
  if (!countStreams() && clues) {
    const fallbackQueries = await buildSearchQueries(data, null)
    queryResults = await searchOnlineSongs(fallbackQueries)
    streams = collectStreamPools(queryResults, data, clues)
  }
  // 曲风/场景/心情电台：第一轮歌手没搜到可用歌 → 换同一主题池里的另一批歌手再搜一次（不放宽到其他曲风）
  if (!countStreams() && !clues && radioRuntime.themeKind) {
    const retryQueries = buildThemeQueries(data)
    if (retryQueries.length) {
      for (const q of retryQueries) if (!q.isTag) rememberQuerySinger(q.text)
      queryResults = await searchOnlineSongs(retryQueries)
      streams = collectStreamPools(queryResults, data, clues)
    }
  }
  // 平台过滤后没歌了（小众查询）→ 放开平台限制兜底
  if (!countStreams() && rawCount()) {
    streams = collectStreamPools(queryResults, data, clues, false)
  }
  // 最后兜底：心动过滤也放开，避免空队列
  if (!countStreams() && rawCount()) {
    streams = collectStreamPools(queryResults, data, null, false)
  }
  console.log('[radio] search done', {
    raw: rawCount(),
    usable: countStreams(),
    streams: streams.length,
    tSearch: Date.now() - t1,
  })

  // 每路内部按权重随机排序，再按路轮流交错（流行→国风→粤语→英文→…循环）保证曲风混合
  const orderedStreams = streams
    .map((pool) => weightShuffleOrder(pool.songs, buildWeights(pool.songs, radioState.mode, data, reasons, clues ?? [])))
    .filter((list) => list.length)
  const interleaved = interleaveOrderedStreams(orderedStreams)
  if (clues) {
    const percents: number[] = []
    for (const pool of streams) {
      for (const song of pool.songs) {
        const reason = reasons[song.id]
        if (reason?.kind === 'heartbeatMatch') percents.push(reason.num ?? 0)
      }
    }
    if (percents.length) {
      const sum = percents.reduce((a, b) => a + b, 0)
      console.log('[radio] heartbeat match', {
        candidates: percents.length,
        avg: Math.round(sum / percents.length),
        min: Math.min(...percents),
        max: Math.max(...percents),
        streams: streams.map((pool) => `${pool.style}:${pool.songs.length}`).join(', '),
      })
    }
  }
  // 候选预生成池（上次剩下的好候选 / 云端共享池）：非心动/非主题电台优先复用，几乎瞬时出歌
  let combined = interleaved
  if (!clues && !radioRuntime.themeKind && interleaved.length) {
    const pooled = await loadCandidatePool(24).catch(() => [] as AnyListen.Music.MusicInfo[])
    if (pooled.length) {
      const seenKeys = new Set(interleaved.map(keyOf))
      const fresh = pooled.filter((song) => {
        if (seenKeys.has(keyOf(song))) return false
        const title = normalizeTitle(song.name ?? '', song.singer)
        if (data.localKeys.has(`${title}::${normalizeSingerKey(song.singer ?? '')}`)) return false
        if (classifySong(title, song.singer ?? '', data.exclusions) !== 'none') return false
        return true
      })
      if (fresh.length) {
        const poolStreams = new Map<string, AnyListen.Music.MusicInfo[]>()
        for (const song of fresh) {
          const style = getSongStyle(song) || 'other'
          const list = poolStreams.get(style)
          if (list) list.push(song)
          else poolStreams.set(style, [song])
        }
        const poolOrdered = Array.from(poolStreams.values())
          .map((list) => weightShuffleOrder(list, buildWeights(list, radioState.mode, data, reasons, [])))
          .filter((list) => list.length)
        const merged = [...interleaveOrderedStreams(poolOrdered), ...interleaved]
        const dedup: AnyListen.Music.MusicInfo[] = []
        const seen = new Set<string>()
        for (const song of merged) {
          const key = keyOf(song)
          if (seen.has(key)) continue
          seen.add(key)
          dedup.push(song)
        }
        combined = dedup
        console.log(`[radio] candidate pool reused ${fresh.length}`)
      }
    }
  }
  // 特征向量 MMR 多样性重排：避免同歌手 / 同流派 / 同名版本扎堆
  const mmrOrdered = mmrOrder(combined, { lambda: getAdaptiveMmrLambda() })
  // 个人电台：按能量曲线重新编排一批队列（高能开场 → 中段平缓 → 收尾上扬）
  const diversified = !clues && !radioRuntime.themeKind ? arrangeEnergyArc(mmrOrdered) : mmrOrdered
  // 已知可播（预检缓存 ok）的歌排前（稳定排序，组内顺序不变）：秒答复用，缩短凑够首批的等待
  const isPreflightOk = (song: AnyListen.Music.MusicInfo) => isSongPreflightOk(song.id)
  const preflightOrder = diversified.some(isPreflightOk)
    ? [...diversified].sort((a, b) => Number(isPreflightOk(b)) - Number(isPreflightOk(a)))
    : diversified
  // 边播边补：先预检 3 首（验证过能播）就开播，其余候选在后台继续预检补进队列，进电台等待大幅缩短
  const INITIAL_PREFLIGHT = 3
  const tracker = createQueueTracker()
  const pre = await preflightPlayableBatch(preflightOrder, INITIAL_PREFLIGHT, tracker)
  let batch = pre.accepted
  let remaining = preflightOrder.slice(pre.consumed)
  if (!batch.length && preflightOrder.length) {
    // 兜底也要遵守歌手/歌名规则，避免连着同一个歌手
    const trackerFb = createQueueTracker()
    for (const song of preflightOrder) {
      if (batch.length >= INITIAL_PREFLIGHT) break
      if (isSongPreflightCached(song.id) && !isSongPreflightOk(song.id)) continue
      if (!trackerAllows(trackerFb, song, trackerFb.nextIdx)) continue
      acceptIntoTracker(trackerFb, song, trackerFb.nextIdx)
      trackerFb.nextIdx++
      batch.push(song)
    }
    const pickedIds = new Set(batch.map((song) => song.id))
    remaining = preflightOrder.filter((song) => !pickedIds.has(song.id))
  }
  if (remaining.length && !clues && !radioRuntime.themeKind) saveCandidatePool(remaining)
  const usedKeys = new Set(
    batch.map((m) => `${normalizeTitle(m.name ?? '', m.singer)}::${normalizeSingerKey(m.singer ?? '')}`)
  )
  return { queue: batch, data, usedKeys, remaining }
}

export const isRadioPlayStale = (buildSeq: number, startSeq: number) => {
  const stale = buildSeq !== radioRuntime.radioBuildSeq || !radioState.active || getListPlaySeq() !== startSeq
  if (stale) {
    console.log('[radio] stale abort', { buildSeq, radioBuildSeq: radioRuntime.radioBuildSeq, active: radioState.active, startSeq, seq: getListPlaySeq() })
  }
  return stale
}

/** 边播边补：把剩余候选在后台继续预检并按规则补进队列（不阻塞首曲播放） */
// 电台入队统一入口：不等 IPC ack 阻塞（remoteQueuePlayer 是串行队列，偶尔一次调用很慢会把
// 后续入队全堵住；实测 addPlayListMusic 卡过 70s）——最多等 2.5s，队列变更以服务端广播回显落地
export const radioAppendPendingIds = new Set<string>()
export const appendRadioSongs = async (
  listId: string,
  songs: AnyListen.Music.MusicInfo[],
  reasons?: Record<string, RadioReason>,
  label = 'replenish'
): Promise<number> => {
  let added = 0
  await withRadioAppendLock(async () => {
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const latestExclusions = await refreshExclusions(5000).catch(() => getLatestExclusions())
    const fresh = songs.filter((song) => {
      if (radioAppendPendingIds.has(song.id) || isSingerTempMuted(song.singer)) return false
      const title = normalizeTitle(song.name ?? '', song.singer)
      return classifySong(title, song.singer ?? '', latestExclusions) === 'none'
    })
    if (!fresh.length) return
    const finalBatch = filterAppendable(fresh)
    if (!finalBatch.length) return
    for (const song of finalBatch) radioAppendPendingIds.add(song.id)
    const newItems = createPlayMusicInfoList({
      musicInfos: finalBatch,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
    })
    added = finalBatch.length
    if (reasons) {
      for (const song of finalBatch) {
        const reason = reasons[song.id]
        if (reason) radioState.reasons[song.id] = reason
      }
    }
    const task = addPlayListMusic({ musics: newItems, pos: playerState.playList.length }).catch(() => {})
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        setTimeout(resolve, 2500)
      }),
    ])
    console.log(`[radio] ${label} appended ${finalBatch.length}`)
  })
  if (added) void prefetchUpcomingRadioAudio()
  return added
}

export const fillRadioQueueBackground = async (
  listId: string,
  data: RadioData,
  remainder: AnyListen.Music.MusicInfo[],
  want: number
): Promise<void> => {
  if (want <= 0 || !remainder.length) return
  setRadioBuffering(true)
  try {
    // 分轮边预检边入队：每通过 ≤3 首立即追加（不等整批），待播实时增长
    let remaining = remainder
    let appended = 0
    for (let round = 0; round < 5 && appended < want && remaining.length; round++) {
      if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
      const tracker = createQueueTracker(playerState.playList)
      const pre = await preflightPlayableBatch(remaining, Math.min(3, want - appended), tracker)
      remaining = pre.consumed >= remaining.length ? [] : remaining.slice(Math.max(pre.consumed, 1))
      if (!pre.accepted.length) {
        if (!pre.consumed) break
        continue
      }
      appended += await appendRadioSongs(listId, pre.accepted, undefined, 'backfill')
    }
  } catch (err) {
    console.warn('[radio] backfill failed', err)
  } finally {
    setRadioBuffering(false)
  }
}

// 首首秒开：把后面最多 2 首在线歌的音频提前拉一遍，让 VPS 代理把整首歌写进缓存，切歌时毫秒级响应
export let prefetchedItemIds = new Set<string>()
// 预取串行队列：一次只拉一首（并发下载会挤占取链通道，导致前台切歌解析 URL 变慢）
export const prefetchQueue: AnyListen.Music.MusicInfo[] = []
export let prefetchRunning = false
export const runPrefetchQueue = async () => {
  if (prefetchRunning) return
  prefetchRunning = true
  try {
    while (prefetchQueue.length) {
      const info = prefetchQueue.shift()!
      try {
        const { url } = await getMusicUrl({ musicInfo: info }).catch(() => ({ url: '' }))
        if (!url) continue
        const finalUrl = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
        const res = await fetch(finalUrl)
        if (res.ok) await res.arrayBuffer().catch(() => {})
      } catch {}
    }
  } finally {
    prefetchRunning = false
  }
}
export const prefetchUpcomingRadioAudio = async () => {
  try {
    const list = playerState.playList
    const curItemId = playerState.playMusicInfo?.itemId
    if (!curItemId) return
    const idx = list.findIndex((m) => m.itemId === curItemId)
    if (idx < 0) return
    // 省流量模式不预取；蜂窝网络只预取下一首（WIFI 预取后 2 首）
    const conn = (navigator as unknown as { connection?: { type?: string; saveData?: boolean } }).connection
    if (conn?.saveData) return
    const maxAhead = conn?.type === 'cellular' ? 1 : 2
    if (prefetchedItemIds.size > 24) prefetchedItemIds = new Set()
    let started = 0
    for (let i = idx + 1; i < list.length && started < maxAhead; i++) {
      const next = list[i]
      if (!next || next.playLater) continue
      const info = next.musicInfo
      if (info.isLocal) continue
      if (prefetchedItemIds.has(next.itemId)) continue
      prefetchedItemIds.add(next.itemId)
      started++
      prefetchQueue.push(info)
    }
    if (prefetchQueue.length) void runPrefetchQueue()
  } catch {}
}

export const playRadioQueue = async (): Promise<boolean> => {
  const buildSeq = ++radioRuntime.radioBuildSeq
  const startSeq = getListPlaySeq()
  const { queue, data, usedKeys, remaining } = await buildRadioQueue(radioRuntime.heartbeatMode ? getActiveHeartbeatClues() : null)
  console.log('[radio] build done', { queue: queue.length, buildSeq, radioBuildSeq: radioRuntime.radioBuildSeq, active: radioState.active, startSeq, seq: getListPlaySeq() })
  // 构建期间用户可能已点了别的歌/切换了列表（电台已被置为未激活）或又发起了新的电台构建，此时放弃本次结果
  if (isRadioPlayStale(buildSeq, startSeq)) return false
  if (!queue.length) {
    showNotify('没有可播放的歌曲')
    return false
  }
  if (getPlayMethod() !== 'listLoop') await updateSetting({ 'player.togglePlayMethod': 'listLoop' })
  if (isRadioPlayStale(buildSeq, startSeq)) return false
  radioRuntime.radioSessionId++
  const listId = `radio_${Date.now()}_${radioRuntime.radioSessionId}`
  const tPlay = Date.now()
  await playList(listId, queue, 0, true)
  saveRadioQueueHistory(queue)
  console.log('[radio] playList resolved ms', Date.now() - tPlay)
  window.setTimeout(() => {
    void ensureRadioSourceProbe()
    void syncFeedbackWithCloud()
    void refreshRadioDataAfterPlayback()
  }, 3000)
  // 心动模式/主题电台不允许通用探索池灌入（会带来与线索/主题无关的歌）
  if (!radioRuntime.heartbeatMode && !radioRuntime.themeKind) {
    void appendExplorationSongs(listId, data, usedKeys, queue.length < 5 ? 0 : Math.max(2, Math.round(queue.length * 0.25)))
  }
  if (remaining?.length) {
    void fillRadioQueueBackground(listId, data, remaining, Math.max(0, (radioRuntime.themeKind ? 12 : 10) - queue.length))
  }
  return true
}


export const REPLENISH_THRESHOLD = 6
export const REPLENISH_BATCH_MAX = 10

// 后台补货/预检进行中计数（UI 显示「补货中…」）
export let radioBufferingCount = 0
export const setRadioBuffering = (on: boolean) => {
  radioBufferingCount = Math.max(0, radioBufferingCount + (on ? 1 : -1))
  radioState.buffering = radioBufferingCount > 0
}
export let feedbackHintTimer: number | null = null
/** 听歌反馈提示（完整听完/快跳后短暂展示 4 秒） */
export const showRadioFeedbackHint = (text: string) => {
  radioState.feedbackHint = text
  if (feedbackHintTimer != null) window.clearTimeout(feedbackHintTimer)
  feedbackHintTimer = window.setTimeout(() => {
    feedbackHintTimer = null
    radioState.feedbackHint = ''
  }, 4000)
}

// 电台历史（最近 10 次生成的队列，供回看）
export const RADIO_HISTORY_KEY = 'radioQueueHistory'
export interface RadioHistoryEntry {
  at: number
  songs: Array<{ id: string; name: string; singer: string }>
}
export const getRadioQueueHistory = (): RadioHistoryEntry[] => {
  try {
    const raw = localStorage.getItem(RADIO_HISTORY_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(data) ? (data as RadioHistoryEntry[]) : []
  } catch {
    return []
  }
}
export const saveRadioQueueHistory = (songs: AnyListen.Music.MusicInfo[]) => {
  try {
    const entry: RadioHistoryEntry = {
      at: Date.now(),
      songs: songs.slice(0, 12).map((m) => ({ id: m.id, name: m.name ?? '', singer: m.singer ?? '' })),
    }
    const next = [entry, ...getRadioQueueHistory()].slice(0, 10)
    localStorage.setItem(RADIO_HISTORY_KEY, JSON.stringify(next))
  } catch {}
}

/** 手动「多来几首」：立即触发一轮补给（队列还很足也可以补） */
export const requestMoreRadioSongs = async () => {
  if (!radioState.active || radioState.building || radioRuntime.replenishing) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  void replenishRadioQueue(listId)
}

export const checkReplenishRadioQueue = () => {
  if (!radioState.active || radioRuntime.replenishing || radioState.building) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  const remaining = playerState.playList.length - 1 - playerState.playInfo.index
  // 主题电台（曲风/场景/心情）多补一些：队列更厚，每轮关键词/歌手轮换也能更快铺开
  const threshold = radioRuntime.themeKind ? 9 : REPLENISH_THRESHOLD
  if (remaining > threshold) return
  void replenishRadioQueue(listId)
}

export const replenishRadioQueue = async (listId: string) => {
  if (radioRuntime.replenishing) return
  radioRuntime.replenishing = true
  setRadioBuffering(true)
  let appended = 0
  try {
    const [, , , exclusions] = await Promise.all([
      loadSoftSignals(true),
      collectRadioDataCached(),
      ensureRadioSourceProbe(),
      refreshExclusions().catch((): ExclusionEntry[] => []),
    ])
    const data = await collectRadioDataCached()
    if (exclusions.length) data.exclusions = exclusions
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    // 缓冲优先：候选池里已预检可播的歌立即入队（秒补），不够再走搜索（主题电台不用混合风格池）
    if (!radioRuntime.heartbeatMode && !radioRuntime.themeKind) {
      const poolCandidates = await loadCandidatePool(48).catch(() => [] as AnyListen.Music.MusicInfo[])
      if (poolCandidates.length) {
        const ready = poolCandidates.filter((song) => {
          const title = normalizeTitle(song.name ?? '', song.singer)
          if (data.localKeys.has(`${title}::${normalizeSingerKey(song.singer ?? '')}`)) return false
          if (classifySong(title, song.singer ?? '', data.exclusions) !== 'none') return false
          return isSongPreflightOk(song.id)
        })
        if (ready.length) {
          const poolReasons: Record<string, RadioReason> = {}
          for (const song of ready) poolReasons[song.id] = { kind: 'fallback' }
          appended += await appendRadioSongs(listId, ready.slice(0, 6), poolReasons, 'replenish(pool)')
        }
      }
      if (appended >= 6) return
    }
    const activeClues = radioRuntime.heartbeatMode ? getActiveHeartbeatClues() : null
    const queries = await buildSearchQueries(data, activeClues)
    const queryResults = await searchOnlineSongs(queries)
    let streams = collectStreamPools(queryResults, data, activeClues)
    const countStreams = () => streams.reduce((sum, pool) => sum + pool.songs.length, 0)
    if (!countStreams() && queryResults.some((r) => r.list.length)) {
      streams = collectStreamPools(queryResults, data, activeClues, false)
    }
    if (!countStreams()) return
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const batchReasons: Record<string, RadioReason> = {}
    const orderedStreams = streams
      .map((pool) =>
        weightShuffleOrder(
          pool.songs,
          buildWeights(pool.songs, radioState.mode, data, batchReasons, activeClues ?? [])
        )
      )
      .filter((list) => list.length)
    const interleaved = mmrOrder(interleaveOrderedStreams(orderedStreams), { lambda: getAdaptiveMmrLambda() })
    // 边预检边入队：每通过 3 首立即追加到待播（不等凑满），待播实时增长、不断流
    const batchMax = radioRuntime.themeKind ? 12 : REPLENISH_BATCH_MAX
    let remaining = interleaved
    for (let round = 0; round < 4 && appended < batchMax && remaining.length; round++) {
      if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
      const tracker = createQueueTracker(playerState.playList)
      const pre = await preflightPlayableBatch(remaining, 3, tracker)
      const nextOffset = Math.max(pre.consumed, pre.accepted.length ? 1 : 1)
      remaining = nextOffset >= remaining.length ? [] : remaining.slice(nextOffset)
      if (!pre.accepted.length) {
        if (!pre.consumed) break
        continue
      }
      appended += await appendRadioSongs(listId, pre.accepted, batchReasons, 'replenish')
    }
    if (appended > 0 && !radioRuntime.heartbeatMode && !radioRuntime.themeKind) {
      void appendExplorationSongs(listId, data, new Set<string>(), appended < 5 ? 0 : Math.max(2, Math.round(appended * 0.25)))
    }
  } catch (err) {
    console.warn('[radio] replenish failed', err)
  } finally {
    radioRuntime.replenishing = false
    setRadioBuffering(false)
  }
  // 这一轮补完队列仍偏低（用户还在连切）：立刻再补一轮（上一轮没补到歌则不追，避免空转）
  if (appended > 0) checkReplenishRadioQueue()
}

