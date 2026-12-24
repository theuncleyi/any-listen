<script lang="ts">
  import { tick } from 'svelte'
  import { t } from '@/plugins/i18n'
  import Menu, { type MenuList } from '@/components/base/Menu.svelte'
  import { copyName, dislikeMusic, downloadMusic, locateMusic, playMusicLater, removeMusic, updateMusicPosition } from './action'
  import { hasDislike } from '@/modules/dislikeList/store/actions'
  import type { MenuSelectInfo } from '../type'
  import { showMusicAddModal } from '@/components/apis/musicAddModal'
  import { showMusicCommentModal } from '@/components/apis/musicCommentModal'
  import { appState } from '@/modules/app/store/state'
  import { showMusicToggleModal } from './components/MusicToggleModal'
  import { showMusicSortModal } from './components/MusicSortModal'
  import { editMusicInfo } from '@/components/apis/musicEditModal'
  import { upgradeMusicToSQ } from '@/modules/sqUpgrade'
  import { startHeartbeatRadio, addHeartbeatClues } from '@/modules/radio/actions'
  import showDownloadFolderModal from '@/components/apis/downloadFolderModal'
  import { getDownloadFolders } from '@/shared/ipc/download'
  import { localLibraryAction, syncUserList } from '@/shared/ipc/list'
  import { showNotify } from '@/components/apis/notify'

  type ListType = 'default' | AnyListen.List.UserListType
  let {
    source,
    type,
    deviceid,
    onplay,
    onhide,
    oncancelmulti,
  }: {
    source: AnyListen.Player.SourceType
    type: ListType
    deviceid: string | null
    onplay: (musicInfo: AnyListen.Music.MusicInfo) => Promise<void>
    onhide?: () => void
    oncancelmulti: () => void
  } = $props()

  type MenuType =
    | 'play'
    | 'download'
    | 'playLater'
    | 'addTo'
    | 'moveTo'
    | 'detail'
    | 'sort'
    | 'toggleSource'
    | 'comment'
    | 'copyName'
    | 'sourceDetail'
    | 'search'
    | 'locate'
    | 'dislike'
    | 'remove'
    | 'editInfo'
    | 'upgradeSQ'
    | 'heartbeat'
    | 'heartbeatClue'
    | 'moveFolder'
  let menuVisible = $state.raw(false)
  let menuLocation = $state.raw({ x: 0, y: 0 })
  let menus = $state.raw<MenuList<MenuType>>([])
  let selectInfo: MenuSelectInfo

  const setMenu = () => {
    // let sourceDetail = !!musicSdk[musicInfo.source]?.getMusicDetailPageUrl
    // let download = assertApiSupport(musicInfo.source) && musicInfo.source != 'local'
    let dislike = hasDislike(selectInfo.musicInfo)
    const local = source === 'local'
    const localList = deviceid != null
    const notLocalList = localList && deviceid != appState.machineId
    const notLocalMusic = notLocalList || selectInfo.musicInfo.meta.deviceId != appState.machineId
    const hasSelected = selectInfo.selectedList.length > 0
    const selectedOnline = selectInfo.selectedList.filter((m) => !m.isLocal)
    const canDownload = hasSelected ? selectedOnline.length > 0 : !selectInfo.musicInfo.isLocal
    const newMenu: Array<MenuList<MenuType>[number] | false> = [
      { action: 'play', label: $t('user_list_music_menu__play') },
      { action: 'playLater', label: $t('user_list_music_menu__play_later') },
      { action: 'heartbeat', label: $t('radio__heartbeat_from_music') },
      { action: 'heartbeatClue', label: $t('radio__heartbeat_add_clue') },
      null,
      canDownload && {
        action: 'download',
        label: hasSelected
          ? $t('user_list_music_menu__download_selected', { num: selectedOnline.length })
          : $t('user_list_music_menu__download'),
      },
      { action: 'addTo', label: $t('user_list_music_menu__add_to') },
      local && !localList && { action: 'moveTo', label: $t('user_list_music_menu__move_to') },
      local &&
        selectInfo.musicInfo.isLocal &&
        !notLocalMusic && { action: 'moveFolder', label: $t('user_list_music_menu__move_folder') },
      local && { action: 'sort', label: $t('user_list_music_menu__sort') },
      local &&
        !(['local', 'remote'] as ListType[]).includes(type) && {
          action: 'toggleSource',
          label: $t('user_list_music_menu__toggle_source'),
        },
      null,
      { action: 'comment', label: $t('user_list_music_menu__comment') },
      { action: 'copyName', label: $t('user_list_music_menu__copy_name') },
      // { action: 'detail', label: $t('user_list_music_menu__detail') },
      null,
      { action: 'dislike', disabled: dislike, label: $t('user_list_music_menu__dislike') },
      local && { action: 'remove', disabled: notLocalList, label: $t('user_list_music_menu__remove') },
    ]
    if (import.meta.env.VITE_IS_DESKTOP) {
      if (selectInfo.musicInfo.isLocal) {
        // eslint-disable-next-line @typescript-eslint/prefer-optional-chain
        newMenu.splice(newMenu.findIndex((m) => m && m.action === 'comment') + 1, 0, {
          action: 'locate',
          disabled: notLocalMusic,
          label: $t('user_list_music_menu__locate'),
        })
        newMenu.splice(newMenu.findIndex((m) => m && m.action === 'locate') + 1, 0, {
          action: 'editInfo',
          disabled: notLocalMusic,
          label: $t('user_list_music_menu__edit_info'),
        })
        if (selectInfo.musicInfo.isLocal && selectInfo.musicInfo.meta.ext.toLowerCase() !== 'flac') {
          newMenu.splice(newMenu.findIndex((m) => m && m.action === 'editInfo') + 1, 0, {
            action: 'upgradeSQ',
            disabled: notLocalMusic,
            label: '更新至SQ音质',
          })
        }
      }
    }
    menus = newMenu.filter((m) => m !== false) as MenuList<MenuType>
  }

  export const show = async (_selectInfo: MenuSelectInfo, position: { x: number; y: number }) => {
    selectInfo = _selectInfo
    menuLocation = position
    setMenu()
    await tick()
    menuVisible = true
  }

  const moveFilesToFolder = async () => {
    const musics = selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
    const paths = musics
      .map((m) => (m.isLocal ? (m.meta as { filePath?: string }).filePath : undefined))
      .filter((p): p is string => !!p)
    if (!paths.length) {
      showNotify('当前歌曲没有本地文件路径', 3)
      return
    }
    const folders = (await getDownloadFolders().catch(() => null))?.folders ?? []
    const folder = await showDownloadFolderModal(folders)
    if (folder == null) return
    try {
      const res = await localLibraryAction({ action: 'move_files', paths, targetFolder: folder })
      if (res.moved || res.ok) {
        showNotify(`已移动 ${res.moved ?? 0} 个文件到「${folder || '根目录'}」`, 3)
      } else {
        showNotify(`移动失败：${res.failed?.[0] ?? '未知错误'}`, 4)
      }
      await syncUserList(selectInfo.listId).catch(() => {})
      window.dispatchEvent(new Event('anylisten-local-list-refresh'))
    } catch (err) {
      showNotify(`移动失败：${(err as Error).message}`, 4)
    }
  }

  const handleClick = (menu: NonNullable<(typeof menus)[number]>) => {
    switch (menu.action) {
      case 'play':
        void onplay?.(selectInfo.musicInfo)
        break
      case 'download':
        void downloadMusic(selectInfo.musicInfo, selectInfo.listId, selectInfo.selectedList)
        break
      case 'playLater':
        void playMusicLater(
          selectInfo.listId,
          selectInfo.musicInfo,
          selectInfo.selectedList,
          source,
          selectInfo.onRemoveAllSelected
        )
        break
      case 'addTo':
        void showMusicAddModal(
          false,
          selectInfo.listId,
          selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
        )
        break
      case 'moveTo':
        void showMusicAddModal(
          true,
          selectInfo.listId,
          selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
        )
        break
      case 'sort': {
        const mInfo = selectInfo.musicInfo
        const selectedLength = selectInfo.selectedList.length
        void showMusicSortModal(mInfo, selectedLength).then((num) => {
          if (num == null) return
          if (selectInfo.musicInfo !== mInfo || selectInfo.selectedList.length !== selectedLength) return
          const musics = selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
          void updateMusicPosition(
            selectInfo.listId,
            num,
            musics.map((m) => m.id)
          ).then(() => {
            oncancelmulti()
          })
        })
        break
      }
      case 'comment':
        void showMusicCommentModal(selectInfo.musicInfo)
        break
      case 'copyName':
        copyName(selectInfo.musicInfo)
        break
      case 'locate':
        locateMusic(selectInfo.musicInfo as AnyListen.Music.MusicInfoLocal)
        break
      case 'editInfo':
        void editMusicInfo(selectInfo.musicInfo as AnyListen.Music.MusicInfoLocal)
        break
      case 'upgradeSQ':
        void upgradeMusicToSQ(selectInfo.musicInfo as AnyListen.Music.MusicInfoLocal)
        break
      case 'heartbeat':
        void startHeartbeatRadio(selectInfo.musicInfo)
        break
      case 'heartbeatClue':
        void addHeartbeatClues([selectInfo.musicInfo])
        break
      case 'moveFolder':
        void moveFilesToFolder()
        break
      case 'toggleSource':
        void showMusicToggleModal(selectInfo.musicInfo, selectInfo.listId)
        break
      case 'dislike':
        void dislikeMusic(selectInfo.musicInfo)
        break
      case 'remove':
        void removeMusic(selectInfo.listId, selectInfo.musicInfo, selectInfo.selectedList, selectInfo.onRemoveAllSelected)
        break

      default:
        break
    }
    menuVisible = false
  }
</script>

<Menu bind:visible={menuVisible} {menus} location={menuLocation} onclick={handleClick} {onhide} />
