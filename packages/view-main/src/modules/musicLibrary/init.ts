import { LIST_IDS } from '@any-listen/common/constants'

import { onConnected, onDesconnected, onRelease } from '@/modules/app/shared'
import { createUnsubscriptionSet } from '@/shared'

import { getListMusics, setUserListInited } from './store/actions'
import { clearListCover } from './store/commit'
import { musicLibraryEvent } from './store/event'
import { registerListAction } from './store/listRemoteActions'

const unregistered = createUnsubscriptionSet()

export const initMusicLibrary = () => {
  let connected = false
  onRelease(() => {
    connected = false
    unregistered.clear()
    clearListCover()
  })
  onDesconnected(() => {
    connected = false
  })
  onConnected(() => {
    connected = true
    unregistered.register((subscriptions) => {
      subscriptions.add(registerListAction())
      subscriptions.add(
        musicLibraryEvent.on('listMusicChanged', (ids) => {
          for (const id of ids) {
            clearListCover(id)
          }
        })
      )
    })

    void init()
  })

  const refreshLoveList = () => {
    if (!connected) return
    void getListMusics(LIST_IDS.LOVE, true)
      .then(() => {
        musicLibraryEvent.listMusicChanged([LIST_IDS.LOVE])
      })
      .catch(() => {})
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshLoveList()
  })
  window.addEventListener('focus', refreshLoveList)
}

const init = async () => {
  setUserListInited(false)
}
