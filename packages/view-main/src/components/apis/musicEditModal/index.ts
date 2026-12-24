import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'
import { showNotify } from '@/components/apis/notify'
import { getMusicExistListIds, updateListMusic } from '@/modules/musicLibrary/store/actions'
import { i18n } from '@/plugins/i18n'
import { updateMusicTag, setMusicCover } from '@/shared/ipc/list'

const showMusicEditModal = async (
  musicInfo: AnyListen.Music.MusicInfoLocal
): Promise<{ name: string; singer: string } | null> => {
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
  return (app.show(musicInfo) as Promise<{ name: string; singer: string }>).finally(() => {
    unsub()
  })
}

export const saveMusicInfo = async (
  musicInfo: AnyListen.Music.MusicInfoLocal,
  name: string,
  singer: string
): Promise<boolean> => {
  name = name.trim()
  singer = singer.trim()
  if (name === musicInfo.name && singer === musicInfo.singer) return true

  const success = await updateMusicTag(musicInfo.meta.filePath, name, singer)
  if (!success) {
    showNotify(i18n.t('user_list_music_menu__edit_info_failed'))
    return false
  }

  const updated = { ...musicInfo, name, singer }
  const listIds = await getMusicExistListIds(musicInfo.id)
  await Promise.all(listIds.map((listId) => updateListMusic(listId, updated))).catch(() => {})
  return true
}

export const editMusicInfo = async (musicInfo: AnyListen.Music.MusicInfoLocal) => {
  const result = await showMusicEditModal(musicInfo)
  if (!result) return
  await saveMusicInfo(musicInfo, result.name, result.singer)
}

/**
 * 写回歌曲封面（内嵌 APIC），并把新封面同步到所有包含该歌曲的歌单
 * @returns 成功返回新的本地图片 URL，失败返回 null
 */
export const saveMusicCover = async (
  musicInfo: AnyListen.Music.MusicInfoLocal,
  imageUrl: string
): Promise<string | null> => {
  const url = await setMusicCover(musicInfo.meta.filePath, imageUrl)
  if (!url) {
    showNotify(i18n.t('music_cover__set_failed'))
    return null
  }

  const updated = { ...musicInfo, meta: { ...musicInfo.meta, picUrl: url } }
  const listIds = await getMusicExistListIds(musicInfo.id)
  await Promise.all(listIds.map((listId) => updateListMusic(listId, updated))).catch(() => {})
  return url
}
