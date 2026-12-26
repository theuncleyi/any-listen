declare namespace AnyListen {
  namespace IPCSync {
    type SyncStatus = 'idle' | 'waiting' | 'syncing' | 'error'

    interface SyncState {
      webdav: {
        status: SyncStatus
        error?: string
        nextSyncTime: number
      }
    }

    // 跨端播放接力：各端上报的当前播放会话（服务端只保留最近活跃的若干条）
    interface PlaybackSession {
      deviceId: string
      deviceName: string
      musicInfo: Music.MusicInfo
      listId?: string | null
      source?: string
      playing: boolean
      progress: number
      duration: number
      updatedAt: number
    }

    type ServerActions = WarpPromiseRecord<{
      getSyncState: () => SyncState
      runSyncWebDAV: (
        getListMergeMode?: () => Promise<List.MergeMode>,
        getDislikeMergeMode?: () => Promise<Dislike.MergeMode>
      ) => Promise<void>
      reportPlaybackSession: (session: PlaybackSession) => void
      getPlaybackSessions: () => PlaybackSession[]
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WarpPromiseRecord<{
      webdavSyncStatus: (state: SyncState['webdav']) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ClientActions>
  }
}
