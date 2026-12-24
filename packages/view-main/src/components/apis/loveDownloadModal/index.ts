import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'

const showLoveDownloadModal = async (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  info: { index: number; total: number }
): Promise<AnyListen.Music.MusicInfoOnline | null> => {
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
  return (app.show(musicInfo, info) as Promise<AnyListen.Music.MusicInfoOnline | null>).finally(() => {
    unsub()
  })
}

export default showLoveDownloadModal
