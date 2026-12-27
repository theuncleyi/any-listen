// 封面取色：生成沉浸式氛围背景（拿不到跨域像素时回退主题色）
import { fromStore } from 'svelte/store'

import { extractAmbientColors } from '@/modules/radio/ambient'
import { musicInfo } from '@/modules/player/reactive.svelte'

export const useRadioAmbient = () => {
  const musicInfoStore = fromStore(musicInfo)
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
    const pic = musicInfoStore.current?.pic
    void updateAmbientColors(pic)
  })
  const ambientStyle = $derived(
    [ambA ? `--amb-a:${ambA}` : '', ambB ? `--amb-b:${ambB}` : '', ambC ? `--amb-c:${ambC}` : '']
      .filter(Boolean)
      .join(';')
  )
  return {
    get ambientStyle() {
      return ambientStyle
    },
  }
}
