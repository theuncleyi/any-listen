import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'

const showTasteProfileModal = async () => {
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
  void (app.show() as Promise<void>).finally(() => {
    unsub()
  })
}

export default showTasteProfileModal
