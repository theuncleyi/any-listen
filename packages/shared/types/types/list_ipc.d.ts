declare namespace AnyListen {
  namespace IPCList {
    type ListActionDataOverwrite = List.ListDataFull
    interface ListActionAdd {
      position: number
      listInfos: List.UserListInfo[]
    }
    type ListActionRemove = string[]
    interface ListActionUpdate {
      lists: List.MyListInfo[]
      /** 是否是同步操作导致的列表更新 */
      sync?: boolean
    }
    interface ListActionMove {
      /**
       * 目标列表id
       */
      id: List.ParentId
      /**
       * 列表id
       */
      ids: string[]
      /**
       * 位置
       */
      position: number
    }
    interface ListActionUpdatePosition {
      /**
       * 列表id
       */
      ids: string[]
      /**
       * 位置
       */
      position: number
    }
    interface ListActionUpdatePlayCount {
      id: string
      count?: number
    }
    // interface ListActionUpdatePlayTime {
    //   id: string
    //   name: string
    //   singer: string
    //   time: number
    // }

    interface ListActionMusicAdd {
      id: string
      musicInfos: Music.MusicInfo[]
      addMusicLocationType: AddMusicLocationType
    }

    interface ListActionMusicMove {
      fromId: string
      toId: string
      musicInfos: Music.MusicInfo[]
      addMusicLocationType: AddMusicLocationType
    }

    interface ListActionCheckMusicExistList {
      listId: string
      musicInfoId: string
    }

    interface ListActionMusicRemove {
      listId: string
      ids: string[]
      /** 是否是同步操作导致的歌曲移除 */
      sync?: boolean
    }

    type ListActionMusicUpdate = Array<{
      id: string
      musicInfo: Music.MusicInfo
    }>

    interface ListActionMusicUpdatePosition {
      listId: string
      position: number
      ids: string[]
    }

    interface ListActionMusicOverwrite {
      listId: string
      musicInfos: Music.MusicInfo[]
    }

    type ListActionMusicClear = string[]
    interface ListInfo {
      lastSyncDate?: number
      snapshotKey: string
    }

    type ActionList =
      | IPCAction<'list_data_overwrite', ListActionDataOverwrite>
      | IPCAction<'list_create', ListActionAdd>
      | IPCAction<'list_remove', ListActionRemove>
      | IPCAction<'list_update', ListActionUpdate>
      | IPCAction<'list_move', ListActionMove>
      | IPCAction<'list_update_position', ListActionUpdatePosition>
      // | IPCAction<'list_update_play_count', ListActionUpdatePlayCount>
      // | IPCAction<'list_update_play_time', ListActionUpdatePlayTime>
      | IPCAction<'list_music_add', ListActionMusicAdd>
      | IPCAction<'list_music_move', ListActionMusicMove>
      | IPCAction<'list_music_remove', ListActionMusicRemove>
      | IPCAction<'list_music_update', ListActionMusicUpdate>
      | IPCAction<'list_music_update_position', ListActionMusicUpdatePosition>
      | IPCAction<'list_music_overwrite', ListActionMusicOverwrite>
      | IPCAction<'list_music_clear', ListActionMusicClear>

    type ListData = List.ListDataFull
    type MusicImageKind = 'artist' | 'album' | 'song'
    interface MusicSearchImage {
      url: string
      thumbUrl: string
      width: number
      height: number
      source: 'itunes' | 'deezer' | 'netease' | 'bing'
      title: string
    }
    interface PlayStatisticsSong {
      name: string
      singer: string
      count: number
      time: number
    }
    interface PlayStatisticsSinger {
      name: string
      count: number
      time: number
    }
    interface PlayStatistics {
      totalCount: number
      totalTime: number
      songs: PlayStatisticsSong[]
      singers: PlayStatisticsSinger[]
      recentSongs: PlayStatisticsSong[]
      hours: number[]
    }

    interface RadioSoftSignals {
      version: string[]
      singer: string[]
      song: string[]
    }
    interface RadioSoftSignalUpdate {
      op: 'add' | 'remove'
      kind: 'version' | 'singer' | 'song'
      keys: string[]
    }
    interface DownloadedSong {
      name: string
      singer: string
    }

    interface DiskSpaceInfo {
      total: number
      free: number
    }
    interface SystemStatus {
      /** 当前服务器（VPS）磁盘与本地曲库歌曲数 */
      vps: DiskSpaceInfo & { songCount: number }
      /** Mac 磁盘与曲库文件数（由同步脚本写入，无数据时为 null） */
      mac: (DiskSpaceInfo & { updatedAt: number; songCount: number | null }) | null
    }

    interface LocalLibraryDuplicateGroup {
      base: string
      files: Array<{ path: string; rel: string; size: number }>
    }
    type LocalLibraryAction =
      | { action: 'find_duplicates' }
      | { action: 'delete_files'; paths: string[] }
      | { action: 'move_files'; paths: string[]; targetFolder: string }
      | { action: 'batch_rename'; items: Array<{ path: string; name: string; singer: string }> }
      | { action: 'auto_covers'; items: Array<{ path: string; name: string; singer: string }> }
      | { action: 'rename_files'; items: Array<{ path: string; fileName: string }> }
    interface LocalLibraryResult {
      ok: boolean
      duplicates?: LocalLibraryDuplicateGroup[]
      deleted?: number
      moved?: number
      updated?: number
      renamed?: number
      failed?: string[]
      paths?: string[]
    }

    type SyncMode =
      | 'merge_local_remote'
      | 'merge_remote_local'
      | 'overwrite_local_remote'
      | 'overwrite_remote_local'
      | 'overwrite_local_remote_full'
      | 'overwrite_remote_local_full'
      // | 'none'
      | 'cancel'

    type ServerActions = WarpPromiseRecord<{
      // importLocalFile: (listId: string) => void
      getAllUserLists: () => List.MyAllList
      getListCover: (listId: string) => string | undefined | null
      getListMusics: (listId: string) => Music.MusicInfo[]
      checkListExistMusic: (id: string, musicId: string) => boolean
      getMusicExistListIds: (id: string) => string[]
      listAction: (action: ActionList) => void
      /** 获取列表滚动位置 */
      getListScrollPosition: () => List.ListPositionInfo
      /** 保存列表滚动位置 */
      saveListScrollPosition: (id: string, position: number) => void
      addFolderMusics: (listId: string, filePaths: string[], onEnd: (errorMessage?: string | null) => void) => string
      cancelAddFolderMusics: (taskId: string) => void
      syncUserList: (id: string) => Promise<void>
      parseMusicMetadata: (listId: string, musicInfo: Music.MusicInfo) => Promise<Music.MusicInfo | null>
      sortListMusics: (listId: string, list: Music.MusicInfo[], type: List.SortFileType) => Promise<string[]>
      localLibraryAction: (action: LocalLibraryAction) => Promise<LocalLibraryResult>
      createFolderTreeList: (rootPath: string, rootName: string) => Promise<string>
      updateMusicTag: (filePath: string, name: string, singer: string) => Promise<boolean>
      searchMusicImages: (query: string, kind: MusicImageKind) => Promise<MusicSearchImage[]>
      getArtistImages: () => Promise<Record<string, string>>
      setArtistImage: (name: string, imageUrl: string) => Promise<string>
      setMusicCover: (filePath: string, imageUrl: string) => Promise<string | null>
      getMusicRatings: () => Promise<Record<string, number>>
      setMusicRating: (musicId: string, rating: number) => Promise<void>
      getPlayStatistics: () => PlayStatistics
      getRadioSoftSignals: () => RadioSoftSignals
      updateRadioSoftSignal: (action: RadioSoftSignalUpdate) => void
      /** 获取下载列表内的歌曲（仅歌名/歌手，跨端共享，用于电台过滤） */
      getDownloadedSongs: () => DownloadedSong[]
      /** 获取磁盘剩余空间与已下载歌曲数量 */
      getSystemStatus: () => SystemStatus
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WarpPromiseRecord<{
      listAction: (action: ActionList) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ClientActions>
  }
}
