import { onConnected, onRelease } from '@/modules/app/shared'
import { onPlayerCreated } from '@/modules/player/shared'
import { createUnsubscriptionSet } from '@/shared'

import { registerRemoteActions, getInfo, initInfo } from './store/actions'

const unregistered = createUnsubscriptionSet()
let connected = false

const init = async () => {
  try {
    initInfo(await getInfo())
  } catch {}
}

export const initDislikeList = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onConnected(() => {
    connected = true
  })
  const refresh = () => {
    if (!connected) return
    void init()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh()
  })
  window.addEventListener('focus', refresh)
  onPlayerCreated(() => {
    unregistered.register((subscriptions) => {
      subscriptions.add(registerRemoteActions())
    })

    void init()
  })
}
