import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'
import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

const showLoveBatchSelectModal = async (
  songs: AnyListen.Music.MusicInfoOnline[]
): Promise<AnyListen.Music.MusicInfoOnline[]> => {
  const App = (await import('./App.svelte')).default
  const app = mount(App, {
    target: document.getElementById('root')!,
    props: {
      onafterleave() {
        void unmount(app, { outro: true })
      },
    },
  })
  const unsub = onDesconnected(() => {
    void unmount(app, { outro: true })
    unsub()
  })
  await tick()
  return (app.show(songs) as Promise<AnyListen.Music.MusicInfoOnline[]>)
    .catch((err: Error) => {
      if (err.message === CANCELED_ERROR_MSG) return []
      throw err
    })
    .finally(() => {
      unsub()
    })
}

export default showLoveBatchSelectModal
