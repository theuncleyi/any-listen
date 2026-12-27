// 电台歌词：当前句定位 + 自动居中 + 上下滑动选句（松手跳到该句时间）
import { fromStore } from 'svelte/store'

import { lyricLines } from '@/modules/lyric/reactive.svelte'
import { seekTo } from '@/modules/player/actions'
import { playMusicInfo, progress } from '@/modules/player/reactive.svelte'
import { playerState } from '@/modules/player/store/state'

export const useRadioLyric = () => {
  const lyricsStore = fromStore(lyricLines)
  const progressStore = fromStore(progress)
  const playMusicInfoStore = fromStore(playMusicInfo)

  // 用播放进度直接定位当前歌词句，避免依赖歌词库定时器（锁屏/后台或刚切歌时会丢行）
  const lyricActiveIndex = $derived.by(() => {
    const lines = lyricsStore.current
    if (!lines.length) return -1
    const nowMs = progressStore.current.nowPlayTime * 1000
    let idx = -1
    for (let i = 0; i < lines.length; i++) {
      const time = lines[i]?.time ?? 0
      if (time <= nowMs) idx = i
      else break
    }
    return idx < 0 ? 0 : idx
  })
  const lyricDisplayLines = $derived.by(() => {
    const lines = lyricsStore.current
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
    const line = lyricsStore.current[idx]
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
    const songId = playMusicInfoStore.current?.musicInfo?.id
    const lines = lyricsStore.current
    void songId
    void lines
    if (Date.now() < lyricAutoSuspendUntil) return
    requestAnimationFrame(() => {
      if (Date.now() >= lyricAutoSuspendUntil) centerLyricLine(idx, true)
    })
  })

  const cleanup = () => {
    if (lyricGestureTimer != null) window.clearTimeout(lyricGestureTimer)
    if (lyricUserTimer != null) window.clearTimeout(lyricUserTimer)
  }
  return {
    get lyricScrollEl() {
      return lyricScrollEl
    },
    set lyricScrollEl(el: HTMLDivElement | null) {
      lyricScrollEl = el
    },
    get lyricDisplayLines() {
      return lyricDisplayLines
    },
    lyricLinePos,
    handleLyricGesture,
    handleLyricUserScroll,
    cleanup,
  }
}
