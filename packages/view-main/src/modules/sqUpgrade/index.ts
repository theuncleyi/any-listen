import { showSimpleModal } from '@/components/apis/dialog'
import { showNotify } from '@/components/apis/notify'
import showSqUpgradeModal from '@/components/apis/sqUpgradeModal'
import { setRating } from '@/modules/rating/actions'
import { ratingState } from '@/modules/rating/state.svelte'
import { deleteLocalFiles, downloadMusic as ipcDownloadMusic } from '@/shared/ipc/download'
import { downloadActionEvent } from '@/shared/ipc/download/event'

interface PendingSqUpgrade {
  name: string
  oldFilePath: string
}

const pending = new Map<string, PendingSqUpgrade>()

const getDirname = (filePath: string) => {
  const index = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return index > 0 ? filePath.slice(0, index) : filePath
}

const carryOverRating = async (oldFilePath: string, newFilePath: string) => {
  const oldRating = ratingState.ratings[oldFilePath]
  if (!oldRating) return
  await setRating(newFilePath, oldRating)
  await setRating(oldFilePath, 0)
}

const handleDownloadAction = (action: AnyListen.IPCDownload.DownloadAction) => {
  if (action.action !== 'complete' && action.action !== 'error') return
  const item = action.data
  const task = pending.get(item.id)
  if (!task) return
  pending.delete(item.id)

  if (action.action === 'error') {
    showNotify(`「${task.name}」下载失败：${item.statusText || '未知错误'}`, 5)
    return
  }

  const isFlac = item.metadata.ext === 'flac'
  const newFilePath = item.metadata.filePath
  if (newFilePath === task.oldFilePath) {
    showNotify(isFlac ? `「${task.name}」已更新至SQ音质` : `「${task.name}」已下载完成`, 4)
    return
  }
  void deleteLocalFiles([task.oldFilePath])
    .then(() => {
      showNotify(
        isFlac
          ? `「${task.name}」已更新至SQ音质`
          : `未找到「${task.name}」的SQ音质，已下载 ${item.metadata.ext.toUpperCase()} 版本并替换原文件`,
        isFlac ? 4 : 5
      )
      void carryOverRating(task.oldFilePath, newFilePath)
    })
    .catch((err: Error) => {
      showNotify(`「${task.name}」已下载，但删除旧文件失败：${err.message}`, 6)
    })
}

downloadActionEvent.on(handleDownloadAction)

export const upgradeMusicToSQ = async (musicInfo: AnyListen.Music.MusicInfoLocal) => {
  const onlineMusic = await showSqUpgradeModal(musicInfo)
  if (!onlineMusic) return
  const oldFilePath = musicInfo.meta.filePath
  try {
    const taskId = await ipcDownloadMusic(onlineMusic, 'flac', undefined, getDirname(oldFilePath))
    pending.set(taskId, { name: musicInfo.name, oldFilePath })
    showNotify(`开始下载「${musicInfo.name}」的SQ音质…`, 3)
  } catch (err) {
    void showSimpleModal(`下载失败：${(err as Error).message}`)
  }
}
