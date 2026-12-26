// 曲风电台：按曲风开启限定风格的电台
import { primeAudioElement } from '@/plugins/player'

import { showRadioFeedbackHint, startRadio } from './actions'
import { getStyleLabel, getStyleRadio } from './themes'

export { RADIO_STYLES, getStyleLabel, type RadioStyleRadio } from './themes'

export const startStyleRadio = async (styleKey: string) => {
  const preset = getStyleRadio(styleKey)
  if (!preset) return
  // 在用户点击的手势回调栈内同步激活音频元素，避免 await 之后丢失自动播放权限
  primeAudioElement()
  showRadioFeedbackHint(`曲风电台 · ${getStyleLabel(preset.key)}`)
  await startRadio({ theme: { kind: 'style', key: preset.key } })
}
