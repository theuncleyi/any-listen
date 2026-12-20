import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'

import { checkReplenishRadioQueue } from './actions'
import { initSessionSignals } from './sessionSignals'
import { radioState } from './state.svelte'

export const initRadio = () => {
  // 用户切到别的列表/歌曲播放后，退出电台状态；电台内切歌时检查队列剩余并触发补给
  playerEvent.on('musicChanged', () => {
    // 玩家初始化时恢复上次曲目触发的 musicChanged 不是用户操作，不能据此关掉刚启动的电台
    if (!playerState.inited) return
    if (!radioState.active) return
    if (String(playerState.playInfo.listId ?? '').startsWith('radio_')) {
      checkReplenishRadioQueue()
      return
    }
    radioState.active = false
    radioState.open = false
    radioState.seedOpen = false
  })
  // 放在后面注册：先让上面的监听更新 active 状态，再让会话信号记录逻辑判断
  initSessionSignals()
}
