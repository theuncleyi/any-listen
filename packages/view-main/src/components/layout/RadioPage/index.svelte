<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import QueuePanel from './QueuePanel.svelte'
  import { showNotify } from '@/components/apis/notify'
  import showDiagnosticsModal from '@/components/apis/diagnosticsModal'
  import showTasteProfileModal from '@/components/apis/tasteProfileModal'
  import { lyricLines } from '@/modules/lyric/reactive.svelte'
  import { seekTo, skipNext, skipPrev, togglePlay } from '@/modules/player/actions'
  import { musicInfo, playInfo, playList, playMusicInfo, playing, progress } from '@/modules/player/reactive.svelte'
  import { clipboardWriteText } from '@/shared/ipc/app'
  import { buildUrl } from '@any-listen/web'
  import { appState } from '@/modules/app/store/state'
  import {
    clearSingerCoPenalty,
    clearStyleDislikes,
    getWeeklyReport,
    type WeeklyReport,
  } from '@/modules/radio/feedback'
  import { extractAmbientColors } from '@/modules/radio/ambient'
  import { RADIO_SCENES, startSceneRadio } from '@/modules/radio/scenes'
  import { RADIO_STYLES, startStyleRadio } from '@/modules/radio/styles'
  import { RADIO_MOODS, startMoodRadio } from '@/modules/radio/moods'
  import { getMoodLabel, getSceneLabel, getStyleLabel, type RadioThemeKind } from '@/modules/radio/themes'
  import { getExtensionConfigValues } from '@/shared/ipc/extension'
  import { getSongPlatform, runSourceProbeNow } from '@/modules/radio/platformHealth'
  import { getCurrentTime, getDuration, getSrc } from '@/plugins/player'
  import { clearOfflineTracks, hasOfflineTrack, listOfflineTracks } from '@/modules/offlineCache/audioCache'
  import { playerState } from '@/modules/player/store/state'
  import {
    addHeartbeatCluesFromFavorites,
    applySkipPrompt,
    closeRadioPage,
    cycleHeartbeatClueWeight,
    dislikeRadioMusic,
    dismissSkipPrompt,
    exitHeartbeatMode,
    exitRadio,
    exitThemeRadio,
    isHeartbeatAutoCluesEnabled,
    refreshRadioQueue,
    removeHeartbeatClue,
    setHeartbeatAutoCluesEnabled,
    setHeartbeatPrimaryClue,
    startHeartbeatRadio,
    undoDislike,
  } from '@/modules/radio/actions'
  import { ignoreNextFastSkip } from '@/modules/radio/sessionSignals'
  import {
    clearDislikeLog,
    clearSoftSignals,
    clearTempMutedSingers,
    getDislikeLog,
    getSoftSignalEntries,
    getTempMutedSingers,
    removeSoftSignal,
    unmuteSingers,
    type RadioDislikeLogEntry,
    type SoftSignalKind,
  } from '@/modules/radio/softReduce'
  import { radioState, type RadioDislikeReason, type RadioLastDislike } from '@/modules/radio/state.svelte'
  import { t } from '@/plugins/i18n'

  let queueVisible = $state(false)
  let reportVisible = $state(false)
  let report = $state<WeeklyReport | null>(null)
  let themePicker = $state<RadioThemeKind | null>(null)
  const THEME_KINDS = ['style', 'scene', 'mood'] as const
  const THEME_KIND_NAMES: Record<RadioThemeKind, string> = { style: '曲风电台', scene: '场景电台', mood: '心情电台' }
  const THEME_SHORT_NAMES: Record<RadioThemeKind, string> = { style: '曲风', scene: '场景', mood: '心情' }
  const THEME_PLACEHOLDERS: Record<RadioThemeKind, string> = { style: '选曲风', scene: '选场景', mood: '选心情' }
  const THEME_DESCS: Record<RadioThemeKind, string> = {
    style: '挑一个曲风，整批歌单都限定在这个风格里',
    scene: '挑一个使用场景，整批歌单都贴着这个场合走',
    mood: '挑一种心情，整批歌单都贴着这个情绪走',
  }
  const themeLabel = $derived.by(() => {
    const theme = radioState.theme
    if (!theme) return ''
    if (theme.kind === 'style') return getStyleLabel(theme.key)
    if (theme.kind === 'scene') return getSceneLabel(theme.key)
    return getMoodLabel(theme.key)
  })
  const STYLE_LABELS: Record<string, string> = {
    pop: '华语流行',
    cantonese: '粤语',
    guofeng: '国风',
    western: '英文',
    rap: '说唱',
    country: '乡村',
    other: '其他',
    taste: '偏好',
    heartbeat: '心动',
    random: '随机',
  }
  const upcoming = $derived.by(() => {
    const list = $playList
    const start = ($playInfo.index ?? -1) + 1
    const items: Array<{ item: (typeof list)[number]; index: number; order: number }> = []
    for (let i = Math.max(0, start); i < list.length; i++) {
      const item = list[i]
      if (!item || item.playLater) continue
      items.push({ item, index: i, order: items.length })
    }
    return items
  })
  const openReport = () => {
    report = getWeeklyReport()
    reportVisible = true
  }
  const reportText = (r: WeeklyReport) => {
    const lines = [
      $t('radio__report_title'),
      $t('radio__report_summary', { songs: r.songs, minutes: r.minutes, finished: r.finished, skipped: r.skipped }),
    ]
    if (r.topSingers.length) {
      lines.push($t('radio__report_top_singers', { list: r.topSingers.map((item) => `${item.name}×${item.count}`).join('、') }))
    }
    if (r.styles.length) {
      lines.push(
        $t('radio__report_styles', {
          list: r.styles.map((item) => `${STYLE_LABELS[item.style] ?? item.style}×${item.count}`).join('、'),
        })
      )
    }
    if (r.weeklyTrend.some((n) => n > 0)) {
      lines.push($t('radio__report_trend', { list: r.weeklyTrend.join(' → ') }))
    }
    if (r.peakHour != null) {
      lines.push($t('radio__report_hours', { from: r.peakHour, to: (r.peakHour + 1) % 24 }))
    }
    if (r.finished + r.skipped > 0) {
      lines.push($t('radio__report_completion', { rate: Math.round(r.completionRate * 100) }))
    }
    return lines.join('\n')
  }
  const exportReport = async () => {
    try {
      await clipboardWriteText(reportText(report ?? getWeeklyReport()))
      showNotify($t('radio__report_copied'), 2)
    } catch {
      showNotify($t('radio__report_copy_failed'), 2)
    }
  }
  // ---- 心动线索管理 ----
  let cluePanelVisible = $state(false)
  const clueContributions = $derived.by(() => {
    const counts: Record<string, number> = {}
    for (const reason of Object.values(radioState.reasons)) {
      if (reason.kind === 'heartbeatMatch' && reason.clue) {
        counts[reason.clue] = (counts[reason.clue] ?? 0) + 1
      } else if (reason.kind === 'heartbeatStyle' && reason.value) {
        counts[reason.value] = (counts[reason.value] ?? 0) + 1
      }
    }
    return counts
  })
  const clueMaxContribution = $derived.by(() => {
    let max = 1
    for (const count of Object.values(clueContributions)) {
      if (count > max) max = count
    }
    return max
  })
  const clueWeightPercent = (weight?: number) => Math.min(100, Math.max(10, ((weight ?? 1) / 2) * 100))
  const clueContribPercent = (name: string) => {
    const count = clueContributions[name] ?? 0
    return count ? Math.max(8, Math.round((count / clueMaxContribution) * 100)) : 0
  }
  const addClueFromFavorites = () => {
    void addHeartbeatCluesFromFavorites(2)
  }
  let autoCluesOn = $state(isHeartbeatAutoCluesEnabled())
  const toggleAutoClues = () => {
    autoCluesOn = !autoCluesOn
    setHeartbeatAutoCluesEnabled(autoCluesOn)
  }
  // ---- 离线缓存面板（IndexedDB 离线音频缓存） ----
  let cacheVisible = $state(false)
  let cacheLoading = $state(false)
  let cacheEntries = $state<Array<{ url: string; size: number; name?: string; singer?: string }>>([])
  const openCachePanel = async () => {
    cacheVisible = true
    cacheLoading = true
    try {
      const tracks = await listOfflineTracks()
      cacheEntries = tracks.map((track) => ({
        url: track.id,
        size: track.size,
        name: track.name,
        singer: track.singer,
      }))
    } finally {
      cacheLoading = false
    }
  }
  const cacheTotalMb = $derived.by(() => {
    const total = cacheEntries.reduce((sum, entry) => sum + entry.size, 0)
    return (total / 1024 / 1024).toFixed(1)
  })
  const clearAudioCache = async () => {
    try {
      await clearOfflineTracks()
    } catch {}
    cacheEntries = []
    showNotify($t('radio__cache_cleared'), 2)
  }
  // ---- 音源健康面板 ----
  interface SourceRow {
    id: string
    name: string
    platform: string
    subscription: string
    enabled: boolean
    searchOk: boolean
    mediaOk: boolean
    mediaMs?: number
    error?: string
  }
  let sourcesVisible = $state(false)
  let sourcesLoading = $state(false)
  let probing = $state(false)
  let sourceEntries = $state<SourceRow[]>([])
  const loadSourcesPanel = async () => {
    sourcesLoading = true
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [
        'subscribedSources',
        'enabledSubscriptionSources',
      ])) as {
        subscribedSources?: Array<{
          id?: string
          name?: string
          platform?: string
          displayName?: string
          subscriptionName?: string
          health?: { searchOk?: boolean; mediaOk?: boolean; mediaMs?: number; mediaError?: string; searchError?: string }
        }>
        enabledSubscriptionSources?: string[]
      }
      const enabled = new Set(cfg.enabledSubscriptionSources ?? [])
      sourceEntries = (cfg.subscribedSources ?? []).map((src) => ({
        id: src.id ?? '',
        name: src.displayName ?? src.name ?? src.platform ?? src.id ?? '',
        platform: src.platform ?? '',
        subscription: src.subscriptionName ?? '',
        enabled: enabled.has(src.id ?? ''),
        searchOk: !!src.health?.searchOk,
        mediaOk: !!src.health?.mediaOk,
        mediaMs: src.health?.mediaMs,
        error: src.health?.mediaError ?? src.health?.searchError ?? '',
      }))
      sourceEntries.sort((a, b) => Number(b.enabled) - Number(a.enabled) || Number(b.mediaOk) - Number(a.mediaOk))
    } catch {
      sourceEntries = []
    } finally {
      sourcesLoading = false
    }
  }
  const openSourcesPanel = async () => {
    sourcesVisible = true
    await loadSourcesPanel()
  }
  const reprobeSources = async () => {
    if (probing) return
    probing = true
    try {
      await runSourceProbeNow()
    } catch {}
    probing = false
    await loadSourcesPanel()
  }
  // ---- 当前播放来源 / 离线缓存命中 ----
  const PLATFORM_LABELS: Record<string, string> = {
    kugou: '酷狗',
    qq: 'QQ音乐',
    kuwo: '酷我',
    netease: '网易云',
    qishui: '汽水',
    migu: '咪咕',
    bilibili: 'B站',
  }
  const playingPlatformLabel = $derived.by(() => {
    const info = $playMusicInfo?.musicInfo
    if (!info) return ''
    const platform = getSongPlatform(info)
    return platform ? PLATFORM_LABELS[platform] ?? platform : ''
  })
  let cacheHit = $state(false)
  let cacheCheckTimer: ReturnType<typeof setTimeout> | null = null
  const checkCacheHit = (id?: string) => {
    if (cacheCheckTimer != null) window.clearTimeout(cacheCheckTimer)
    if (!id) {
      cacheHit = false
      return
    }
    cacheCheckTimer = window.setTimeout(() => {
      cacheCheckTimer = null
      void hasOfflineTrack(id)
        .then((has) => {
          if ($playMusicInfo?.musicInfo?.id === id) cacheHit = has
        })
        .catch(() => {})
    }, 1500)
  }
  $effect(() => {
    const id = $playMusicInfo?.musicInfo?.id
    cacheHit = false
    checkCacheHit(id)
  })
  let undoInfo = $state<RadioLastDislike | null>(null)
  let undoTimer: ReturnType<typeof setTimeout> | null = null
  const setUndoInfo = (entry: RadioLastDislike) => {
    undoInfo = entry
    if (undoTimer) clearTimeout(undoTimer)
    undoTimer = setTimeout(() => {
      undoInfo = null
      undoTimer = null
    }, 8000)
  }

  const undoText = $derived.by(() => {
    if (!undoInfo) return ''
    const removed = undoInfo.removedItems?.length ?? 0
    const removedText = removed > 0 ? `，已从待播移除 ${removed} 首` : ''
    switch (undoInfo.kind) {
      case 'singer':
        return undoInfo.mutedUntil
          ? `已记录：${undoInfo.singer} 7 天内不再播放${removedText}`
          : `已记录：少推 ${undoInfo.singer} 的歌${removedText}`
      case 'version':
        return `已记录：少推《${undoInfo.name}》这个版本${removedText}`
      case 'style':
        return `已记录：少听这类曲风${removedText}`
      case 'theme':
        return `已退出「${undoInfo.themeLabel ?? '主题'}」主题`
      default:
        return `已记录：少推《${undoInfo.name}》${removedText}`
    }
  })

  const reasonText = $derived.by(() => {
    const id = $playMusicInfo?.musicInfo.id
    if (!id) return ''
    const reason = radioState.reasons[id]
    if (!reason) return ''
    switch (reason.kind) {
      case 'rated':
        return $t('radio__reason_rated', { rating: reason.num ?? 0 })
      case 'lovedSinger':
        return $t('radio__reason_loved_singer', { name: reason.value ?? '' })
      case 'singer':
        return $t('radio__reason_singer', { name: reason.value ?? '' })
      case 'album':
        return $t('radio__reason_album', { name: reason.value ?? '' })
      case 'folder':
        return $t('radio__reason_folder', { name: reason.value ?? '' })
      case 'heartbeatStyle':
        return $t('radio__reason_heartbeat_style', { name: reason.value ?? '' })
      case 'heartbeatMatch': {
        const detailLabels = (reason.value ?? '')
          .split(',')
          .filter(Boolean)
          .map((code) => $t(code === 'singerStyle' ? 'radio__match_singer_style' : `radio__match_${code}`))
        if (!detailLabels.length) detailLabels.push($t('radio__match_vibe'))
        return $t('radio__reason_heartbeat_similar', {
          percent: reason.num ?? 0,
          detail: detailLabels.join(' · '),
        })
      }
      case 'heartbeatSinger':
        return $t('radio__reason_heartbeat_singer', { name: reason.value ?? '' })
      case 'heartbeatAlbum':
        return $t('radio__reason_heartbeat_album', { name: reason.value ?? '' })
      case 'hot':
        return $t('radio__reason_hot')
      case 'explore':
        return $t('radio__reason_explore')
      default:
        return $t('radio__reason_fallback')
    }
  })

  // 用播放进度直接定位当前歌词句，避免依赖歌词库定时器（锁屏/后台或刚切歌时会丢行）
  const lyricActiveIndex = $derived.by(() => {
    const lines = $lyricLines
    if (!lines.length) return -1
    const nowMs = $progress.nowPlayTime * 1000
    let idx = -1
    for (let i = 0; i < lines.length; i++) {
      const time = lines[i]?.time ?? 0
      if (time <= nowMs) idx = i
      else break
    }
    return idx < 0 ? 0 : idx
  })
  const lyricDisplayLines = $derived.by(() => {
    const lines = $lyricLines
    const out: Array<{ key: string; text: string; time: number; index: number }> = []
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line?.text) continue
      out.push({ key: String(i), text: line.text, time: line.time, index: i })
    }
    return out
  })
  const lyricLinePos = (index: number) => {
    const distance = index - lyricActiveIndex
    if (distance === 0) return 'current'
    if (distance === -1) return 'prev'
    if (distance === 1) return 'next'
    return distance < 0 ? 'far-prev' : 'far-next'
  }
  // ---- 歌词滚动选句：上下滑到某句，松手后播放进度跳到该句时间；点击仍切换播放/暂停 ----
  let lyricScrollEl = $state<HTMLDivElement | null>(null)
  let lyricUserTimer: number | null = null
  let lyricProgrammaticUntil = 0
  let lyricAutoSuspendUntil = 0
  // 只有真实用户手势（触摸拖动/滚轮）触发的滚动才允许触发「松手跳句」，
  // 自动居中/程序滚动产生的 scroll 事件一律忽略，否则会自动 seek 回当前句开头形成几秒循环
  let lyricUserGesture = false
  let lyricGestureTimer: number | null = null
  const centerLyricLine = (index: number, smooth = true) => {
    const el = lyricScrollEl
    if (!el || index < 0) return
    const node = el.querySelector<HTMLElement>(`[data-lidx="${index}"]`)
    if (!node) return
    const contRect = el.getBoundingClientRect()
    const nodeRect = node.getBoundingClientRect()
    const target = el.scrollTop + (nodeRect.top - contRect.top) + nodeRect.height / 2 - el.clientHeight / 2
    lyricProgrammaticUntil = Date.now() + 1000
    el.scrollTo({ top: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' })
  }
  const handleLyricScrollSettle = () => {
    const el = lyricScrollEl
    if (!el) return
    const contRect = el.getBoundingClientRect()
    if (!contRect.height) return
    const centerY = contRect.top + contRect.height / 2
    let bestNode: HTMLElement | null = null
    let bestDist = Infinity
    el.querySelectorAll<HTMLElement>('[data-lidx]').forEach((node) => {
      const r = node.getBoundingClientRect()
      const distance = Math.abs(r.top + r.height / 2 - centerY)
      if (distance < bestDist) {
        bestDist = distance
        bestNode = node
      }
    })
    if (!bestNode) return
    const idx = Number((bestNode as HTMLElement).dataset.lidx)
    const line = $lyricLines[idx]
    if (!line || bestDist > contRect.height / 2) return
    lyricAutoSuspendUntil = 0
    const targetTime = Math.max(0, line.time / 1000)
    // 目标句就是当前播放句时不再回跳开头（避免原地循环）
    if (Math.abs(targetTime - playerState.progress.nowPlayTime) > 0.8) seekTo(targetTime)
    centerLyricLine(idx, true)
  }
  const handleLyricGesture = () => {
    if (Date.now() < lyricProgrammaticUntil) return
    lyricUserGesture = true
    if (lyricGestureTimer != null) window.clearTimeout(lyricGestureTimer)
    lyricGestureTimer = window.setTimeout(() => {
      lyricGestureTimer = null
      if (lyricUserTimer == null) lyricUserGesture = false
    }, 700)
  }
  const handleLyricUserScroll = () => {
    if (!lyricUserGesture) return
    if (Date.now() < lyricProgrammaticUntil) return
    lyricAutoSuspendUntil = Date.now() + 4000
    if (lyricUserTimer != null) window.clearTimeout(lyricUserTimer)
    lyricUserTimer = window.setTimeout(() => {
      lyricUserTimer = null
      lyricUserGesture = false
      handleLyricScrollSettle()
    }, 240)
  }
  $effect(() => {
    const idx = lyricActiveIndex
    const songId = $playMusicInfo?.musicInfo?.id
    const lines = $lyricLines
    void songId
    void lines
    if (Date.now() < lyricAutoSuspendUntil) return
    requestAnimationFrame(() => {
      if (Date.now() >= lyricAutoSuspendUntil) centerLyricLine(idx, true)
    })
  })

  const forward20 = () => {
    const { nowPlayTime, maxPlayTime } = playerState.progress
    // 用音频元素的真实进度/时长计算，避免状态进度滞后导致快进落回循环点
    const cur = getSrc() ? getCurrentTime() : 0
    const now = Number.isFinite(cur) && cur > 0 ? cur : nowPlayTime || 0
    const dur = getSrc() ? getDuration() : 0
    const max = Number.isFinite(dur) && dur > 0 ? dur : maxPlayTime || 0
    const target = now + 20
    seekTo(max ? Math.min(target, Math.max(0, max - 0.3)) : target)
  }

  // ---- 不喜欢：单击快速不喜欢当前歌；长按 / 右键展开精细面板 ----
  let dislikeSheetVisible = $state(false)
  let dislikeReasonTag = $state('')
  const DISLIKE_REASON_TAGS = ['太吵', '太慢', '听腻了', '风格不对'] as const
  const currentSingerShort = $derived(
    ($playMusicInfo?.musicInfo?.singer ?? '')
      .split(/[、,，&/／;；]/)
      .map((s) => s.trim())
      .filter(Boolean)[0] ?? ''
  )
  // 场景/心情主题电台里，「不想听这个曲风」应理解为「少推这个主题」（退出主题、不误伤个人电台的同名曲风流）
  const inPresetTheme = $derived(radioState.theme?.kind === 'scene' || radioState.theme?.kind === 'mood')

  let dislikeLongPressTimer: ReturnType<typeof setTimeout> | null = null
  let dislikeLongPressed = false
  let dislikeTouchStart = { x: 0, y: 0 }
  const clearDislikeLongPress = () => {
    if (dislikeLongPressTimer) {
      clearTimeout(dislikeLongPressTimer)
      dislikeLongPressTimer = null
    }
  }
  const handleDislikeTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    dislikeLongPressed = false
    dislikeTouchStart = { x: touch.clientX, y: touch.clientY }
    clearDislikeLongPress()
    dislikeLongPressTimer = setTimeout(() => {
      dislikeLongPressTimer = null
      dislikeLongPressed = true
      dislikeSheetVisible = true
    }, 480)
  }
  const handleDislikeTouchMove = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    if (Math.abs(touch.clientX - dislikeTouchStart.x) > 8 || Math.abs(touch.clientY - dislikeTouchStart.y) > 8) {
      clearDislikeLongPress()
    }
  }
  const handleDislikeTouchEnd = () => {
    clearDislikeLongPress()
  }
  const handleDislikeContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    clearDislikeLongPress()
    dislikeLongPressed = false
    dislikeSheetVisible = true
  }
  const handleDislikeClick = () => {
    if (dislikeLongPressed) {
      dislikeLongPressed = false
      return
    }
    void handleQuickDislike()
  }
  const handleQuickDislike = async () => {
    const res = await dislikeRadioMusic('song')
    if (res) setUndoInfo(res)
  }
  const handleSheetDislike = async (action: 'justSkip' | RadioDislikeReason, opts: { muteDays?: number } = {}) => {
    dislikeSheetVisible = false
    const reasonTag = dislikeReasonTag || undefined
    dislikeReasonTag = ''
    if (action === 'justSkip') {
      if (!$playMusicInfo?.musicInfo) return
      ignoreNextFastSkip()
      void skipNext()
      return
    }
    const res = await dislikeRadioMusic(action, { reason: reasonTag, muteDays: opts.muteDays })
    if (res) setUndoInfo(res)
  }

  // ---- 连续快跳同一歌手提示 ----
  const handleApplySkipPrompt = async () => {
    await applySkipPrompt()
  }

  // ---- 我的电台口味面板 ----
  let tastePanelVisible = $state(false)
  let tasteTick = $state(0)
  const openTastePanel = () => {
    tasteTick++
    tastePanelVisible = true
  }
  const TASTE_SIGNAL_SECTIONS: Array<{ kind: SoftSignalKind; label: string }> = [
    { kind: 'song', label: '少推的歌曲' },
    { kind: 'singer', label: '少推的歌手' },
    { kind: 'version', label: '不想听的版本' },
  ]
  const TASTE_KIND_LABELS: Record<string, string> = {
    song: '不喜欢这首歌',
    singer: '不喜欢这个歌手',
    version: '不喜欢这个版本',
    style: '不喜欢这个曲风',
    theme: '不想听这类主题',
  }
  const tasteData = $derived.by(() => {
    void tasteTick
    void tastePanelVisible
    return {
      muted: getTempMutedSingers(),
      signals: getSoftSignalEntries(),
      log: getDislikeLog(),
    }
  })
  const formatSignalKey = (_kind: SoftSignalKind, key: string) => key.split('::').filter(Boolean).join(' · ')
  const formatTasteTime = (ts: number) => {
    const d = new Date(ts)
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const formatTasteDate = (ts: number) => {
    const d = new Date(ts)
    return `${d.getMonth() + 1}月${d.getDate()}日`
  }
  const tasteLogText = (entry: RadioDislikeLogEntry) => {
    const who = [entry.name, entry.singer].filter(Boolean).join(' · ')
    const reason = entry.reason ? `（${entry.reason}）` : ''
    const removed = entry.removed ? ` · 移除待播 ${entry.removed} 首` : ''
    return `${TASTE_KIND_LABELS[entry.kind] ?? entry.kind}${reason}：${who || '—'}${removed}`
  }
  const removeTasteSignal = async (kind: SoftSignalKind, key: string) => {
    await removeSoftSignal(kind, [key])
    tasteTick++
  }
  const removeTasteMute = (name: string) => {
    unmuteSingers([name])
    tasteTick++
  }
  const clearAllTaste = async () => {
    clearTempMutedSingers()
    clearDislikeLog()
    clearStyleDislikes()
    clearSingerCoPenalty()
    tasteTick++
    await clearSoftSignals()
    tasteTick++
    showNotify('已清空电台口味记录', 2)
  }

  const handleUndo = async () => {
    const ok = await undoDislike()
    if (!ok) return
    undoInfo = null
    if (undoTimer) {
      clearTimeout(undoTimer)
      undoTimer = null
    }
    showNotify($t('radio__undo_done'), 3)
  }

  // 点击整块区域（含下方“收藏”文字）都能触发收藏按钮
  const handleHeartAreaClick = (event: MouseEvent) => {
    if ((event.target as HTMLElement | null)?.closest('button')) return
    ;(event.currentTarget as HTMLElement | null)?.querySelector('button')?.click()
  }

  // ---- 封面取色：生成沉浸式氛围背景（拿不到跨域像素时回退主题色） ----
  let ambA = $state('')
  let ambB = $state('')
  let ambC = $state('')
  let lastAmbientPic = ''
  const updateAmbientColors = async (pic?: string | null) => {
    if (!pic || pic === lastAmbientPic) return
    lastAmbientPic = pic
    const colors = await extractAmbientColors(pic)
    if (!colors) return
    ambA = colors.a
    ambB = colors.b
    ambC = colors.c
  }
  $effect(() => {
    const pic = $musicInfo?.pic
    void updateAmbientColors(pic)
  })
  const ambientStyle = $derived(
    [ambA ? `--amb-a:${ambA}` : '', ambB ? `--amb-b:${ambB}` : '', ambC ? `--amb-c:${ambC}` : '']
      .filter(Boolean)
      .join(';')
  )

  // ---- 手机左右滑切歌（在封面/信息区，垂直滑动不拦截） ----
  let swipeDx = $state(0)
  let swiping = $state(false)
  let touchStart: { x: number; y: number; active: boolean } | null = null
  let swipeBlocked = false
  const onSwipeStart = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    touchStart = { x: touch.clientX, y: touch.clientY, active: false }
    swipeBlocked = false
    swiping = false
    swipeDx = 0
  }
  const onSwipeMove = (event: TouchEvent) => {
    if (!touchStart || swipeBlocked) return
    const touch = event.touches[0]
    if (!touch) return
    const dx = touch.clientX - touchStart.x
    const dy = touch.clientY - touchStart.y
    if (!touchStart.active) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      if (Math.abs(dx) <= Math.abs(dy) * 1.2) {
        swipeBlocked = true
        return
      }
      touchStart.active = true
      swiping = true
    }
    swipeDx = Math.max(-130, Math.min(130, dx))
  }
  const onSwipeEnd = () => {
    if (!touchStart) return
    const wasActive = touchStart.active
    const dx = swipeDx
    touchStart = null
    swiping = false
    swipeDx = 0
    if (wasActive && Math.abs(dx) > 66) {
      if (dx < 0) void skipNext()
      else void skipPrev()
    }
  }
