// 场景电台：按曲风开启限定风格的电台（复用电台引擎的场景模式，不是心动模式）
import { primeAudioElement } from '@/plugins/player'

import { showRadioFeedbackHint, startRadio } from './actions'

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

export const getSceneLabel = (styleKey: string | null): string =>
  styleKey ? (RADIO_SCENES.find((scene) => scene.key === styleKey)?.label ?? styleKey) : ''

export const startSceneRadio = async (styleKey: string) => {
  const scene = RADIO_SCENES.find((item) => item.key === styleKey)
  if (!scene) return
  // 在用户点击的手势回调栈内同步激活音频元素，避免 await 之后丢失自动播放权限
  primeAudioElement()
  showRadioFeedbackHint(`场景电台 · ${scene.label}`)
  await startRadio({ scene: scene.key })
}
