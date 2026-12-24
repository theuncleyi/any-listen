declare namespace AnyListen {
  namespace IPCDownload {
    type DownloadAction =
      | IPCAction<'start', Download.ListItem>
      | IPCAction<'progress', Download.ListItem>
      | IPCAction<'pause', Download.ListItem>
      | IPCAction<'resume', Download.ListItem>
      | IPCAction<'complete', Download.ListItem>
      | IPCAction<'error', Download.ListItem>
      | IPCAction<'remove', string[]>
      | IPCAction<'clear'>

    type ServerActions = WarpPromiseRecord<{
      /** 获取下载列表 */
      getDownloadList: () => Download.ListItem[]
      /** 获取下载目录及一级子文件夹（歌曲分类） */
      getDownloadFolders: () => { savePath: string; folders: string[] }
      /** 下载歌曲，返回任务 id；folder 为下载目录下的分类子文件夹名，空为根目录；targetDir 为绝对路径时直接保存到该目录 */
      downloadMusic: (musicInfo: Music.MusicInfoOnline, quality: string, folder?: string, targetDir?: string) => string
      /** 删除本地文件（跟随 common.enableTrash 进废纸篓） */
      deleteLocalFiles: (paths: string[]) => void
      /** 暂停下载 */
      pauseDownload: (id: string) => void
      /** 继续下载 */
      resumeDownload: (id: string) => void
      /** 取消下载 */
      cancelDownload: (id: string) => void
      /** 移除下载记录 */
      removeDownload: (ids: string[]) => void
      /** 清空下载列表 */
      clearDownload: () => void
      /** 打开下载目录 */
      openDownloadDir: () => void
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WarpPromiseRecord<{
      /** 下载进度/状态推送 */
      downloadAction: (action: DownloadAction) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ClientActions>
  }
}
