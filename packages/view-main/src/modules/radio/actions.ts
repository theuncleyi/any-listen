import { LIST_IDS } from '@any-listen/common/constants'
import { createPlayMusicInfoList } from '@any-listen/common/tools'

import { showNotify } from '@/components/apis/notify'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { addPlayListMusic } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'
import { search } from '@/modules/resource/search/music/actions'
import { i18n } from '@/plugins/i18n'
import { primeAudioElement } from '@/plugins/player'
import { getExtensionConfigValues } from '@/shared/ipc/extension'

import { getAdaptiveMmrLambda, syncFeedbackWithCloud } from './feedback'
import { startRadio } from './lifecycle'
import { loadCandidatePool, loadLocalCandidatePool, saveCandidatePool } from './candidatePool'
import { ensureRadioSourceProbe } from './platformHealth'
import {
  isSongPreflightCached,
  isSongPreflightOk,
  loadPreflightCloud,
  preflightMusicUrl,
  warmPoolPreflight,
} from './preflight'
import { collectStreamPools, playRadioQueue } from './queue'
import {
  inferStyleFromSinger,
  interleaveOrderedStreams,
  normalizeSingerKey,
  normalizeSingerParts,
  normalizeTitle,
  pickRandom,
  weightShuffleOrder,
} from './queueRules'
import { classifySong, collectRadioDataCached, refreshExclusions, type ExclusionEntry } from './radioData'
import { getActiveHeartbeatClues, radioRuntime, syncHeartbeatState } from './runtime'
import { mmrOrder } from './similarity'
import {
  getRadioMusicSearchSources,
  isUsableOnlineSong,
  SEARCH_TASK_WAIT,
  searchOnlineSongs,
  waitWithFallback,
} from './songSearch'
import { radioState } from './state.svelte'
import {
  applyFolderStyleOverridesFromCloud,
  buildSearchQueries,
  computeTasteStyleWeights,
  detectSongLang,
  getSongLang,
  inferStyleFromFolder,
  resolveClueFolder,
} from './tasteQueries'
import { buildWeights } from './weights'
export {
  closeRadioPage,
  exitHeartbeatMode,
  exitRadio,
  exitThemeRadio,
  openRadioPage,
  refreshRadioQueue,
  resetRadioRuntimeHeartbeat,
  setRadioMode,
  startRadio,
} from './lifecycle'
export {
  applySkipPrompt,
  dislikeRadioMusic,
  dismissSkipPrompt,
  onRadioFastSkip,
  undoDislike,
  type RadioDislikeOptions,
} from './dislike'
export { inferStyleFromSinger }
export { getFolderStyleOverrides, setFolderStyleOverrides } from './tasteQueries'
export {
  checkReplenishRadioQueue,
  getRadioQueueHistory,
  prefetchUpcomingRadioAudio,
  requestMoreRadioSongs,
  showRadioFeedbackHint,
  type RadioHistoryEntry,
} from './queue'

export interface TasteSnapshot {
  styles: Array<{ key: string; share: number }>
  topSingers: Array<{ name: string; count: number }>
}
/** 口味画像快照：曲风占比 + 常听歌手（口味画像弹窗用） */
export const getTasteSnapshot = async (): Promise<TasteSnapshot> => {
  try {
    const data = await collectRadioDataCached()
    const weights = computeTasteStyleWeights(data)
    const styles = Array.from(weights.entries())
      .map(([key, share]) => ({ key, share: Math.round(share * 100) }))
      .sort((a, b) => b.share - a.share)
    const topSingers = data.statsSingers.slice(0, 8).map((entry) => ({ name: entry.name, count: entry.count }))
    return { styles, topSingers }
  } catch {
    return { styles: [], topSingers: [] }
  }
}

