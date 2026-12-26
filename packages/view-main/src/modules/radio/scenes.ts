// 场景电台：按曲风开启限定风格的电台（复用电台引擎的场景模式，不是心动模式）
import { primeAudioElement } from '@/plugins/player'

import { showRadioFeedbackHint, startRadio } from './actions'
import { getScene, getSceneLabel } from './themes'

export { RADIO_SCENES, getSceneLabel, type RadioScene } from './themes'

export const startSceneRadio = async (styleKey: string) => {
  const scene = getScene(styleKey)
  if (!scene) return
  // 在用户点击的手势回调栈内同步激活音频元素，避免 await 之后丢失自动播放权限
  primeAudioElement()
  showRadioFeedbackHint(`场景电台 · ${getSceneLabel(scene.key)}`)
  await startRadio({ scene: scene.key })
}
