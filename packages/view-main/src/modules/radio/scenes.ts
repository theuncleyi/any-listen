// 场景电台：按曲风从手机收藏里挑种子歌开启心动电台
import { LIST_IDS } from '@any-listen/common/constants'

import { showNotify } from '@/components/apis/notify'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { primeAudioElement } from '@/plugins/player'

import { inferStyleFromSinger, showRadioFeedbackHint, startHeartbeatRadio } from './actions'

export interface RadioScene {
  key: string
  label: string
}
export const RADIO_SCENES: RadioScene[] = [
  { key: 'guofeng', label: '古风' },
  { key: 'cantonese', label: '粤语' },
  { key: 'pop', label: '华语' },
  { key: 'western', label: '欧美' },
  { key: 'rap', label: '说唱' },
]

export const startSceneRadio = async (styleKey: string) => {
  primeAudioElement()
  const label = RADIO_SCENES.find((scene) => scene.key === styleKey)?.label ?? '场景'
  const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
  const styleSongs = loveSongs.filter((song) => inferStyleFromSinger(song.singer) === styleKey)
  const pool = styleSongs.length ? styleSongs : loveSongs
  if (!pool.length) {
    showNotify(`先在手机收藏里收藏几首喜欢的歌，再开启「${label}」场景电台`)
    return
  }
  const clue = pool[Math.floor(Math.random() * pool.length)]
  if (!clue) return
  showRadioFeedbackHint(`场景电台 · ${label}`)
  await startHeartbeatRadio(clue)
}
