import { CANCELED_ERROR_MSG, LIST_IDS } from '@any-listen/common/constants'
import { get } from 'svelte/store'

import { showSimpleConfirmModal } from '@/components/apis/dialog'
import showBatchDownloadModal from '@/components/apis/batchDownloadModal'
import showDownloadFolderModal from '@/components/apis/downloadFolderModal'
import showLoveDownloadModal from '@/components/apis/loveDownloadModal'
import { showNotify } from '@/components/apis/notify'
import { appState } from '@/modules/app/store/state'
import { addListMusics, getListMusics, removeListMusics } from '@/modules/musicLibrary/actions'
import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
import { getSongsToFolderDefaults, learnFromDownloadList, rememberDownloadFolders } from '@/modules/downloadPrefs'
import { i18n } from '@/plugins/i18n'
import { deleteLocalFiles, downloadMusic, getDownloadFolders, getDownloadList, removeDownload } from '@/shared/ipc/download'
import { downloadActionEvent } from '@/shared/ipc/download/event'
import { createLocalMusicInfos } from '@/shared/ipc/music'

interface PendingTask {
  target: AnyListen.Music.MusicInfoOnline
  resolve: (ok: boolean) => void
}

const pending = new Map<string, PendingTask>()
let running = false

const normalizePath = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
const isPathInDir = (filePath: string, dirPath: string) => {
  const file = normalizePath(filePath)
  const dir = normalizePath(dirPath)
  return file.startsWith(`${dir}/`)
}

const importToLocalLibrary = async (filePath: string): Promise<boolean> => {
  const lists = get(userListsAll).filter(
    (l): l is AnyListen.List.LocalListInfo =>
      l.type === 'local' && l.meta.deviceId === appState.machineId && isPathInDir(filePath, l.meta.path)
  )
  if (!lists.length) return false
  const musicInfos = await createLocalMusicInfos([filePath])
  if (!musicInfos.length) return false
  await Promise.all(lists.map((list) => addListMusics(list.id, musicInfos)))
  return true
}

const handleComplete = async (task: PendingTask, item: AnyListen.Download.ListItem): Promise<boolean> => {
  const name = task.target.name
  let imported = false
  try {
    imported = await importToLocalLibrary(item.metadata.filePath)
  } catch (err) {
    console.log(err)
  }
  if (!imported) {
    showNotify(i18n.t('love_download__import_failed', { name }), 5)
    return false
  }
  try {
    await removeListMusics(LIST_IDS.LOVE, [task.target.id])
  } catch (err) {
    showNotify(i18n.t('love_download__remove_failed', { name, message: (err as Error).message }), 5)
  }
  showNotify(i18n.t('love_download__ok', { name }), 3)
  return true
}

const handleError = async (taskId: string, task: PendingTask, item: AnyListen.Download.ListItem) => {
  const filePath = item.metadata.filePath
  try {
    if (filePath) await deleteLocalFiles([filePath])
  } catch {}
  try {
    await removeDownload([taskId])
  } catch {}
  showNotify(
    i18n.t('love_download__failed_kept', { name: task.target.name, message: item.statusText || '未知错误' }),
    5
  )
}

downloadActionEvent.on((action) => {
  if (action.action !== 'complete' && action.action !== 'error') return
  const task = pending.get(action.data.id)
  if (!task) return
  pending.delete(action.data.id)
  if (action.action === 'complete') {
    void handleComplete(task, action.data)
      .then(task.resolve)
      .catch(() => task.resolve(false))
  } else {
    void handleError(action.data.id, task, action.data).then(() => task.resolve(false))
  }
})

const startDownload = async (
  target: AnyListen.Music.MusicInfoOnline,
  selected: AnyListen.Music.MusicInfoOnline,
  folder: string
): Promise<boolean> => {
  try {
    const taskId = await downloadMusic(selected, 'flac', folder)
    return await new Promise<boolean>((resolve) => {
      pending.set(taskId, { target, resolve })
    })
  } catch (err) {
    showNotify(i18n.t('love_download__failed_kept', { name: target.name, message: (err as Error).message }), 5)
    return false
  }
}

export const downloadAndRemoveLoveMusic = async () => {
  if (running) {
    showNotify(i18n.t('love_download__running'), 3)
    return
  }
  let targets: AnyListen.Music.MusicInfoOnline[]
  try {
    const list = await getListMusics(LIST_IDS.LOVE, true)
    targets = list.filter((m) => !m.isLocal) as AnyListen.Music.MusicInfoOnline[]
  } catch (err) {
    showNotify(`读取手机收藏失败：${(err as Error).message}`, 4)
    return
  }
  if (!targets.length) {
    showNotify(i18n.t('love_download__empty'), 3)
    return
  }
  const confirm = await showSimpleConfirmModal(i18n.t('love_download__confirm', { count: targets.length }))
  if (!confirm) return

  let folderInfo: { savePath: string; folders: string[] }
  try {
    folderInfo = await getDownloadFolders()
  } catch (err) {
    const message = (err as Error).message
    if (message !== 'canceled') showNotify(`获取下载目录失败：${message}`, 4)
    return
  }
  const { savePath, folders } = folderInfo
  try {
    learnFromDownloadList(savePath, await getDownloadList())
  } catch {}
  const folderBySong = new Map<string, string>()
  if (targets.length === 1) {
    const folder = await showDownloadFolderModal(folders)
    if (folder == null) return
    folderBySong.set(targets[0].id, folder)
    rememberDownloadFolders([{ musicInfo: targets[0], folder }])
  } else {
    let choices: Array<{ musicInfo: AnyListen.Music.MusicInfo; folder: string }> | null
    try {
      choices = await showBatchDownloadModal(targets, folders, getSongsToFolderDefaults(targets))
    } catch (err) {
      showNotify(`批量下载失败：${(err as Error).message}`, 4)
      return
    }
    if (!choices?.length) return
    rememberDownloadFolders(choices)
    for (const choice of choices) folderBySong.set(choice.musicInfo.id, choice.folder)
  }

  running = true
  let success = 0
  let failed = 0
  let skipped = 0
  const downloadTasks: Promise<void>[] = []
  const total = targets.length
  try {
    for (let i = 0; i < total; i++) {
      const target = targets[i]
      let selected: AnyListen.Music.MusicInfoOnline | null
      try {
        selected = await showLoveDownloadModal(target, { index: i + 1, total })
      } catch (err) {
        if (err instanceof Error && err.message === CANCELED_ERROR_MSG) break
        throw err
      }
      if (selected == null) {
        skipped++
        continue
      }
      downloadTasks.push(
        startDownload(target, selected, folderBySong.get(target.id) ?? '').then((ok) => {
          if (ok) success++
          else failed++
        })
      )
    }
    if (downloadTasks.length) await Promise.all(downloadTasks)
  } finally {
    running = false
  }
  showNotify(i18n.t('love_download__summary', { success, failed, skipped }), 6)
}