// ---- 心动自动多线索：从收藏里找语种/曲风相近的歌自动补充为附加线索 ----
const HEARTBEAT_AUTO_CLUES_KEY = 'radioHeartbeatAutoClues'
export const isHeartbeatAutoCluesEnabled = (): boolean => {
  try {
    return localStorage.getItem(HEARTBEAT_AUTO_CLUES_KEY) !== '0'
  } catch {
    return true
  }
}
export const setHeartbeatAutoCluesEnabled = (enabled: boolean) => {
  try {
    localStorage.setItem(HEARTBEAT_AUTO_CLUES_KEY, enabled ? '1' : '0')
  } catch {}
}
const pickAutoHeartbeatClueSongs = async (primary: AnyListen.Music.MusicInfo): Promise<AnyListen.Music.MusicInfo[]> => {
  try {
    const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
    if (loveSongs.length < 2) return []
    // 用带文件夹信息的曲库数据给线索做画像（本地歌的文件夹就是用户自己分的曲风）
    const data = await collectRadioDataCached().catch(() => null)
    const folderMap = data?.folderMap ?? new Map<string, string>()
    const primaryFolder = folderMap.get(primary.id) ?? (data ? resolveClueFolder(primary, folderMap, data.allSongs) : '')
    const primaryStyle =
      inferStyleFromSinger(primary.singer) ||
      inferStyleFromFolder(primaryFolder) ||
      (detectSongLang(primary) === 'en' ? 'western' : '')
    const primaryLang = getSongLang(primary, primaryStyle)
    const primaryTitle = normalizeTitle(primary.name ?? '', primary.singer ?? '')
    const primarySingers = normalizeSingerParts(primary.singer ?? '')
    const scored: Array<{ song: AnyListen.Music.MusicInfo; score: number }> = []
    for (const song of loveSongs) {
      if (!song || song.id === primary.id) continue
      const title = normalizeTitle(song.name ?? '', song.singer ?? '')
      if (title && title === primaryTitle) continue
      const singers = normalizeSingerParts(song.singer ?? '')
      if (singers.some((s) => primarySingers.includes(s))) continue
      const songFolder = folderMap.get(song.id) ?? ''
      const style = inferStyleFromSinger(song.singer) || inferStyleFromFolder(songFolder)
      const styleMatch = !!primaryStyle && style === primaryStyle
      const sameFolder = !!primaryFolder && songFolder === primaryFolder
      // 只自动补风格相同或同文件夹的收藏；只按「都是中文歌」凑数会塞进风格无关的线索，
      // 它们的查询和匹配分会反过来主导整个心动模式（选了古风却全推流行）
      if (!styleMatch && !sameFolder) continue
      const lang = getSongLang(song, style)
      const langMatch = primaryLang !== 'unknown' && lang === primaryLang
      const cnMatch = (primaryLang === 'zh' || primaryLang === 'yue') && (lang === 'zh' || lang === 'yue')
      const score = (styleMatch ? 2 : 0) + (sameFolder ? 2 : 0) + (langMatch || cnMatch ? 1 : 0)
      scored.push({ song, score })
    }
    if (!scored.length) return []
    scored.sort((a, b) => b.score - a.score)
    return pickRandom(
      scored.slice(0, 8).map((entry) => entry.song),
      2
    )
  } catch {
    return []
  }
}

/**
 * 心动模式：以一首歌为线索进专属页面，推荐与它风格很像的歌
 * 不传 song 时从收藏里随机挑一首；收藏为空则用当前播放的歌
 */
export const startHeartbeatRadio = async (song?: AnyListen.Music.MusicInfo) => {
  // 这个函数先 await 收藏列表再调 startRadio，手势栈会丢失，所以先在这里同步激活音频元素
  primeAudioElement()
  let clue = song
  if (!clue) {
    const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
    if (loveSongs.length) clue = loveSongs[Math.floor(Math.random() * loveSongs.length)]
  }
  if (!clue) clue = playerState.playMusicInfo?.musicInfo
  if (!clue) {
    showNotify(i18n.t('radio__heartbeat_empty'))
    return
  }
  const autoSongs = isHeartbeatAutoCluesEnabled() ? await pickAutoHeartbeatClueSongs(clue) : []
  if (autoSongs.length) {
    console.log('[radio] heartbeat auto clues', { primary: clue.name, extra: autoSongs.map((s) => `${s.name}-${s.singer}`).join(', ') })
  }
  await startRadio({ heartbeat: true, heartbeatSong: clue, heartbeatSongs: autoSongs })
}

