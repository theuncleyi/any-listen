import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'

const showBatchRatingModal = async (songs: AnyListen.Music.MusicInfo[]): Promise<void> => {
  if (!songs.length) return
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
  await (app.show(songs) as Promise<void>).finally(() => {
    unsub()
  })
}

export default showBatchRatingModal
