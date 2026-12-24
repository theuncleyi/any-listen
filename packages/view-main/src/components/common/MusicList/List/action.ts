import { LIST_IDS } from '@any-listen/common/constants'
import { buildMusicName } from '@any-listen/common/tools'

import { showSimpleConfirmModal, showSimpleModal } from '@/components/apis/dialog'
import showBatchDownloadModal from '@/components/apis/batchDownloadModal'
import showDownloadFolderModal from '@/components/apis/downloadFolderModal'
import { showNotify } from '@/components/apis/notify'
import {
  getSongsToFolderDefaults,
  learnFromDownloadList,
  rememberDownloadFolders,
} from '@/modules/downloadPrefs'
import { addInfo } from '@/modules/dislikeList/actions'
import { getListMusics, removeListMusics } from '@/modules/musicLibrary/actions'
import { updateListMusicsPosition } from '@/modules/musicLibrary/store/actions'
import { addPlayLaterMusic, playList, playOnlineList } from '@/modules/player/store/actions'
import type { OnlineListMetaInfo } from '@/modules/player/store/playerActions'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { clipboardWriteText, openDirInExplorer } from '@/shared/ipc/app'
import { downloadMusic as ipcDownloadMusic, getDownloadFolders, getDownloadList } from '@/shared/ipc/download'
import { downloadActionEvent } from '@/shared/ipc/download/event'

export const playLocalListMusic = async (listId: string, musicInfo: AnyListen.Music.MusicInfo, isClianHistory?: boolean) => {
  const list = await getListMusics(listId)
  const idx = list.findIndex((m) => m.id == musicInfo.id)
  if (idx < 0) return
  void playList(listId, list, idx, isClianHistory)
}

export const playOnlineListMusic = async (
  listId: string,
  list: AnyListen.Music.MusicInfo[],
  musicInfo: AnyListen.Music.MusicInfo,
  source: AnyListen.Player.SourceType,
  metaInfo: OnlineListMetaInfo,
  isClianHistory?: boolean
) => {
  const idx = list.findIndex((m) => m.id == musicInfo.id)
  if (idx < 0) return
  void playOnlineList(listId, list, idx, source, metaInfo, isClianHistory)
}

export const playMusic = async (
  listId: string,
  list: AnyListen.Music.MusicInfo[],
  musicInfo: AnyListen.Music.MusicInfo,
  source: AnyListen.Player.SourceType,
  metaInfo?: OnlineListMetaInfo,
  isClianHistory?: boolean
) => {
  if (source === 'local') {
    await playLocalListMusic(listId, musicInfo, isClianHistory)
  } else {
    if (!metaInfo) throw new Error('miss metaInfo for online music')
    await playOnlineListMusic(listId, list, musicInfo, source, metaInfo, isClianHistory)
  }
}

const doubleTapTimeout = window.matchMedia('(pointer: coarse)').matches ? 500 : 400

let clickTime = 0
let clickInfo: AnyListen.Music.MusicInfo | null = null
export const musicClick = async (
  list: AnyListen.Music.MusicInfo[],
  listId: string,
  musicInfo: AnyListen.Music.MusicInfo,
  source: AnyListen.Player.SourceType,
  metaInfo?: OnlineListMetaInfo
) => {
  if (window.performance.now() - clickTime > doubleTapTimeout || clickInfo !== musicInfo) {
    clickTime = window.performance.now()
    clickInfo = musicInfo
    return
  }
  clickTime = 0
  clickInfo = null

  void playMusic(listId, list, musicInfo, source, metaInfo)
}

export const playMusicLater = async (
  listId: string,
  musicInfo: AnyListen.Music.MusicInfo,
  selectedList: AnyListen.Music.MusicInfo[],
  source: AnyListen.Player.SourceType,
  removeAllSelect?: () => void
) => {
  if (selectedList.length) {
    await addPlayLaterMusic(selectedList, listId, source)
    removeAllSelect?.()
  } else {
    await addPlayLaterMusic([musicInfo], listId, source)
  }
}

export const updateMusicPosition = async (listId: string, position: number, ids: string[]) => {
  const list = await getListMusics(listId)
  position = Math.min(position, list.length)
  await updateListMusicsPosition({
    listId,
    position: position - 1,
    ids,
  })
}

export const copyName = (musicInfo: AnyListen.Music.MusicInfo) => {
  void clipboardWriteText(buildMusicName(settingState.setting['download.fileName'], musicInfo.name, musicInfo.singer))
}

export const locateMusic = (musicInfo: AnyListen.Music.MusicInfoLocal) => {
  void openDirInExplorer(musicInfo.meta.filePath)
}