</script>

{#if radioState.open}
  <div
    class="radio-page"
    class:heartbeat-page={radioState.heartbeat}
    class:playing={$playing}
    style={ambientStyle}
  >
    <div class="ambient-bg" aria-hidden="true">
      <span class="ambient-blob a"></span>
      <span class="ambient-blob b"></span>
      <span class="ambient-blob c"></span>
      {#if radioState.heartbeat}<span class="ambient-blob hb"></span>{/if}
    </div>
    {#if radioState.heartbeat}
      <div class="hb-aurora" aria-hidden="true"></div>
      <div class="hb-particles" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    {/if}
    <div class="topbar">
      <button type="button" class="back-btn" aria-label={$t('btn_back')} onclick={closeRadioPage}>
        <SvgIcon name="back" />
      </button>
      {#if radioState.heartbeat && radioState.heartbeatSong}
        <div class="heartbeat-clue-pill">
          <SvgIcon name="love" />
          <span class="heartbeat-clue-text"
            >{$t('radio__heartbeat_anchor', { name: radioState.heartbeatSong.name })} · {radioState.heartbeatSong.singer}{#if radioState.heartbeatClues.length > 1} · {$t('radio__heartbeat_clue_count', { n: radioState.heartbeatClues.length })}{/if}</span
          >
        </div>
      {:else if radioState.theme}
        <div class="scene-pill" class:mood-pill={radioState.theme.kind === 'mood'}>
          <span class="scene-pill-text">{THEME_KIND_NAMES[radioState.theme.kind]} · {themeLabel}</span>
        </div>
      {:else}
        <span></span>
      {/if}
      <div class="topbar-right">
        <button
          type="button"
          class="zen-btn"
          aria-label="纯享歌词"
          title="纯享歌词"
          onclick={() => {
            window.dispatchEvent(new Event('anylisten-lyric-zen-open'))
          }}
        >
          <SvgIcon name="lrc_on" />
        </button>
        <button type="button" class="exit-btn" onclick={exitRadio}>{$t('radio__exit')}</button>
      </div>
    </div>
    {#if radioState.building}
      <div class="building-box">
        <div class="building-disc" aria-hidden="true"></div>
        <p class="building-text">{$t('radio__building')}</p>
      </div>
    {:else}
    <div class="content">
      <div
        class="col-left"
        ontouchstart={onSwipeStart}
        ontouchmove={onSwipeMove}
        ontouchend={onSwipeEnd}
        ontouchcancel={onSwipeEnd}
      >
        <div
          class="cover-wrap"
          class:swiping
          style={`transform: translateX(${swipeDx * 0.45}px) rotate(${swipeDx * 0.018}deg)`}
        >
          {#key $playMusicInfo?.musicInfo?.id ?? $musicInfo?.id ?? ''}
            <div class="cover">
              <Image src={$musicInfo.pic} />
            </div>
          {/key}
        </div>
        <div class="info">
          {#key $playMusicInfo?.musicInfo?.id ?? $musicInfo?.id ?? ''}
            <div class="track-meta">
              <p class="name">{$musicInfo.name}</p>
              <p class="singer">{$musicInfo.singer}</p>
            </div>
          {/key}
          <p class="time">
            {$progress.nowPlayTimeStr} / {$progress.maxPlayTimeStr}{#if playingPlatformLabel}<span
                class="time-meta"> · {playingPlatformLabel}</span
              >{/if}{#if cacheHit}<span class="time-meta"> · {$t('radio__cache_hit')}</span>{/if}
          </p>
          {#if reasonText}
            <p class="reason">{reasonText}</p>
          {/if}
          {#if radioState.feedbackHint}
            <p class="feedback-hint">{radioState.feedbackHint}</p>
          {/if}
          {#if !radioState.heartbeat}
            {#if radioState.theme}
              <button
                type="button"
                class="heartbeat-chip theme-exit-chip"
                aria-label={`退出${THEME_KIND_NAMES[radioState.theme.kind]} ${themeLabel}`}
                onclick={() => void exitThemeRadio()}
              >
                退出{THEME_SHORT_NAMES[radioState.theme.kind]} · {themeLabel}
              </button>
            {:else}
              <button
                type="button"
                class="heartbeat-chip"
                aria-label={$t('radio__heartbeat_mode')}
                onclick={() => void ($playMusicInfo?.musicInfo && startHeartbeatRadio($playMusicInfo.musicInfo))}
              >
                <SvgIcon name="love" />
                {$t('radio__heartbeat_mode')}
              </button>
            {/if}
          {:else}
            <div class="heartbeat-actions-row">
              <button type="button" class="hb-mini" onclick={() => void exitHeartbeatMode()}>
                {$t('radio__heartbeat_exit_short')}
              </button>
            </div>
          {/if}
        </div>
      </div>
      <div class="col-right">
        <div
          class="lyric-box"
          class:paused={!$playing}
          role="button"
          tabindex="0"
          aria-label={$playing ? $t('player__pause') : $t('player__play')}
          bind:this={lyricScrollEl}
          onclick={togglePlay}
          onkeydown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              togglePlay()
            }
          }}
          onscroll={handleLyricUserScroll}
          onwheel={handleLyricGesture}
          ontouchmove={handleLyricGesture}
          ontouchstart={handleLyricGesture}
        >
          <div class="lyric-track">
            {#each lyricDisplayLines as line (line.key)}
              <p class="lyric-line {lyricLinePos(line.index)}" data-lidx={line.index}>{line.text}</p>
            {/each}
          </div>
          {#if !$playing}
            <div class="lyric-paused-hint" aria-hidden="true">
              <span class="lyric-paused-icon">
                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
                  <use xlink:href="#icon-play" />
                </svg>
              </span>
              <span class="lyric-paused-text">{$t('radio__paused_tap_lyric')}</span>
            </div>
          {/if}
        </div>
        <div class="dock">
          <div class="actions">
            <button
              type="button"
              class="act-btn dislike-btn"
              aria-label="不喜欢（长按更多）"
              aria-haspopup="dialog"
              onclick={handleDislikeClick}
              oncontextmenu={handleDislikeContextMenu}
              ontouchstart={handleDislikeTouchStart}
              ontouchmove={handleDislikeTouchMove}
              ontouchend={handleDislikeTouchEnd}
              ontouchcancel={handleDislikeTouchEnd}
            >
              <span class="icon"><SvgIcon name="thumb-down" /></span>
              <span class="label">{$t('radio__dislike')}</span>
            </button>
          <div class="act-btn heart-btn" onclick={handleHeartAreaClick}>
            <MusicHeartBtn musicinfo={$playMusicInfo?.musicInfo} />
            <span class="label">{$t('music_love')}</span>
          </div>
          <button type="button" class="act-btn" aria-label={$t('radio__forward_20')} onclick={forward20}>
            <span class="icon"><SvgIcon name="forward" /></span>
            <span class="label">{$t('radio__forward_20')}</span>
          </button>
          <button type="button" class="act-btn" aria-label={$t('radio__switch_song')} onclick={() => void skipNext()}>
            <span class="icon"><SvgIcon name="skip-next" /></span>
            <span class="label">{$t('radio__switch_song')}</span>
          </button>
        </div>
        <div class="extra-links">
          <button type="button" class="extra-link" onclick={() => (queueVisible = !queueVisible)}>
            {$t('radio__upcoming', { n: upcoming.length })}{radioState.buffering ? ' · 补货中…' : ''}
          </button>
          <button type="button" class="extra-link" onclick={openReport}>{$t('radio__weekly_report')}</button>
          <button type="button" class="extra-link" onclick={() => void refreshRadioQueue()}>
            {$t('radio__refresh_batch')}
          </button>
          <button type="button" class="extra-link" onclick={() => void openCachePanel()}>{$t('radio__offline_cache')}</button>
          <button type="button" class="extra-link" onclick={() => void openSourcesPanel()}>{$t('radio__sources_status')}</button>
          </div>
          <div class="theme-row">
            {#each THEME_KINDS as kind (kind)}
              <button
                type="button"
                class="theme-trigger"
                class:active={radioState.theme?.kind === kind}
                aria-label={`选择${THEME_KIND_NAMES[kind]}`}
                onclick={() => (themePicker = kind)}
              >
                <span class="theme-trigger-label">{THEME_SHORT_NAMES[kind]}</span>
                <span class="theme-trigger-value"
                  >{radioState.theme?.kind === kind ? themeLabel : THEME_PLACEHOLDERS[kind]}</span
                >
                <span class="theme-trigger-caret" aria-hidden="true">▾</span>
              </button>
            {/each}
          </div>
        </div>
      </div>
    </div>
    {/if}
    {#if queueVisible}
      <QueuePanel {upcoming} onclose={() => (queueVisible = false)} />
    {/if}
    {#if themePicker}
      <div class="overlay-panel theme-panel">
        <div class="panel-header">
          <span>{THEME_KIND_NAMES[themePicker]}</span>
          <div class="panel-header-actions">
            {#if radioState.theme?.kind === themePicker}
              <button
                type="button"
                class="panel-action"
                onclick={() => {
                  themePicker = null
                  void exitThemeRadio()
                }}
              >
                退出{THEME_SHORT_NAMES[themePicker]}
              </button>
            {/if}
            <button type="button" class="panel-close" onclick={() => (themePicker = null)}>×</button>
          </div>
        </div>
        <div class="panel-body">
          <p class="theme-desc">{THEME_DESCS[themePicker]}</p>
          <div class="theme-grid">
            {#if themePicker === 'style'}
              {#each RADIO_STYLES as item (item.key)}
                <button
                  type="button"
                  class="theme-option"
                  class:active={radioState.theme?.kind === 'style' && radioState.theme?.key === item.key}
                  onclick={() => {
                    themePicker = null
                    void startStyleRadio(item.key)
                  }}
                >
                  {item.label}
                </button>
              {/each}
            {:else if themePicker === 'scene'}
              {#each RADIO_SCENES as item (item.key)}
                <button
                  type="button"
                  class="theme-option"
                  class:active={radioState.theme?.kind === 'scene' && radioState.theme?.key === item.key}
                  onclick={() => {
                    themePicker = null
                    void startSceneRadio(item.key)
                  }}
                >
                  {item.label}
                </button>
              {/each}
            {:else}
              {#each RADIO_MOODS as item (item.key)}
                <button
                  type="button"
                  class="theme-option"
                  class:active={radioState.theme?.kind === 'mood' && radioState.theme?.key === item.key}
                  onclick={() => {
                    themePicker = null
                    void startMoodRadio(item.key)
                  }}
                >
                  {item.label}
                </button>
              {/each}
            {/if}
          </div>
        </div>
      </div>
    {/if}
    {#if reportVisible && report}
      <div class="overlay-panel report-panel">
        <div class="panel-header">
          <span>{$t('radio__report_title')}</span>
          <div class="panel-header-actions">
            <button type="button" class="panel-action" onclick={() => void exportReport()}>
              {$t('radio__report_export')}
            </button>
            <button type="button" class="panel-close" onclick={() => (reportVisible = false)}>×</button>
          </div>
        </div>
        <div class="panel-body">
          <p class="report-line">
            {$t('radio__report_summary', {
              songs: report.songs,
              minutes: report.minutes,
              finished: report.finished,
              skipped: report.skipped,
            })}
          </p>
          {#if report.topSingers.length}
            <p class="report-line">
              {$t('radio__report_top_singers', {
                list: report.topSingers.map((item) => `${item.name}×${item.count}`).join('、'),
              })}
            </p>
          {/if}
          {#if report.styles.length}
            <p class="report-line">
              {$t('radio__report_styles', {
                list: report.styles.map((item) => `${STYLE_LABELS[item.style] ?? item.style}×${item.count}`).join('、'),
              })}
            </p>
          {/if}
          {#if report.weeklyTrend.some((n) => n > 0)}
            <p class="report-line">
              {$t('radio__report_trend', { list: report.weeklyTrend.join(' → ') })}
            </p>
          {/if}
          {#if report.peakHour != null}
            <p class="report-line">
              {$t('radio__report_hours', { from: report.peakHour, to: (report.peakHour + 1) % 24 })}
            </p>
          {/if}
          {#if report.finished + report.skipped > 0}
            <p class="report-line">
              {$t('radio__report_completion', { rate: Math.round(report.completionRate * 100) })}
            </p>
          {/if}
        </div>
      </div>
    {/if}
    {#if cluePanelVisible && radioState.heartbeat}
      <div class="overlay-panel clues-panel">
        <div class="panel-header">
          <span>{$t('radio__heartbeat_manage')}（{radioState.heartbeatClues.length}）</span>
          <div class="panel-header-actions">
            <button
              type="button"
              class="panel-action"
              class:active={autoCluesOn}
              aria-pressed={autoCluesOn}
              onclick={toggleAutoClues}
            >
              {$t('radio__heartbeat_auto_clues')}{autoCluesOn ? ' ✓' : ''}
            </button>
            <button type="button" class="panel-action" onclick={addClueFromFavorites}>
              {$t('radio__heartbeat_from_fav')}
            </button>
            <button type="button" class="panel-close" onclick={() => (cluePanelVisible = false)}>×</button>
          </div>
        </div>
        <div class="panel-body">
          {#each radioState.heartbeatClues as clue (clue.id)}
            <div class="clue-card">
              <div class="clue-head">
                <span class="clue-title">
                  <span class="clue-pulse" aria-hidden="true"></span>
                  {clue.name}<span class="queue-singer"> · {clue.singer}</span>
                  {#if clue.id === radioState.heartbeatSong?.id}
                    <span class="clue-primary-tag">{$t('radio__heartbeat_primary')}</span>
                  {/if}
                </span>
                <span class="queue-actions">
                  <button
                    type="button"
                    class="clue-weight"
                    title={$t('radio__heartbeat_weight')}
                    onclick={() => cycleHeartbeatClueWeight(clue.id)}
                  >
                    ×{radioState.heartbeatClueWeights[clue.id] ?? 1}
                  </button>
                  {#if clue.id !== radioState.heartbeatSong?.id}
                    <button type="button" class="panel-action" onclick={() => void setHeartbeatPrimaryClue(clue.id)}>
                      {$t('radio__heartbeat_set_primary')}
                    </button>
                    <button
                      type="button"
                      class="queue-remove"
                      aria-label={$t('radio__remove')}
                      onclick={() => void removeHeartbeatClue(clue.id)}
                    >
                      ×
                    </button>
                  {/if}
                </span>
              </div>
              <div class="clue-viz">
                <div class="clue-bar-row">
                  <span class="clue-viz-label">{$t('radio__clue_weight_label')}</span>
                  <div class="clue-bar weight">
                    <span style={`width:${clueWeightPercent(radioState.heartbeatClueWeights[clue.id])}%`}></span>
                  </div>
                  <span class="clue-viz-num">×{radioState.heartbeatClueWeights[clue.id] ?? 1}</span>
                </div>
                <div class="clue-bar-row">
                  <span class="clue-viz-label">{$t('radio__clue_contrib_label')}</span>
                  <div class="clue-bar contrib">
                    <span style={`width:${clueContribPercent(clue.name)}%`}></span>
                  </div>
                  <span class="clue-viz-num">{$t('radio__heartbeat_contributed', { n: clueContributions[clue.name] ?? 0 })}</span>
                </div>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
    {#if cacheVisible}
      <div class="overlay-panel cache-panel">
        <div class="panel-header">
          <span>{$t('radio__cache_title')}</span>
          <div class="panel-header-actions">
            <button type="button" class="panel-action" onclick={() => void clearAudioCache()}>
              {$t('radio__cache_clear')}
            </button>
            <button type="button" class="panel-close" onclick={() => (cacheVisible = false)}>×</button>
          </div>
        </div>
        <div class="panel-body">
          {#if cacheLoading}
            <p class="panel-empty">…</p>
          {:else if cacheEntries.length}
            <p class="report-line">{$t('radio__cache_summary', { n: cacheEntries.length, size: cacheTotalMb })}</p>
            {#each cacheEntries as entry (entry.url)}
              <div class="queue-row">
                <span class="queue-name"
                  >{entry.name || entry.url}{#if entry.singer}<span class="queue-singer"> · {entry.singer}</span>{/if}</span
                >
                <span class="queue-actions">
                  <span class="clue-viz-num">{(entry.size / 1024 / 1024).toFixed(1)} MB</span>
                </span>
              </div>
            {/each}
            <p class="cache-hint">{$t('radio__cache_hint')}</p>
          {:else}
            <p class="panel-empty">{$t('radio__cache_empty')}</p>
          {/if}
        </div>
      </div>
    {/if}
    {#if sourcesVisible}
      <div class="overlay-panel sources-panel">
        <div class="panel-header">
          <span>{$t('radio__sources_title')}</span>
          <div class="panel-header-actions">
            <button type="button" class="panel-action" onclick={() => void showTasteProfileModal()}>口味画像</button>
            <button type="button" class="panel-action" onclick={() => void showDiagnosticsModal()}>诊断</button>
            <button type="button" class="panel-action" disabled={probing} onclick={() => void reprobeSources()}>
              {probing ? $t('radio__sources_probing') : $t('radio__sources_reprobe')}
            </button>
            <button type="button" class="panel-close" onclick={() => (sourcesVisible = false)}>×</button>
          </div>
        </div>
        <div class="panel-body">
          {#if sourcesLoading}
            <p class="panel-empty">…</p>
          {:else if sourceEntries.length}
            {#each sourceEntries as src (src.id)}
              <div class="source-row">
                <span class="source-name">
                  <span class="source-platform">{src.name}</span>
                  <span class="source-sub">{src.subscription}</span>
                </span>
                <span class="source-badges">
                  <span class="badge" class:ok={src.enabled} class:off={!src.enabled}>
                    {src.enabled ? $t('radio__sources_enabled') : $t('radio__sources_disabled')}
                  </span>
                  <span class="badge" class:ok={src.searchOk} class:off={!src.searchOk}>
                    {$t('radio__sources_search')}{src.searchOk ? ' ✓' : ' ✗'}
                  </span>
                  <span class="badge" class:ok={src.mediaOk} class:off={!src.mediaOk} title={src.error || ''}>
                    {$t('radio__sources_media')}{src.mediaOk ? (src.mediaMs != null ? ` ${src.mediaMs}ms` : ' ✓') : ' ✗'}
                  </span>
                </span>
              </div>
              {#if src.error && !src.mediaOk}
                <p class="source-error">{src.error}</p>
              {/if}
            {/each}
          {:else}
            <p class="panel-empty">{$t('radio__sources_disabled')}</p>
          {/if}
        </div>
      </div>
    {/if}
    {#if radioState.skipPrompt}
      <div class="undo-bar skip-prompt-bar" role="status">
        <span class="undo-text">连续跳过 2 首「{radioState.skipPrompt.singer}」的歌，以后少推？</span>
        <span class="skip-prompt-actions">
          <button type="button" class="undo-btn" onclick={() => void handleApplySkipPrompt()}>少推</button>
          <button type="button" class="undo-dismiss" onclick={dismissSkipPrompt}>不用</button>
        </span>
      </div>
    {/if}
    {#if undoInfo}
      <div class="undo-bar" role="status">
        <span class="undo-text">{undoText}</span>
        <button type="button" class="undo-btn" onclick={() => void handleUndo()}>{$t('radio__undo')}</button>
      </div>
    {/if}
    {#if dislikeSheetVisible}
      <div class="sheet-mask" role="presentation" onclick={() => (dislikeSheetVisible = false)}>
        <div class="dislike-sheet" role="dialog" aria-label="不喜欢" onclick={(event) => event.stopPropagation()}>
          <div class="sheet-head">
            <span class="sheet-title">不喜欢这首歌？</span>
            <button type="button" class="panel-close" aria-label="关闭" onclick={() => (dislikeSheetVisible = false)}>×</button>
          </div>
          <p class="sheet-song">{$playMusicInfo?.musicInfo?.name ?? ''} · {$playMusicInfo?.musicInfo?.singer ?? ''}</p>
          <div class="sheet-options">
            <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('justSkip')}>
              <span class="sheet-opt-title">只换一首</span>
              <span class="sheet-opt-sub">不记口味，马上跳过</span>
            </button>
            <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('song')}>
              <span class="sheet-opt-title">不喜欢这首歌</span>
              <span class="sheet-opt-sub">以后少推这首歌</span>
            </button>
            <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('singer')}>
              <span class="sheet-opt-title">不喜欢这个歌手</span>
              <span class="sheet-opt-sub"
                >换掉待播里{currentSingerShort ? ` ${currentSingerShort} ` : '该歌手'}的歌</span
              >
            </button>
            <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('version')}>
              <span class="sheet-opt-title">只是不喜欢这个版本</span>
              <span class="sheet-opt-sub">同歌其他版本还可以</span>
            </button>
            {#if inPresetTheme}
              <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('theme')}>
                <span class="sheet-opt-title">不想听这类主题</span>
                <span class="sheet-opt-sub">退出当前主题，回到个人电台</span>
              </button>
            {:else}
              <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('style')}>
                <span class="sheet-opt-title">不想听这个曲风</span>
                <span class="sheet-opt-sub">之后少推同风格的歌</span>
              </button>
            {/if}
            <button type="button" class="sheet-opt" onclick={() => void handleSheetDislike('singer', { muteDays: 7 })}>
              <span class="sheet-opt-title">7 天内别放这个歌手</span>
              <span class="sheet-opt-sub">到期自动恢复</span>
            </button>
          </div>
          <div class="sheet-reasons">
            <span class="sheet-reasons-label">原因（可选，帮电台学得更准）</span>
            <div class="sheet-reason-chips">
              {#each DISLIKE_REASON_TAGS as tag (tag)}
                <button
                  type="button"
                  class="reason-chip"
                  class:active={dislikeReasonTag === tag}
                  onclick={() => (dislikeReasonTag = dislikeReasonTag === tag ? '' : tag)}>{tag}</button
                >
              {/each}
            </div>
          </div>
          <button
            type="button"
            class="taste-link"
            onclick={() => {
              dislikeSheetVisible = false
              openTastePanel()
            }}
          >
            管理我的电台口味 ›
          </button>
        </div>
      </div>
    {/if}
    {#if tastePanelVisible}
      <div class="overlay-panel taste-panel">
        <div class="panel-header">
          <span>我的电台口味</span>
          <div class="panel-header-actions">
            <button type="button" class="panel-action" onclick={() => void clearAllTaste()}>全部清空</button>
            <button type="button" class="panel-close" onclick={() => (tastePanelVisible = false)}>×</button>
          </div>
        </div>
        <div class="panel-body">
          <p class="taste-desc">这里记录电台从你的「不喜欢」里学到的东西，可随时撤销。</p>
          <h4 class="taste-heading">临时封禁歌手（{tasteData.muted.length}）</h4>
          {#if tasteData.muted.length}
            {#each tasteData.muted as muted (muted.name)}
              <div class="taste-row">
                <span class="taste-row-text">{muted.name}<small> · 至 {formatTasteDate(muted.until)}</small></span>
                <button type="button" class="taste-row-btn" onclick={() => removeTasteMute(muted.name)}>解除</button>
              </div>
            {/each}
          {:else}
            <p class="taste-empty">暂无</p>
          {/if}
          {#each TASTE_SIGNAL_SECTIONS as section (section.kind)}
            <h4 class="taste-heading">{section.label}（{tasteData.signals[section.kind].length}）</h4>
            {#if tasteData.signals[section.kind].length}
              {#each tasteData.signals[section.kind].slice(0, 50) as key (key)}
                <div class="taste-row">
                  <span class="taste-row-text">{formatSignalKey(section.kind, key)}</span>
                  <button type="button" class="taste-row-btn" onclick={() => void removeTasteSignal(section.kind, key)}
                    >移除</button
                  >
                </div>
              {/each}
            {:else}
              <p class="taste-empty">暂无</p>
            {/if}
          {/each}
          <h4 class="taste-heading">最近记录（{tasteData.log.length}）</h4>
          {#if tasteData.log.length}
            {#each tasteData.log.slice(0, 20) as entry, idx (entry.at + '-' + idx)}
              <div class="taste-row taste-log-row">
                <span class="taste-row-text">{tasteLogText(entry)}</span>
                <span class="taste-row-time">{formatTasteTime(entry.at)}</span>
              </div>
            {/each}
          {:else}
            <p class="taste-empty">暂无</p>
          {/if}
        </div>
      </div>
    {/if}
  </div>
{/if}

<style lang="less">
  .radio-page {
    position: absolute;
    inset: 0;
    z-index: 9;
    display: flex;
    flex-flow: column nowrap;
    color: var(--color-font);
    background-color: var(--color-content-background);
  }

  .topbar {
    display: grid;
    flex: none;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
    padding: calc(4px + env(safe-area-inset-top, 0px)) 12px 0;
  }

  .heartbeat-clue-pill {
    display: flex;
    gap: 5px;
    align-items: center;
    justify-self: center;
    max-width: min(58vw, 420px);
    min-width: 0;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--hb-accent);
    background-color: rgb(255 92 138 / 14%);
    border: 1px solid rgb(255 92 138 / 30%);
    border-radius: 999px;

    :global(.svg-icon) {
      flex: none;
      font-size: 12px;
    }
  }
  .heartbeat-clue-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .scene-pill {
    display: flex;
    gap: 5px;
    align-items: center;
    justify-self: center;
    max-width: min(58vw, 420px);
    min-width: 0;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-primary);
    background-color: color-mix(in srgb, var(--color-primary) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--color-primary) 30%, transparent);
    border-radius: 999px;
  }
  .scene-pill-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .heartbeat-actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    justify-content: center;
    margin-top: 12px;
  }
  .hb-mini {
    padding: 3px 9px;
    font-size: 11px;
    color: var(--hb-accent);
    white-space: nowrap;
    cursor: pointer;
    background: rgb(255 92 138 / 10%);
    border: 1px solid rgb(255 92 138 / 28%);
    border-radius: 999px;

    &:active {
      opacity: 0.7;
    }
  }

  // 心动模式专属色调：一眼可辨（粉色主题）
  .radio-page.heartbeat-page {
    --hb-accent: #ff5c8a;
    background:
      radial-gradient(120% 55% at 50% 0%, rgb(255 92 138 / 18%), transparent 70%),
      var(--color-content-background);

    .cover {
      box-shadow: 0 10px 30px rgb(255 92 138 / 32%);
    }
    .info .reason {
      color: var(--hb-accent);
      opacity: 0.9;
    }
    .lyric-line.current {
      color: var(--hb-accent);
    }
    .tbtn.main {
      color: var(--hb-accent);
    }
    .hint {
      color: var(--hb-accent);
      opacity: 0.72;
    }
    .refresh-btn {
      color: var(--hb-accent);
    }
  }

  .extra-links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    justify-content: center;
    margin-top: 14px;
  }
  .extra-link {
    padding: 2px 4px;
    font-size: 11px;
    color: var(--color-font-label);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
    background: transparent;
    border: none;
    opacity: 0.85;

    &:active {
      opacity: 0.5;
    }
  }
  .overlay-panel {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-flow: column nowrap;
    background-color: var(--color-content-background);
  }
  .panel-header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: calc(12px + env(safe-area-inset-top, 0px)) 16px 8px;
    font-size: 15px;
    font-weight: 600;
    border-bottom: 1px solid var(--color-border);
  }
  .panel-close {
    width: 32px;
    height: 32px;
    font-size: 20px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .panel-header-actions {
    display: flex;
    flex: none;
    gap: 4px;
    align-items: center;
  }
  .panel-action {
    padding: 4px 10px;
    font-size: 12px;
    color: var(--color-primary);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary);
    border-radius: 999px;

    &:disabled {
      cursor: default;
      opacity: 0.5;
    }
  }
  .queue-actions {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
  }
  .queue-move {
    flex: none;
    width: 28px;
    height: 28px;
    font-size: 15px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;

    &:disabled {
      cursor: default;
      opacity: 0.3;
    }
  }
  .queue-move.queue-top {
    width: auto;
    padding: 0 7px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 999px;
  }
  .panel-body {
    flex: auto;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
  }
  .queue-row {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: 9px 2px;
    border-bottom: 1px solid var(--color-border);
  }
  .queue-add-row {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 4px 0 10px;
  }
  .queue-add-input {
    flex: 1;
    min-width: 0;
    padding: 7px 10px;
    font-size: 13px;
    color: var(--color-font);
    background: var(--color-border);
    border: none;
    border-radius: 8px;
    outline: none;
  }
  .queue-add-results {
    margin-bottom: 10px;
    border-bottom: 1px solid var(--color-border);
  }
  .queue-add-more {
    display: flex;
    justify-content: center;
    padding: 8px 0;
  }
  .queue-batch-row {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    margin-bottom: 8px;
  }
  .queue-row[draggable='true'] {
    cursor: grab;
  }
  .clue-primary-tag {
    margin-left: 6px;
    padding: 1px 6px;
    font-size: 10px;
    color: var(--hb-accent);
    background: rgb(255 92 138 / 12%);
    border: 1px solid rgb(255 92 138 / 30%);
    border-radius: 999px;
  }
  .clue-contrib {
    margin-left: 6px;
    font-size: 11px;
    color: var(--color-font-label);
  }
  .clue-weight {
    flex: none;
    height: 26px;
    padding: 0 8px;
    font-size: 12px;
    color: var(--color-font);
    cursor: pointer;
    background: var(--color-border);
    border: none;
    border-radius: 999px;
  }
  .cache-hint {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .source-row {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 8px 2px;
  }
  .source-name {
    display: flex;
    flex: 1;
    flex-flow: column nowrap;
    min-width: 0;
  }
  .source-platform {
    overflow: hidden;
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .source-sub {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .source-badges {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: flex-end;
  }
  .badge {
    padding: 1px 6px;
    font-size: 10px;
    white-space: nowrap;
    border-radius: 999px;

    &.ok {
      color: #16a34a;
      background: rgb(22 163 74 / 12%);
    }
    &.off {
      color: var(--color-font-label);
      background: rgb(128 128 128 / 12%);
      opacity: 0.75;
    }
  }
  .source-error {
    margin: -4px 0 8px;
    font-size: 11px;
    color: var(--color-font-label);
    word-break: break-all;
    opacity: 0.8;
  }
  .hint-meta {
    opacity: 0.75;
  }
  .queue-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .queue-singer {
    color: var(--color-font-label);
  }
  .queue-remove {
    flex: none;
    width: 28px;
    height: 28px;
    font-size: 16px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .panel-empty {
    padding: 20px 0;
    font-size: 13px;
    color: var(--color-font-label);
    text-align: center;
  }
  .report-line {
    margin: 10px 0;
    font-size: 13px;
    line-height: 1.6;
  }

  .building-box {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 16px;
    align-items: center;
    justify-content: center;
    color: var(--color-font-label);
  }
  .building-disc {
    width: 64px;
    height: 64px;
    background:
      radial-gradient(circle at center, var(--color-content-background) 0 12%, transparent 13%),
      conic-gradient(from 0deg, var(--color-primary) 0 70%, var(--color-primary-light-300-alpha-700) 70% 100%);
    border-radius: 50%;
    animation: building-spin 1.1s linear infinite;
  }
  .building-text {
    font-size: 13px;
  }
  @keyframes building-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .back-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    font-size: 20px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 50%;
    justify-self: start;
    &:active {
      background-color: var(--color-primary-background-hover);
    }
  }

  .topbar-right {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 2px;
    align-items: center;
    justify-self: end;
    white-space: nowrap;
  }
  .refresh-btn {
    display: inline-flex;
    flex: none;
    gap: 3px;
    align-items: center;
    padding: 6px 4px;
    font-size: 12px;
    white-space: nowrap;
    color: var(--color-font-label);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: none;

    :global(.svg-icon) {
      font-size: 11px;
    }
    &:active {
      color: var(--color-font);
    }
    &:disabled {
      cursor: default;
      opacity: 0.35;
    }
  }
  .exit-btn {
    flex: none;
    padding: 6px 4px;
    font-size: 12px;
    white-space: nowrap;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
    justify-self: end;
    &:active {
      color: var(--color-font);
    }
  }
  .zen-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    font-size: 15px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 50%;
    &:active {
      color: var(--color-font);
      background-color: var(--color-primary-background-hover);
    }
  }

  .seed-header {
    display: flex;
    flex-flow: column nowrap;
    gap: 1px;
    align-items: center;
    min-width: 0;
    text-align: center;
  }
  .seed-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-primary);
  }
  .seed-anchor {
    max-width: 56vw;
    overflow: hidden;
    font-size: 11px;
    color: var(--color-font-label);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mode-switch {
    display: flex;
    gap: 2px;
    justify-self: center;
    padding: 3px;
    white-space: nowrap;
    background-color: var(--color-primary-light-300-alpha-700);
    border-radius: 999px;
  }
  .mode-btn {
    padding: 6px 14px;
    font-size: 13px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 999px;
    transition: @transition-fast;
    transition-property: background-color, color;

    &.active {
      font-weight: 600;
      color: var(--color-primary);
      background-color: var(--color-content-background);
      box-shadow: 0 1px 3px rgb(0 0 0 / 12%);
    }
  }

  .content {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: flex-start;
    min-height: 0;
    padding: 4px 20px calc(34px + env(safe-area-inset-bottom, 0px));
  }

  .col-left,
  .col-right {
    display: contents;
  }

  .cover {
    width: min(46vw, 190px);
    aspect-ratio: 1 / 1;
    margin-bottom: 12px;
    overflow: hidden;
    border-radius: 14px;
    box-shadow: 0 10px 30px rgb(0 0 0 / 18%);

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: 14px;
    }
  }

  .info {
    max-width: 100%;
    text-align: center;
    .name {
      font-size: 18px;
      font-weight: 600;
      line-height: 1.3;
      overflow-wrap: break-word;
    }
    .singer {
      margin-top: 4px;
      font-size: 12px;
      color: var(--color-font-label);
    }
    .time {
      margin-top: 4px;
      font-size: 11px;
      color: var(--color-font-label);
      font-variant-numeric: tabular-nums;
      opacity: 0.85;
    }
    .reason {
      margin-top: 5px;
      font-size: 11px;
      line-height: 1.4;
      color: var(--color-font-label);
      opacity: 0.85;
    }
  }

  .heartbeat-chip {
    display: inline-flex;
    gap: 3px;
    align-items: center;
    padding: 3px 10px;
    margin-top: 12px;
    font-size: 11px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary-light-300-alpha-700);
    border-radius: 999px;
    transition: @transition-fast;
    transition-property: color, border-color, opacity;

    :global(.svg-icon) {
      font-size: 11px;
    }
    &:hover {
      color: var(--color-font);
      border-color: var(--color-primary);
    }
    &:active {
      opacity: 0.7;
    }
  }

  .transport {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 26px;
    align-items: center;
    justify-content: center;
    margin: 4px 0 0;
  }
  .tbtn {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px;
    font-size: 22px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 50%;

    &.main {
      font-size: 31px;
    }
    &:hover {
      opacity: 0.85;
    }
    &:active {
      opacity: 0.6;
    }
  }

  .lyric-box {
    flex: 1 1 0;
    width: min(100%, 460px);
    min-height: 190px;
    padding: 0;
    margin: 16px 0 12px;
    overflow-y: auto;
    overscroll-behavior: contain;
    cursor: pointer;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }
  .lyric-track {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    align-items: center;
    justify-content: center;
    min-height: 100%;
    padding: clamp(70px, 32%, 150px) 0;
  }
  .time-meta {
    opacity: 0.78;
  }
  .lyric-line {
    max-width: 100%;
    overflow: hidden;
    font-size: 15px;
    line-height: 1.45;
    color: var(--color-font-label);
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.72;
    transition:
      color 0.2s ease,
      opacity 0.2s ease;
    &.current {
      display: -webkit-box;
      font-size: 21px;
      font-weight: 600;
      line-height: 1.45;
      color: var(--color-primary);
      white-space: normal;
      opacity: 1;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    &.far-prev,
    &.far-next {
      font-size: 12px;
      opacity: 0.42;
    }
  }

  .actions {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 30px;
    align-items: flex-start;
    justify-content: center;
    width: min(100%, 380px);
    margin-top: 0;
  }
  .act-btn {
    display: flex;
    flex-flow: column nowrap;
    gap: 5px;
    align-items: center;
    justify-content: flex-start;
    min-width: 0;
    padding: 0;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;

    .icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 52px;
      font-size: 28px;
    }
    .label {
      font-size: 12px;
      line-height: 1.2;
      color: var(--color-font-label);
      white-space: nowrap;
    }
    &:active {
      opacity: 0.65;
    }
  }
  .volume-btn {
    display: none;
  }
  .play-btn .icon {
    font-size: 44px;
  }

  .heart-btn {
    :global(.music-heart-btn) {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 52px;
    }
    :global(.btn) {
      --size: 48px;
      width: 48px;
      height: 48px;
      padding: 0;
      font-size: 28px;
      color: var(--color-font);
    }
  }

  .hint {
    max-width: 80%;
    margin-top: 14px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--color-font-label);
    text-align: center;
  }

  .seed-row {
    display: flex;
    gap: 10px;
    justify-content: center;
    margin-top: 12px;
  }

  @media (max-width: 900px) and (max-height: 720px) {
    .content {
      padding-top: 2px;
      padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
    }
    .cover {
      width: min(36vw, 140px);
      margin-bottom: 6px;
    }
    .info .name {
      font-size: 16px;
    }
    .lyric-box {
      gap: 4px;
      min-height: 120px;
      margin: 10px 0 8px;
    }
    .lyric-track {
      gap: 4px;
      padding: 48px 0;
    }
    .lyric-line {
      font-size: 12px;
      &.current {
        font-size: 16px;
      }
      &.far-prev,
      &.far-next {
        display: none;
      }
    }
    .info .heartbeat-chip {
      margin-top: 8px;
      padding: 2px 8px;
    }
    .transport {
      gap: 20px;
      margin: 4px 0 0;
    }
    .tbtn {
      padding: 6px;
      font-size: 20px;
      &.main {
        font-size: 28px;
      }
    }
    .actions {
      gap: 24px;
      margin-top: 0;
    }
    .extra-links {
      margin-top: 10px;
    }
    .act-btn .icon {
      height: 44px;
      font-size: 24px;
    }
    .heart-btn :global(.music-heart-btn) {
      height: 44px;
    }
    .heart-btn :global(.btn) {
      --size: 42px;
      width: 42px;
      height: 42px;
      font-size: 24px;
    }
    .hint {
      margin-top: 10px;
    }
    .seed-row {
      margin-top: 8px;
    }
  }
  .seed-btn {
    display: flex;
    flex-flow: row nowrap;
    gap: 6px;
    align-items: center;
    padding: 7px 14px;
    font-size: 12px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary-light-300-alpha-700);
    border-radius: 999px;
    transition: @transition-fast;
    transition-property: color, border-color, opacity;
    &:hover {
      color: var(--color-font);
      border-color: var(--color-primary);
    }
    &:active {
      opacity: 0.7;
    }
  }
  .seed-tip {
    margin-top: 10px;
    font-size: 12px;
    color: var(--color-font-label);
    text-align: center;
  }

  .undo-bar {
    position: absolute;
    right: 16px;
    bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    left: 16px;
    z-index: 30;
    display: flex;
    flex-flow: row nowrap;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
    padding: 10px 10px 10px 16px;
    color: var(--color-font);
    background-color: var(--color-content-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 14px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 16%);
    animation: undo-slide-up 0.2s ease;
  }
  .undo-text {
    flex: auto;
    min-width: 0;
    font-size: 13px;
    line-height: 1.4;
    .mixin-ellipsis-1();
  }
  .undo-btn {
    flex: none;
    padding: 6px 16px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-primary);
    cursor: pointer;
    background-color: var(--color-primary-light-300-alpha-700);
    border: none;
    border-radius: 999px;

    &:active {
      opacity: 0.7;
    }
  }
  .skip-prompt-bar {
    bottom: calc(72px + env(safe-area-inset-bottom, 0px));
  }
  .skip-prompt-actions {
    display: inline-flex;
    flex: none;
    gap: 6px;
    align-items: center;
  }
  .undo-dismiss {
    flex: none;
    padding: 6px 10px;
    font-size: 13px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;

    &:active {
      opacity: 0.6;
    }
  }
  .sheet-mask {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: rgb(0 0 0 / 42%);
  }
  .dislike-sheet {
    width: 100%;
    max-width: 520px;
    max-height: 82%;
    padding: 14px 16px calc(14px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
    background: var(--color-content-background);
    border-radius: 18px 18px 0 0;
    animation: undo-slide-up 0.2s ease;
  }
  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .sheet-title {
    font-size: 15px;
    font-weight: 600;
  }
  .sheet-song {
    margin: 2px 0 10px;
    overflow: hidden;
    font-size: 12px;
    color: var(--color-font-label);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sheet-options {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
  }
  .sheet-opt {
    display: flex;
    flex-flow: column nowrap;
    gap: 1px;
    align-items: flex-start;
    padding: 9px 12px;
    text-align: left;
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 12px;

    &:active {
      border-color: var(--color-primary-alpha-500);
    }
  }
  .sheet-opt-title {
    font-size: 14px;
    color: var(--color-font);
  }
  .sheet-opt-sub {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .sheet-reasons {
    margin-top: 10px;
  }
  .sheet-reasons-label {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .sheet-reason-chips {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .reason-chip {
    padding: 4px 12px;
    font-size: 12px;
    color: var(--color-font-label);
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 999px;

    &.active {
      color: var(--color-primary);
      border-color: var(--color-primary);
    }
  }
  .taste-link {
    display: block;
    width: 100%;
    padding: 10px 0 2px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--color-primary);
    text-align: center;
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .taste-desc {
    margin: 2px 0 10px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .taste-heading {
    margin: 14px 0 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font);
  }
  .taste-row {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: 7px 2px;
    border-bottom: 1px solid var(--color-border);
  }
  .taste-row-text {
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    color: var(--color-font);
    text-overflow: ellipsis;
    white-space: nowrap;

    small {
      font-size: 11px;
      color: var(--color-font-label);
    }
  }
  .taste-row-btn {
    flex: none;
    padding: 3px 10px;
    font-size: 12px;
    color: var(--color-primary);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary-alpha-500);
    border-radius: 999px;

    &:active {
      opacity: 0.7;
    }
  }
  .taste-row-time {
    flex: none;
    font-size: 11px;
    color: var(--color-font-label);
  }
  .taste-empty {
    padding: 4px 2px;
    margin: 0;
    font-size: 12px;
    color: var(--color-font-label);
    opacity: 0.8;
  }
  @keyframes undo-slide-up {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (min-width: 901px) {
    .content {
      flex-flow: row nowrap;
      gap: 0;
      column-gap: clamp(32px, 5vw, 72px);
      align-items: center;
      justify-content: center;
      padding: 4px 40px calc(28px + env(safe-area-inset-bottom, 0px));
    }
    .col-left,
    .col-right {
      display: flex;
      flex-flow: column nowrap;
      align-items: center;
      min-width: 0;
    }
    .col-left {
      flex: none;
      width: clamp(220px, 26vw, 300px);
    }
    .col-right {
      flex: 0 1 600px;
      align-self: stretch;
      justify-content: center;
      min-height: 0;
      max-height: 100%;
    }
    .cover {
      width: 100%;
      margin-bottom: 14px;
    }
    .info {
      .name {
        font-size: 22px;
      }
      .singer {
        margin-top: 6px;
        font-size: 14px;
      }
      .time {
        margin-top: 4px;
        font-size: 12px;
      }
      .reason {
        font-size: 12px;
      }
    }
    .lyric-box {
      width: 100%;
      min-height: clamp(260px, 44vh, 440px);
      gap: 12px;
      margin: 0;
    }
    .lyric-track {
      gap: 12px;
      padding: clamp(100px, 30%, 170px) 0;
    }
    .lyric-line {
      font-size: 17px;
      &.current {
        font-size: 27px;
      }
      &.far-prev,
      &.far-next {
        font-size: 13px;
      }
    }
    .transport {
      gap: 30px;
      margin-top: 10px;
    }
    .tbtn {
      font-size: 24px;
      &.main {
        font-size: 34px;
      }
    }
    .actions {
      gap: 34px;
      width: auto;
      margin-top: 18px;
    }
    .volume-btn {
      display: flex;
      :global(.container) {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 50px;
        cursor: pointer;
      }
      :global(.icon) {
        width: 26px;
      }
    }
    .act-btn {
      .icon {
        height: 56px;
        font-size: 30px;
      }
      .label {
        font-size: 13px;
      }
    }
    .heart-btn :global(.music-heart-btn) {
      height: 56px;
    }
    .heart-btn :global(.btn) {
      --size: 52px;
      width: 52px;
      height: 52px;
      font-size: 30px;
    }
    .hint {
      max-width: 90%;
      margin-top: 16px;
      font-size: 13px;
    }
    .seed-row {
      margin-top: 14px;
    }
    .undo-bar {
      left: max(16px, calc(50% - 280px));
      right: max(16px, calc(50% - 280px));
    }
  }
  @media (min-width: 901px) and (max-height: 640px) {
    .col-left {
      width: clamp(200px, 32vh, 280px);
    }
    .cover {
      margin-bottom: 10px;
    }
    .info .name {
      font-size: 18px;
    }
    .lyric-box {
      min-height: 140px;
      gap: 8px;
    }
    .lyric-line.current {
      font-size: 20px;
    }
    .actions {
      margin-top: 12px;
    }
    .hint {
      margin-top: 10px;
    }
    .seed-row {
      margin-top: 8px;
    }
  }
  /* ================= 电台页 2026 视觉重做（沉浸氛围 + 玻璃质感 + 悬浮操作栏） ================= */
  .radio-page {
    --glass-bg: rgb(128 128 128 / 14%);
    --glass-bg: color-mix(in srgb, var(--color-content-background) 60%, transparent);
    --glass-border: rgb(128 128 128 / 16%);
    --glass-border: color-mix(in srgb, var(--color-font) 12%, transparent);
    --glass-shadow: 0 20px 50px rgb(0 0 0 / 22%), 0 2px 10px rgb(0 0 0 / 10%);
    --amb-a: rgba(99, 102, 241, 0.55);
    --amb-a: color-mix(in srgb, var(--color-primary) 62%, transparent);
    --amb-b: rgba(56, 189, 248, 0.4);
    --amb-b: color-mix(in srgb, var(--color-primary) 40%, transparent);
    --amb-c: rgba(168, 85, 247, 0.3);
    --amb-c: color-mix(in srgb, var(--color-primary) 26%, transparent);
    isolation: isolate;
    overflow: hidden;
    background-color: var(--color-content-background);
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', 'Helvetica Neue', Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .ambient-bg {
    position: absolute;
    inset: -25%;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .ambient-blob {
    position: absolute;
    width: 78vmax;
    height: 78vmax;
    border-radius: 50%;
    filter: blur(76px);
    will-change: transform;
    animation: ambient-drift 20s ease-in-out infinite alternate;
    transition: background 1.2s ease;
  }
  .ambient-blob.a {
    top: -34vmax;
    left: -26vmax;
    background: radial-gradient(circle at 36% 36%, var(--amb-a), transparent 66%);
    animation-duration: 22s;
  }
  .ambient-blob.b {
    right: -30vmax;
    bottom: -32vmax;
    background: radial-gradient(circle at 60% 40%, var(--amb-b), transparent 66%);
    animation-duration: 26s;
    animation-direction: alternate-reverse;
  }
  .ambient-blob.c {
    top: 16%;
    left: 24%;
    width: 56vmax;
    height: 56vmax;
    background: radial-gradient(circle at 50% 50%, var(--amb-c), transparent 68%);
    animation-duration: 18s;
    animation-delay: -6s;
  }
  .radio-page:not(.playing) .ambient-blob {
    animation-play-state: paused;
  }
  @keyframes ambient-drift {
    from {
      transform: translate3d(-3%, -2%, 0) scale(1);
    }
    to {
      transform: translate3d(4%, 3.5%, 0) scale(1.09);
    }
  }
  .topbar,
  .content,
  .building-box {
    position: relative;
    z-index: 1;
  }
  .topbar {
    padding: calc(8px + env(safe-area-inset-top, 0px)) 14px 2px;
    gap: 6px;
  }
  .back-btn,
  .zen-btn,
  .exit-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 34px;
    border-radius: 999px;
    color: var(--color-font);
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    box-shadow: 0 4px 14px rgb(0 0 0 / 10%);
    -webkit-backdrop-filter: blur(18px) saturate(160%);
    backdrop-filter: blur(18px) saturate(160%);
    transition:
      transform 0.16s ease,
      background-color 0.2s ease;
    &:active {
      transform: scale(0.92);
    }
  }
  .back-btn {
    width: 34px;
    padding: 0;
    font-size: 17px;
  }
  .zen-btn {
    width: 34px;
    padding: 0;
    font-size: 16px;
  }
  .exit-btn {
    padding: 0 14px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-font-label);
    letter-spacing: 0.01em;
  }
  .top-progress {
    position: absolute;
    right: 16px;
    bottom: -2px;
    left: 16px;
    height: 2px;
    overflow: hidden;
    pointer-events: none;
    background: color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 999px;
  }
  .top-progress span {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, var(--color-primary), color-mix(in srgb, var(--color-primary) 45%, #ffffff));
    border-radius: inherit;
    box-shadow: 0 0 10px color-mix(in srgb, var(--color-primary) 70%, transparent);
    transition: width 0.3s linear;
  }
  .heartbeat-clue-pill {
    background: color-mix(in srgb, #ff5c8a 16%, transparent);
    border-color: color-mix(in srgb, #ff5c8a 34%, transparent);
    box-shadow: 0 6px 24px rgb(255 92 138 / 20%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    backdrop-filter: blur(18px) saturate(150%);
  }
  .scene-pill {
    background: color-mix(in srgb, var(--color-primary) 16%, transparent);
    border-color: color-mix(in srgb, var(--color-primary) 34%, transparent);
    box-shadow: 0 6px 24px color-mix(in srgb, var(--color-primary) 20%, transparent);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    backdrop-filter: blur(18px) saturate(150%);
  }
  .content {
    padding: 2px 16px calc(10px + env(safe-area-inset-bottom, 0px));
    gap: 0;
  }
  .col-left {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    align-items: center;
    width: 100%;
    touch-action: pan-y;
  }
  .cover-wrap {
    position: relative;
    flex: none;
    width: min(58vw, 232px);
    transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
    will-change: transform;
    &.swiping {
      transition: none;
    }
    &::before {
      position: absolute;
      inset: 8% 6% -10%;
      z-index: -1;
      content: '';
      background: radial-gradient(closest-side, var(--amb-b), transparent 76%);
      filter: blur(28px);
      opacity: 0.9;
      border-radius: 50%;
    }
  }
  .cover {
    width: 100%;
    margin-bottom: 0;
    border-radius: 24px;
    box-shadow:
      0 30px 60px -18px rgb(0 0 0 / 46%),
      0 12px 24px -10px rgb(0 0 0 / 28%),
      0 0 0 1px rgb(255 255 255 / 7%) inset;
    animation: cover-enter 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
    :global(.pic) {
      border-radius: 24px;
    }
  }
  .radio-page.playing .cover {
    animation:
      cover-enter 0.55s cubic-bezier(0.22, 1, 0.36, 1) both,
      cover-breathe 5.2s ease-in-out 0.6s infinite alternate;
  }
  @keyframes cover-enter {
    from {
      opacity: 0;
      transform: scale(0.93) translateY(8px);
    }
    to {
      opacity: 1;
      transform: scale(1) translateY(0);
    }
  }
  @keyframes cover-breathe {
    from {
      transform: scale(1.01);
      box-shadow:
        0 30px 60px -18px rgb(0 0 0 / 42%),
        0 10px 24px -10px rgb(0 0 0 / 24%),
        0 0 0 1px rgb(255 255 255 / 7%) inset;
    }
    to {
      transform: scale(1.024);
      box-shadow:
        0 36px 74px -18px color-mix(in srgb, var(--amb-b) 85%, transparent),
        0 12px 28px -10px rgb(0 0 0 / 26%),
        0 0 0 1px rgb(255 255 255 / 9%) inset;
    }
  }
  .info {
    margin-top: 14px;
    .track-meta {
      animation: meta-enter 0.4s cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .name {
      font-size: 21px;
      font-weight: 650;
      letter-spacing: -0.015em;
      line-height: 1.28;
    }
    .singer {
      margin-top: 5px;
      font-size: 13px;
      letter-spacing: 0.005em;
    }
    .time {
      margin-top: 6px;
      font-size: 11px;
      letter-spacing: 0.03em;
      opacity: 0.72;
    }
    .reason {
      margin-top: 6px;
      font-size: 11px;
      opacity: 0.78;
    }
  }
  @keyframes meta-enter {
    from {
      opacity: 0;
      transform: translateY(7px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  .heartbeat-chip {
    margin-top: 12px;
    padding: 6px 14px;
    font-size: 12px;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    box-shadow: 0 4px 14px rgb(0 0 0 / 8%);
    -webkit-backdrop-filter: blur(16px) saturate(150%);
    backdrop-filter: blur(16px) saturate(150%);
    transition:
      transform 0.16s ease,
      background-color 0.2s ease,
      color 0.2s ease;
    &:active {
      transform: scale(0.94);
    }
    &:hover {
      color: var(--color-font);
      border-color: color-mix(in srgb, var(--color-primary) 42%, transparent);
      opacity: 1;
    }
  }
  .lyric-box {
    position: relative;
    margin: 14px 0 12px;
    min-height: 190px;
    -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 10%, #000 90%, transparent 100%);
    mask-image: linear-gradient(to bottom, transparent 0, #000 10%, #000 90%, transparent 100%);
  }
  /* 暂停视觉反馈：歌词变淡 + 中央播放提示，避免误触歌词暂停后毫无察觉 */
  .lyric-box.paused .lyric-track {
    opacity: 0.22;
    filter: blur(0.4px);
    transition:
      opacity 0.25s ease,
      filter 0.25s ease;
  }
  .lyric-paused-hint {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 2;
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    align-items: center;
    pointer-events: none;
    transform: translate(-50%, -50%);
    animation: paused-hint-in 0.25s ease both;
  }
  .lyric-paused-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 58px;
    height: 58px;
    color: var(--color-font);
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 50%;
    box-shadow: var(--glass-shadow);
    -webkit-backdrop-filter: blur(22px) saturate(160%);
    backdrop-filter: blur(22px) saturate(160%);
    animation: paused-hint-pulse 1.8s ease-in-out infinite;
  }
  .lyric-paused-text {
    padding: 5px 13px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-font);
    letter-spacing: 0.02em;
    white-space: nowrap;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 999px;
    box-shadow: var(--glass-shadow);
    -webkit-backdrop-filter: blur(22px) saturate(160%);
    backdrop-filter: blur(22px) saturate(160%);
  }
  @keyframes paused-hint-in {
    from {
      opacity: 0;
      transform: translate(-50%, -50%) scale(0.88);
    }
    to {
      opacity: 1;
      transform: translate(-50%, -50%) scale(1);
    }
  }
  @keyframes paused-hint-pulse {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.06);
    }
  }
  .lyric-track {
    gap: 10px;
    padding: clamp(84px, 34%, 170px) 0;
  }
  .lyric-line {
    flex: none;
    font-size: 15px;
    letter-spacing: 0.01em;
    opacity: 0.55;
    transition:
      color 0.35s ease,
      opacity 0.35s ease,
      transform 0.35s cubic-bezier(0.22, 1, 0.36, 1);
    &.prev,
    &.next {
      opacity: 0.72;
    }
    &.far-prev,
    &.far-next {
      font-size: 12px;
      opacity: 0.3;
    }
    &.current {
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--color-font);
      transform: scale(1.02);
      text-shadow: 0 2px 24px color-mix(in srgb, var(--amb-b) 60%, transparent);
    }
  }
  .dock {
    flex: none;
    width: min(100%, 440px);
    padding: 10px 16px 6px;
    margin-top: 0;
    margin-bottom: 14px;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 30px;
    box-shadow: var(--glass-shadow);
    -webkit-backdrop-filter: blur(24px) saturate(170%);
    backdrop-filter: blur(24px) saturate(170%);
  }
  .dock .actions {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
    align-items: end;
    width: 100%;
    margin: 0;
  }
  .dock .act-btn {
    align-items: center;
    justify-content: center;
    gap: 4px;
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
    &:active {
      transform: scale(0.9);
    }
    .icon {
      height: 40px;
      font-size: 23px;
    }
    .label {
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.01em;
    }
  }
  .dock .heart-btn :global(.music-heart-btn) {
    display: flex;
    align-items: center;
    height: 40px;
  }
  .dock .heart-btn :global(.btn) {
    --size: 38px !important;
    width: 38px !important;
    height: 38px !important;
    padding: 4px !important;
    font-size: 23px !important;
  }
  .dock .extra-links {
    display: flex;
    flex-wrap: nowrap;
    gap: 4px;
    justify-content: space-between;
    width: 100%;
    padding-top: 7px;
    margin-top: 6px;
    border-top: 1px solid color-mix(in srgb, var(--color-font) 9%, transparent);
  }
  .dock .extra-link {
    flex: none;
    padding: 2px;
    font-size: 11px;
    white-space: nowrap;
    opacity: 0.72;
    transition:
      opacity 0.2s ease,
      color 0.2s ease;
    &:active {
      opacity: 0.45;
    }
  }
  @media (max-width: 380px) {
    .dock {
      padding-right: 12px;
      padding-left: 12px;
    }
    .dock .extra-links {
      gap: 2px;
    }
    .dock .extra-link {
      padding: 2px 0;
      font-size: 10px;
    }
  }
  .radio-page.heartbeat-page {
    background:
      radial-gradient(120% 55% at 50% 0%, rgb(255 92 138 / 16%), transparent 70%),
      var(--color-content-background);
    .ambient-blob.hb {
      top: 4%;
      right: -30vmax;
      bottom: auto;
      width: 64vmax;
      height: 64vmax;
      background: radial-gradient(circle at 50% 50%, rgb(255 92 138 / 42%), transparent 68%);
      filter: blur(60px);
      animation-duration: 11s;
    }
    .cover {
      box-shadow:
        0 30px 70px -16px rgb(255 92 138 / 42%),
        0 12px 24px -10px rgb(0 0 0 / 26%),
        0 0 0 1px rgb(255 255 255 / 8%) inset;
    }
    .hb-mini {
      padding: 5px 11px;
      font-size: 11px;
      color: var(--hb-accent);
      background: color-mix(in srgb, #ff5c8a 14%, transparent);
      border: 1px solid color-mix(in srgb, #ff5c8a 32%, transparent);
      border-radius: 999px;
      box-shadow: 0 4px 14px rgb(255 92 138 / 14%);
      -webkit-backdrop-filter: blur(14px);
      backdrop-filter: blur(14px);
    }
  }
  .hb-particles {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
    i {
      position: absolute;
      bottom: -24px;
      width: 9px;
      height: 9px;
      background: radial-gradient(circle at 35% 35%, #ffb3c8, rgb(255 92 138 / 0%) 72%);
      border-radius: 50%;
      opacity: 0;
      animation: hb-rise 10s linear infinite;
      &:nth-child(1) {
        left: 8%;
        animation-delay: 0s;
      }
      &:nth-child(2) {
        left: 24%;
        width: 6px;
        height: 6px;
        animation-delay: 2.4s;
      }
      &:nth-child(3) {
        left: 42%;
        animation-delay: 4.8s;
      }
      &:nth-child(4) {
        left: 58%;
        width: 7px;
        height: 7px;
        animation-delay: 1.2s;
      }
      &:nth-child(5) {
        left: 74%;
        animation-delay: 6.2s;
      }
      &:nth-child(6) {
        left: 88%;
        width: 6px;
        height: 6px;
        animation-delay: 3.4s;
      }
    }
  }
  @keyframes hb-rise {
    0% {
      transform: translateY(0) scale(0.6);
      opacity: 0;
    }
    12% {
      opacity: 0.9;
    }
    100% {
      transform: translateY(-96vh) scale(1.1);
      opacity: 0;
    }
  }
  @media (min-width: 901px) {
    .content {
      flex-flow: row nowrap;
      gap: clamp(40px, 5vw, 86px);
      align-items: center;
      justify-content: center;
      padding: 10px 44px calc(20px + env(safe-area-inset-bottom, 0px));
    }
    .col-left {
      width: clamp(250px, 27vw, 330px);
      padding: 18px 18px 16px;
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      border-radius: 30px;
      box-shadow: var(--glass-shadow);
      -webkit-backdrop-filter: blur(24px) saturate(170%);
      backdrop-filter: blur(24px) saturate(170%);
    }
    .cover-wrap {
      width: 100%;
    }
    .info {
      margin-top: 16px;
      .name {
        font-size: 23px;
      }
      .singer {
        font-size: 14px;
      }
    }
    .col-right {
      display: flex;
      flex: 1 1 auto;
      flex-flow: column nowrap;
      align-items: center;
      width: auto;
      max-width: 640px;
      min-height: 0;
      max-height: 100%;
      align-self: stretch;
      justify-content: center;
    }
    .lyric-box {
      width: 100%;
      min-height: 0;
      margin: 0 0 12px;
    }
    .lyric-track {
      gap: 13px;
      padding: clamp(120px, 34%, 200px) 0;
    }
    .lyric-line {
      font-size: 17px;
      &.current {
        font-size: 28px;
      }
    }
    .dock {
      width: 100%;
      max-width: 560px;
      margin-bottom: 8px;
    }
    .dock .act-btn .icon {
      height: 46px;
      font-size: 25px;
    }
    .dock .act-btn .label {
      font-size: 12px;
    }
    .dock .heart-btn :global(.music-heart-btn) {
      height: 46px;
    }
    .dock .heart-btn :global(.btn) {
      --size: 44px !important;
      width: 44px !important;
      height: 44px !important;
      font-size: 25px !important;
    }
  }
  @media (max-width: 900px) and (max-height: 720px) {
    .content {
      padding-top: 0;
      padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
    }
    .cover-wrap {
      width: min(40vw, 156px);
    }
    .info {
      margin-top: 10px;
      .name {
        font-size: 17px;
      }
    }
    .lyric-box {
      margin: 8px 0;
      min-height: 120px;
    }
    .lyric-track {
      gap: 4px;
      padding: 44px 0;
    }
    .lyric-line.current {
      font-size: 17px;
    }
    .dock {
      padding: 8px 12px 4px;
      margin-bottom: 8px;
    }
    .dock .act-btn .icon {
      height: 34px;
      font-size: 20px;
    }
    .dock .heart-btn :global(.music-heart-btn) {
      height: 34px;
    }
    .dock .heart-btn :global(.btn) {
      --size: 32px !important;
      width: 32px !important;
      height: 32px !important;
      font-size: 20px !important;
    }
    .dock .extra-links {
      padding-top: 5px;
      margin-top: 4px;
    }
  }
  @media (min-width: 901px) and (max-height: 640px) {
    .col-left {
      width: clamp(210px, 30vh, 270px);
      padding: 14px;
    }
    .cover-wrap {
      width: 100%;
    }
    .lyric-track {
      padding: clamp(80px, 26%, 130px) 0;
      gap: 8px;
    }
    .lyric-line.current {
      font-size: 21px;
    }
    .dock {
      padding: 8px 14px 4px;
      margin-bottom: 4px;
    }
    .dock .act-btn .icon {
      height: 38px;
      font-size: 22px;
    }
  }
  /* ---- 心动模式专属：极光 + 雷达脉冲 + 线索可视化 ---- */
  .hb-aurora {
    position: absolute;
    inset: -25%;
    z-index: 0;
    pointer-events: none;
    opacity: 0.5;
    background: conic-gradient(
      from 0deg at 50% 32%,
      transparent 0deg,
      rgb(255 92 138 / 34%) 46deg,
      transparent 96deg,
      rgb(168 85 247 / 26%) 168deg,
      transparent 222deg,
      rgb(255 120 190 / 28%) 292deg,
      transparent 360deg
    );
    filter: blur(64px);
    animation: hb-aurora-spin 26s linear infinite;
  }
  @keyframes hb-aurora-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .heartbeat-page .cover-wrap::after {
    position: absolute;
    inset: -12%;
    z-index: -1;
    pointer-events: none;
    content: '';
    border: 1px solid rgb(255 92 138 / 38%);
    border-radius: 50%;
    animation: hb-radar 3.2s ease-out infinite;
  }
  @keyframes hb-radar {
    0% {
      transform: scale(0.86);
      opacity: 0.85;
    }
    100% {
      transform: scale(1.2);
      opacity: 0;
    }
  }
  .clue-card {
    padding: 12px 12px 10px;
    margin: 8px 0;
    background: color-mix(in srgb, var(--color-content-background) 66%, transparent);
    border: 1px solid color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 16px;
    box-shadow: 0 8px 20px rgb(0 0 0 / 8%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    backdrop-filter: blur(18px) saturate(150%);
  }
  .clue-head {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  .clue-title {
    display: flex;
    flex: 1;
    gap: 5px;
    align-items: center;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .clue-pulse {
    flex: none;
    width: 8px;
    height: 8px;
    background: #ff5c8a;
    border-radius: 50%;
    box-shadow: 0 0 0 0 rgb(255 92 138 / 55%);
    animation: clue-pulse 1.8s ease-out infinite;
  }
  @keyframes clue-pulse {
    0% {
      box-shadow: 0 0 0 0 rgb(255 92 138 / 55%);
    }
    100% {
      box-shadow: 0 0 0 8px rgb(255 92 138 / 0%);
    }
  }
  .clue-viz {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    margin-top: 9px;
  }
  .clue-bar-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .clue-viz-label {
    flex: none;
    width: 34px;
    font-size: 10px;
    color: var(--color-font-label);
    opacity: 0.8;
  }
  .clue-viz-num {
    flex: none;
    min-width: 40px;
    font-size: 10px;
    color: var(--color-font-label);
    text-align: right;
    opacity: 0.8;
  }
  .clue-bar {
    position: relative;
    flex: 1;
    height: 5px;
    overflow: hidden;
    background: color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 999px;
    > span {
      display: block;
      height: 100%;
      background: linear-gradient(90deg, #ff5c8a, #ff9bb8);
      border-radius: inherit;
      transition: width 0.4s cubic-bezier(0.22, 1, 0.36, 1);
    }
    &.contrib > span {
      background: linear-gradient(90deg, #a855f7, #d8b4fe);
    }
  }

  .feedback-hint {
    margin-top: 4px;
    font-size: 11px;
    color: var(--color-primary);
  }

  .theme-row {
    display: flex;
    flex: none;
    gap: 6px;
    align-items: center;
    justify-content: center;
    margin-top: 8px;
  }
  .theme-trigger {
    display: inline-flex;
    flex: 0 1 auto;
    gap: 4px;
    align-items: center;
    max-width: 32%;
    min-width: 0;
    padding: 5px 10px;
    font-size: 12px;
    color: var(--color-font-label);
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 999px;
    transition:
      color 0.2s ease,
      border-color 0.2s ease;

    &:active {
      color: var(--color-primary);
      border-color: var(--color-primary-alpha-500);
    }
    &.active {
      color: var(--color-primary);
      border-color: var(--color-primary-alpha-500);
    }
  }
  .theme-trigger-label {
    flex: none;
    font-weight: 600;
  }
  .theme-trigger-value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .theme-trigger-caret {
    flex: none;
    font-size: 10px;
    opacity: 0.7;
  }
  .theme-desc {
    margin: 4px 0 12px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .theme-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .theme-option {
    padding: 9px 4px;
    font-size: 13px;
    color: var(--color-font);
    white-space: nowrap;
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 10px;
    transition:
      color 0.2s ease,
      border-color 0.2s ease,
      background-color 0.2s ease;

    &:active {
      border-color: var(--color-primary-alpha-500);
    }
    &.active {
      color: var(--color-primary);
      background: color-mix(in srgb, var(--color-primary) 12%, transparent);
      border-color: var(--color-primary);
    }
  }
  .played-timeline {
    flex: none;
    padding-bottom: 8px;
    margin-bottom: 8px;
    border-bottom: 1px dashed var(--color-primary-alpha-700);
  }
  .played-title {
    padding: 2px 2px 6px;
    font-size: 12px;
    color: var(--color-primary);
  }
  .played-empty {
    padding: 8px 2px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .panel-action.active {
    color: var(--color-primary);
  }
</style>
