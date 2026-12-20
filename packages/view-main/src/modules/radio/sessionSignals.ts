import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'

import { radioState } from './state.svelte'

const FAST_SKIP_MS = 15000

const normalize = (val?: string) => (val ?? '').trim().toLocaleLowerCase()
const splitSingerNames = (singer?: string) =>
  (singer ?? '')
    .split(/[、,，&/／;；]+/)
    .map((s) => normalize(s))
    .filter(Boolean)
const songKeyOf = (info: { name?: string; singer?: string }) => `${normalize(info.name)}::${normalize(info.singer)}`

const singerPenalty = new Map<string, number>()
const songPenalty = new Map<string, number>()

interface TrackedTrack {
  itemId?: string
  name: string
  singer: string
  startedAt: number
  ended: boolean
}
let tracked: TrackedTrack | null = null
let ignoreFastSkipItemId: string | null = null

export const ignoreNextFastSkip = () => {
  ignoreFastSkipItemId = playerState.playMusicInfo?.itemId ?? null
}

export const resetSessionSignals = () => {
  singerPenalty.clear()
  songPenalty.clear()
  tracked = null
  ignoreFastSkipItemId = null
}

export const getSessionMultiplier = (song: { name?: string; singer?: string }) => {
  let mult = 1
  if (songPenalty.has(songKeyOf(song))) mult *= 0.25
  if (splitSingerNames(song.singer).some((s) => singerPenalty.has(s))) mult *= 0.5
  return mult
}

const trackCurrent = () => {
  const info = playerState.playMusicInfo
  if (!info) {
    tracked = null
    return
  }
  tracked = {
    itemId: info.itemId,
    name: info.musicInfo.name ?? '',
    singer: info.musicInfo.singer ?? '',
    startedAt: Date.now(),
    ended: false,
  }
}

let inited = false
export const initSessionSignals = () => {
  if (inited) return
  inited = true
  playerEvent.on('musicChanged', () => {
    if (!playerState.inited) return
    if (
      radioState.active &&
      tracked &&
      tracked.itemId !== playerState.playMusicInfo?.itemId &&
      !tracked.ended &&
      tracked.itemId !== ignoreFastSkipItemId &&
      Date.now() - tracked.startedAt < FAST_SKIP_MS
    ) {
      songPenalty.set(songKeyOf(tracked), (songPenalty.get(songKeyOf(tracked)) ?? 0) + 1)
      for (const s of splitSingerNames(tracked.singer)) singerPenalty.set(s, (singerPenalty.get(s) ?? 0) + 1)
      console.log('[radio] fast-skip', tracked.name, tracked.singer)
    }
    ignoreFastSkipItemId = null
    if (radioState.active) trackCurrent()
    else tracked = null
  })
  playerEvent.on('playerEnded', () => {
    if (tracked) tracked.ended = true
  })
  playerEvent.on('playerError', () => {
    if (tracked) tracked.ended = true
  })
}
