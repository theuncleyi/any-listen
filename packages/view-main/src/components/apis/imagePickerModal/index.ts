import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'
import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

export interface ShowImagePickerOptions {
  query: string
  kind?: AnyListen.IPCList.MusicImageKind
  altSearch?: { label?: string; query: string; kind: AnyListen.IPCList.MusicImageKind }
}

const showImagePicker = async (options: ShowImagePickerOptions): Promise<string | null> => {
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
  return (app.show(options) as Promise<string>)
    .catch((err: Error) => {
      if (err.message === CANCELED_ERROR_MSG) return null
      throw err
    })
    .finally(() => {
      unsub()
    })
}

export default showImagePicker
