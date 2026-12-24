import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'
import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

export interface BatchDownloadChoice {
  musicInfo: AnyListen.Music.MusicInfo
  folder: string
}

const showBatchDownloadModal = async (
  songs: AnyListen.Music.MusicInfo[],
  folders: string[],
  defaults: Record<string, string>
): Promise<BatchDownloadChoice[] | null> => {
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
  return (app.show(songs, folders, defaults) as Promise<BatchDownloadChoice[]>)
    .catch((err: Error) => {
      if (err.message === CANCELED_ERROR_MSG) return null
      throw err
    })
    .finally(() => {
      unsub()
    })
}

export default showBatchDownloadModal
