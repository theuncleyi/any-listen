// 心情电台：按心情开启限定情绪主题的电台
import { primeAudioElement } from '@/plugins/player'

import { showRadioFeedbackHint, startRadio } from './actions'
import { getMood, getMoodLabel } from './themes'

export { RADIO_MOODS, getMoodLabel, type RadioMood } from './themes'

export const startMoodRadio = async (moodKey: string) => {
  const mood = getMood(moodKey)
  if (!mood) return
  // 在用户点击的手势回调栈内同步激活音频元素，避免 await 之后丢失自动播放权限
  primeAudioElement()
  showRadioFeedbackHint(`心情电台 · ${getMoodLabel(mood.key)}`)
  await startRadio({ theme: { kind: 'mood', key: mood.key } })
}
