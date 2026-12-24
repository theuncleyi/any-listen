import { onRelease } from '@/modules/app/shared'
import { onSettingChanged } from '@/modules/setting/shared'
import { settingState } from '@/modules/setting/store/state'
import {
  getAudioContext,
  getCurrentTime,
  getEffectiveVolume,
  getOutputAnalyser,
  isAudioPaused,
  onTimeupdate,
  resumeAudioContext,
  setVolumeNormalizeGain,
} from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'

import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'
import { playerState } from '../store/state'

const STORAGE_PREFIX = 'anylisten-volnorm-'
const TARGET_RMS = 0.12
const SAMPLE_LIMIT = 24
let enabled = false
let currentMusicId = ''
let sampleCount = 0
let sumSq = 0
let settled = false
const cache = new Map<string, number>()

const loadCachedGain = (id: string): number | null => {
  if (cache.has(id)) return cache.get(id)!
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + id)
    if (!raw) return null
    const val = Number(raw)
    if (!Number.isFinite(val)) return null
    cache.set(id, val)
    return val
  } catch {
    return null
  }
}
const saveCachedGain = (id: string, gain: number) => {
  cache.set(id, gain)
  if (cache.size > 500) cache.delete(cache.keys().next().value as string)
  try {
    localStorage.setItem(STORAGE_PREFIX + id, String(Number(gain.toFixed(3))))
  } catch {}
}

const resetSampling = (id: string) => {
  currentMusicId = id
  sampleCount = 0
  sumSq = 0
  settled = false
  if (!enabled) {
    setVolumeNormalizeGain(1)
    return
  }
  const cached = id ? loadCachedGain(id) : null
  if (cached != null) {
    setVolumeNormalizeGain(cached)
    settled = true
  } else {
    setVolumeNormalizeGain(1)
  }
}

const sampleLoudness = () => {
  if (!enabled || settled) return
  const id = playerState.playMusicInfo?.musicInfo.id ?? ''
  if (!id || id !== currentMusicId) return
  if (isAudioPaused() || playerState.volume <= 0 || playerState.volumeMute) return
  // 跳过切歌淡入与曲目最开始的不稳定片段
  if (getCurrentTime() < 0.8) return
  const ctx = getAudioContext()
  if (!ctx) return
  if (ctx.state !== 'running') {
    void resumeAudioContext()
    return
  }
  const analyser = getOutputAnalyser()
  if (!analyser) return
  try {
    const buf = new Uint8Array(analyser.fftSize)
    analyser.getByteTimeDomainData(buf)
    let sum = 0
    for (let i = 0; i < buf.length; i++) {
      const v = ((buf[i] ?? 128) - 128) / 128
      sum += v * v
    }
    const rms = Math.sqrt(sum / buf.length)
    // 元素音量会等比影响分析读数，按当前有效音量折算回满音量下的响度
    const normalizedRms = rms / Math.max(0.15, getEffectiveVolume())
    if (normalizedRms < 0.001) return
    sumSq += normalizedRms * normalizedRms
    sampleCount++
    if (sampleCount < 4) return
    const avgRms = Math.sqrt(sumSq / sampleCount)
    const gain = Math.min(1.7, Math.max(0.55, TARGET_RMS / avgRms))
    setVolumeNormalizeGain(gain)
    if (sampleCount >= SAMPLE_LIMIT) {
      settled = true
      saveCachedGain(id, gain)
    }
  } catch {}
}

let unregistered = createUnsubscriptionSet()
export const initVolumeNormalize = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    enabled = settingState.setting['player.isVolumeNormalize']
    unregistered.register((unregistered) => {
      unregistered.add(
        onSettingChanged('player.isVolumeNormalize', (val) => {
          enabled = val
          resetSampling(playerState.playMusicInfo?.musicInfo.id ?? '')
        })
      )
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          resetSampling(playerState.playMusicInfo?.musicInfo.id ?? '')
        })
      )
      unregistered.add(
        onTimeupdate(() => {
          sampleLoudness()
        })
      )
    })
    resetSampling(playerState.playMusicInfo?.musicInfo.id ?? '')
  })
}