/** 心动多线索：把歌曲加入心动线索（未在心动模式则直接以它为线索开启），重新生成一波更贴合的推荐 */
export const addHeartbeatClues = async (songs: AnyListen.Music.MusicInfo[]) => {
  const valid = songs.filter((song) => !!song && !!song.id)
  if (!valid.length) return
  if (!radioState.active || !radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) {
    await startRadio({ heartbeat: true, heartbeatSong: valid[0], heartbeatSongs: valid.slice(1) })
    return
  }
  const existingIds = new Set(getActiveHeartbeatClues().map((clue) => clue.id))
  const next = [...radioRuntime.heartbeatExtraClues]
  let added = 0
  for (const song of valid) {
    if (existingIds.has(song.id)) continue
    if (next.length >= 4) break
    next.push(song)
    existingIds.add(song.id)
    added++
  }
  if (!added) return
  radioRuntime.heartbeatExtraClues = next
  syncHeartbeatState()
  showNotify(i18n.t('radio__heartbeat_clue_added'), 2)
  if (!radioState.active) return
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

/** 待播加歌：搜索在线歌曲供加入队列（支持分页加载更多） */
export const searchRadioAddCandidates = async (text: string, page = 1): Promise<AnyListen.Music.MusicInfo[]> => {
  const query = text.trim()
  if (!query) return []
  const sources = getRadioMusicSearchSources()
  if (!sources.length) return []
  const source = sources[0]!
  const list = await waitWithFallback(
    (async () => {
      const { promise } = search(source.extensionId, source.id, query, '', page, 30)
      const res = await promise
      return (res.list ?? []).filter(isUsableOnlineSong) as AnyListen.Music.MusicInfo[]
    })(),
    SEARCH_TASK_WAIT,
    [] as AnyListen.Music.MusicInfo[]
  )
  const seen = new Set<string>()
  const out: AnyListen.Music.MusicInfo[] = []
  for (const item of list) {
    if (!item?.name) continue
    const key = `${normalizeTitle(item.name, item.singer)}::${normalizeSingerKey(item.singer ?? '')}`
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

const applyHeartbeatClues = async (clues: AnyListen.Music.MusicInfo[]) => {
  if (!clues.length) return
  radioRuntime.heartbeatSongClue = clues[0] ?? null
  radioRuntime.heartbeatExtraClues = clues.slice(1, 5)
  syncHeartbeatState()
  if (!radioState.active) return
  radioState.building = true
  try {
    await playRadioQueue()
  } finally {
    radioState.building = false
  }
}

export const removeHeartbeatClue = async (songId: string) => {
  if (!radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) return
  const all = getActiveHeartbeatClues()
  if (all.length <= 1) {
    showNotify(i18n.t('radio__heartbeat_keep_one'), 2)
    return
  }
  await applyHeartbeatClues(all.filter((clue) => clue.id !== songId))
}

export const setHeartbeatPrimaryClue = async (songId: string) => {
  if (!radioRuntime.heartbeatMode || !radioRuntime.heartbeatSongClue) return
  const all = getActiveHeartbeatClues()
  const target = all.find((clue) => clue.id === songId)
  if (!target || target.id === radioRuntime.heartbeatSongClue.id) return
  await applyHeartbeatClues([target, ...all.filter((clue) => clue.id !== songId)])
}

export const cycleHeartbeatClueWeight = (songId: string) => {
  const current = radioState.heartbeatClueWeights[songId] ?? 1
  const next = current >= 1.5 ? 0.5 : current >= 0.9 ? 2 : 1
  radioState.heartbeatClueWeights = { ...radioState.heartbeatClueWeights, [songId]: next }
}

export const addHeartbeatCluesFromFavorites = async (count = 2) => {
  const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
  const existing = new Set(getActiveHeartbeatClues().map((clue) => clue.id))
  const candidates = loveSongs.filter((song) => !existing.has(song.id))
  if (!candidates.length) {
    showNotify(i18n.t('radio__heartbeat_no_fav'), 2)
    return
  }
  await addHeartbeatClues(pickRandom(candidates, count))
}

/** App 启动/定时后台预热：候选池刷新 + 预检缓存 + 源探活 + 反馈云端合并，让点电台走快速通道秒开 */
let radioWarming = false
let lastRadioWarmAt = 0
export const warmupRadio = async () => {
  try {
    if (radioWarming) return
    if (radioState.active || radioState.building) return
    void loadCandidatePool(40)
    await Promise.all([syncFeedbackWithCloud(), loadPreflightCloud()])
    // 文件夹曲风标注（本地曲库工具里保存的）从云端同步到本机缓存
    void (async () => {
      try {
        const cfg = (await getExtensionConfigValues('musicfree-source-loader', ['radioFolderStyles'])) as {
          radioFolderStyles?: Record<string, string>
        }
        if (cfg.radioFolderStyles && typeof cfg.radioFolderStyles === 'object' && Object.keys(cfg.radioFolderStyles).length) {
          applyFolderStyleOverridesFromCloud(cfg.radioFolderStyles)
        }
      } catch {}
    })()
    // 后台标签页不做重活（搜索/预检），避免手机端浪费流量电量
    if (typeof document !== 'undefined' && document.hidden) return
    if (Date.now() - lastRadioWarmAt < 8 * 60 * 1000) return
    radioWarming = true
    lastRadioWarmAt = Date.now()
    try {
      // 探活先就绪（本机缓存/服务端共享）：探活缺失时平台过滤失效，不可播的源
      // （如 streetvoice）会灌满候选池 → 预检全失败 → 快速通道又退化成没歌。
      // 预热在后台，最多等 9 秒（ensure 内部最多阻塞 8s）
      await Promise.race([
        ensureRadioSourceProbe(),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 9000)
        }),
      ])
      const now = Date.now()
      const cachedPool = loadLocalCandidatePool(32)
      let cachedOk = 0
      for (const song of cachedPool) {
        if (isSongPreflightOk(song.id)) cachedOk++
      }
      const rawPoolCount = (() => {
        try {
          const payload = JSON.parse(localStorage.getItem('radioCandidatePool') ?? '{}') as { songs?: unknown[] }
          return Array.isArray(payload.songs) ? payload.songs.length : 0
        } catch {
          return 0
        }
      })()
      const poolAgeMs = (() => {
        try {
          const payload = JSON.parse(localStorage.getItem('radioCandidatePool') ?? '{}') as { at?: number }
          return typeof payload.at === 'number' ? now - payload.at : Infinity
        } catch {
          return Infinity
        }
      })()
      if (cachedPool.length >= 6 && cachedOk >= 6 && poolAgeMs < 20 * 60 * 1000) {
        // 池子新鲜且已有足够可播缓存：不重建（重建会把已预检好的歌全换成没预检的新歌，
        // 快速通道随即失效），只剔掉最新收藏/下载排除的歌并给没预检过的池内歌曲补齐预检
        const exclusions = await refreshExclusions().catch((): ExclusionEntry[] => [])
        const cleanPool = exclusions.length
          ? cachedPool.filter((song) => {
              const title = normalizeTitle(song.name ?? '', song.singer)
              return classifySong(title, song.singer ?? '', exclusions) === 'none'
            })
          : cachedPool
        if (cleanPool.length >= 6) {
          if (cleanPool.length !== rawPoolCount) {
            // 探活过滤把不可播平台的歌剔掉了 / 最新收藏下载的歌被剔除：把干净的池写回去（本地+云端）
            saveCandidatePool(cleanPool)
          }
          const missing = cleanPool.filter((song) => !isSongPreflightCached(song.id))
          if (missing.length) await warmPoolPreflight(missing.slice(0, 12))
          console.log('[radio] warmup kept pool', cleanPool.length, 'ok', cachedOk)
          return
        }
      }
      const data = await collectRadioDataCached()
      const exclusions = await refreshExclusions().catch((): ExclusionEntry[] => [])
      if (exclusions.length) data.exclusions = exclusions
      if (radioState.active || radioState.building) return
      const queries = await buildSearchQueries(data, null)
      const results = await searchOnlineSongs(queries)
      if (radioState.active || radioState.building) return
      let streams = collectStreamPools(results, data, null)
      let usable = streams.reduce((sum, pool) => sum + pool.songs.length, 0)
      if (!usable && results.some((r) => r.list.length)) {
        streams = collectStreamPools(results, data, null, false)
        usable = streams.reduce((sum, pool) => sum + pool.songs.length, 0)
      }
      if (!usable) return
      const ordered = interleaveOrderedStreams(
        streams
          .map((pool) => weightShuffleOrder(pool.songs, buildWeights(pool.songs, radioState.mode, data, undefined, [])))
          .filter((list) => list.length)
      )
      if (!ordered.length) return
      const diversified = mmrOrder(ordered, { lambda: getAdaptiveMmrLambda() })
      saveCandidatePool(diversified)
      console.log('[radio] warmup pool ready', diversified.length)
      // 预检前 16 首并回写预检缓存（上云跨设备共享），点电台时快速通道直接命中已可播的歌
      await warmPoolPreflight(diversified.slice(0, 16))
    } finally {
      radioWarming = false
    }
  } catch (err) {
    console.warn('[radio] warmup failed', err)
  }
}

/** 待播加歌：预检可播后加入当前电台队列末尾 */
export const addUpcomingRadioSong = async (song: AnyListen.Music.MusicInfo): Promise<boolean> => {
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return false
  const ok = await preflightMusicUrl(song)
  if (!ok) {
    showNotify(i18n.t('radio__add_failed'), 2)
    return false
  }
  if (String(playerState.playInfo.listId ?? '') !== listId) return false
  const newItems = createPlayMusicInfoList({
    musicInfos: [song],
    listId,
    source: playerState.playInfo.source,
    playLater: false,
  })
  await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
  return true
}
