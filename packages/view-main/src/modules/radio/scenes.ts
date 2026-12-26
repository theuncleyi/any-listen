// 场景电台：按使用场景（通勤/开车/运动/咖啡厅…）开启限定主题的电台
import { primeAudioElement } from '@/plugins/player'

import { showRadioFeedbackHint, startRadio } from './actions'
import { getScene, getSceneLabel } from './themes'

export { RADIO_SCENES, getSceneLabel, type RadioScene } from './themes'

export const startSceneRadio = async (sceneKey: string) => {
  const scene = getScene(sceneKey)
  if (!scene) return
  // 在用户点击的手势回调栈内同步激活音频元素，避免 await 之后丢失自动播放权限
  primeAudioElement()
  showRadioFeedbackHint(`场景电台 · ${getSceneLabel(scene.key)}`)
  await startRadio({ theme: { kind: 'scene', key: scene.key } })
}
