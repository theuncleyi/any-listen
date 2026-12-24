import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'
import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

const LAST_FOLDER_KEY = 'anylistenLastDownloadFolder'

const getLastFolder = (): string => {
  try {
    return localStorage.getItem(LAST_FOLDER_KEY) ?? ''
  } catch {
    return ''
  }
}
const saveLastFolder = (folder: string) => {
  try {
    localStorage.setItem(LAST_FOLDER_KEY, folder)
  } catch {}
}

const showDownloadFolderModal = async (folders: string[]): Promise<string | null> => {
  const App = (await import('./App.svelte')).default
  const lastFolder = getLastFolder()
  const sortedFolders = [...folders].sort((a, b) => Number(b === lastFolder) - Number(a === lastFolder))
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
  return (app.show(sortedFolders, lastFolder) as Promise<string>)
    .then((folder) => {
      saveLastFolder(folder)
      return folder
    })
    .catch((err: Error) => {
      if (err.message === CANCELED_ERROR_MSG) return null
      throw err
    })
    .finally(() => {
      unsub()
    })
}

export default showDownloadFolderModal
