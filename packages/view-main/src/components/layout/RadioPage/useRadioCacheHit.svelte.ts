// 当前播放来源标签 / 离线缓存命中检测
import { fromStore } from 'svelte/store'

import { hasOfflineTrack } from '@/modules/offlineCache/audioCache'
import { playMusicInfo } from '@/modules/player/reactive.svelte'
import { getSongPlatform } from '@/modules/radio/platformHealth'

const PLATFORM_LABELS: Record<string, string> = {
  kugou: '酷狗',
  qq: 'QQ音乐',
  kuwo: '酷我',
  netease: '网易云',
  qishui: '汽水',
  migu: '咪咕',
  bilibili: 'B站',
}

export const useRadioCacheHit = () => {
  const playMusicInfoStore = fromStore(playMusicInfo)
  const playingPlatformLabel = $derived.by(() => {
    const info = playMusicInfoStore.current?.musicInfo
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
          if (playMusicInfoStore.current?.musicInfo?.id === id) cacheHit = has
        })
        .catch(() => {})
    }, 1500)
  }
  $effect(() => {
    const id = playMusicInfoStore.current?.musicInfo?.id
    cacheHit = false
    checkCacheHit(id)
  })
  const cleanup = () => {
    if (cacheCheckTimer != null) window.clearTimeout(cacheCheckTimer)
  }
  return {
    get playingPlatformLabel() {
      return playingPlatformLabel
    },
    get cacheHit() {
      return cacheHit
    },
    cleanup,
  }
}
