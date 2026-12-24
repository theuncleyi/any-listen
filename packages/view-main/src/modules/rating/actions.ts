import { showNotify } from '@/components/apis/notify'
import { getMusicRatings, setMusicRating as ipcSetMusicRating } from '@/shared/ipc/list'

import { ratingState } from './state.svelte'

export const loadMusicRatings = async () => {
  try {
    ratingState.ratings = await getMusicRatings()
    ratingState.loaded = true
  } catch (err) {
    console.error('load music ratings failed:', err)
  }
}

export const setRating = async (musicId: string, rating: number) => {
  const prev = ratingState.ratings[musicId] ?? 0
  if (prev === rating) return
  if (rating > 0) ratingState.ratings[musicId] = rating
  else delete ratingState.ratings[musicId]
  try {
    await ipcSetMusicRating(musicId, rating)
  } catch (err) {
    if (prev > 0) ratingState.ratings[musicId] = prev
    else delete ratingState.ratings[musicId]
    showNotify(`保存评分失败：${(err as Error).message}`)
  }
}

export const toggleRatingFilter = (key: string) => {
  const index = ratingState.selected.indexOf(key)
  if (index > -1) ratingState.selected.splice(index, 1)
  else ratingState.selected.push(key)
}