// 从「手机收藏」下载的在线歌曲：下载完成后已是本地文件，自动移出收藏（收藏变化会通过 ops 同步到其他端）
const attachLoveRemoveAfterDownload = (taskId: string, musicInfo: AnyListen.Music.MusicInfo, listId?: string) => {
  if (listId !== LIST_IDS.LOVE) return
  const unsub = downloadActionEvent.on((action) => {
    if (action.action === 'complete' && action.data.id === taskId) {
      unsub?.()
      void removeListMusics(LIST_IDS.LOVE, [musicInfo.id])
        .then(() => {
          showNotify(i18n.t('download__toast_removed_love', { name: musicInfo.name }), 3)
        })
        .catch(() => {})
    } else if (action.action === 'error' && action.data.id === taskId) {
      unsub?.()
    } else if (action.action === 'remove' && Array.isArray(action.data) && action.data.includes(taskId)) {
      unsub?.()
    }
  })
}

const startSingleDownload = async (musicInfo: AnyListen.Music.MusicInfo, folder: string, listId?: string) => {
  try {
    const taskId = await ipcDownloadMusic(musicInfo as AnyListen.Music.MusicInfoOnline, 'flac', folder)
    attachLoveRemoveAfterDownload(taskId, musicInfo, listId)
  } catch (err) {
    const message = (err as Error).message
    if (/已存在|正在下载/.test(message)) void showSimpleModal(message)
    else void showSimpleModal(`下载失败：${message}`)
  }
}

export const downloadMusic = async (
  musicInfo: AnyListen.Music.MusicInfo,
  listId?: string,
  selectedList?: AnyListen.Music.MusicInfo[]
) => {
  const hasSelected = !!selectedList?.length
  const targets = hasSelected
    ? selectedList!.filter((m) => !m.isLocal)
    : musicInfo.isLocal
      ? []
      : [musicInfo]
  if (!targets.length) return
  let folderInfo: { savePath: string; folders: string[] }
  try {
    folderInfo = await getDownloadFolders()
  } catch (err) {
    const message = (err as Error).message
    if (message !== 'canceled') void showSimpleModal(`获取下载目录失败：${message}`)
    return
  }
  const { savePath, folders } = folderInfo
  // 从历史下载记录补齐「歌曲/歌手 → 文件夹」记忆，用于批量下载时预选各首的文件夹
  try {
    learnFromDownloadList(savePath, await getDownloadList())
  } catch {}

  if (targets.length === 1) {
    const folder = await showDownloadFolderModal(folders)
    if (folder == null) return
    rememberDownloadFolders([{ musicInfo: targets[0], folder }])
    await startSingleDownload(targets[0], folder, listId)
    return
  }

  let choices: Array<{ musicInfo: AnyListen.Music.MusicInfo; folder: string }> | null
  try {
    choices = await showBatchDownloadModal(targets, folders, getSongsToFolderDefaults(targets))
  } catch (err) {
    void showSimpleModal(`批量下载失败：${(err as Error).message}`)
    return
  }
  if (!choices?.length) return
  rememberDownloadFolders(choices)
  let started = 0
  const failed: string[] = []
  for (const { musicInfo: target, folder } of choices) {
    try {
      const taskId = await ipcDownloadMusic(target as AnyListen.Music.MusicInfoOnline, 'flac', folder)
      started++
      attachLoveRemoveAfterDownload(taskId, target, listId)
    } catch (err) {
      failed.push(`${target.name} - ${target.singer}：${(err as Error).message}`)
    }
  }
  if (started) {
    showNotify(`已开始下载 ${started} 首${failed.length ? `，${failed.length} 首未开始` : ''}`, 4)
  }
  if (failed.length) void showSimpleModal(`以下 ${failed.length} 首未开始下载：\n${failed.join('\n')}`)
}

export const dislikeMusic = async (musicInfo: AnyListen.Music.MusicInfo) => {
  const confirm = await showSimpleConfirmModal(
    musicInfo.singer
      ? i18n.t('music_list__dislike_music_singer_tip', { name: musicInfo.name, singer: musicInfo.singer })
      : i18n.t('music_list__dislike_music_tip', { name: musicInfo.name }),
    {
      cancelBtn: i18n.t('cancel_button_text_2'),
      confirmBtn: i18n.t('confirm_button_text'),
    }
  )
  if (!confirm) return
  await addInfo([{ name: musicInfo.name, singer: musicInfo.singer }])
}

export const removeMusic = async (
  listId: string,
  musicInfo: AnyListen.Music.MusicInfo,
  selectedList: AnyListen.Music.MusicInfo[],
  removeAllSelect?: () => void
) => {
  if (selectedList.length) {
    const confirm =
      selectedList.length > 1
        ? await showSimpleConfirmModal(i18n.t('music_list__remove_music_tip', { len: selectedList.length }), {
            confirmBtn: i18n.t('confirm_button_text_2'),
          })
        : true
    if (!confirm) return
    await removeListMusics(
      listId,
      selectedList.map((m) => m.id)
    )
    removeAllSelect?.()
  } else {
    await removeListMusics(listId, [musicInfo.id])
  }
}
