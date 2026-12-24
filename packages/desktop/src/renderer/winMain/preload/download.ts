import type { ClientCall, ExposeFunctions, MainCall } from '.'

// 暴露给后端的方法（主进程 → 渲染层推送）
export const createExposeDownload = (client: ClientCall) => {
  return {
    async downloadAction(event, action) {
      return client.downloadAction(action)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientDownload = (main: MainCall) => {
  return {
    async getDownloadList() {
      return main.getDownloadList()
    },
    async getDownloadFolders() {
      return main.getDownloadFolders()
    },
    async downloadMusic(musicInfo, quality, folder, targetDir) {
      return main.downloadMusic(musicInfo, quality, folder, targetDir)
    },
    async deleteLocalFiles(paths) {
      return main.deleteLocalFiles(paths)
    },
    async pauseDownload(id) {
      return main.pauseDownload(id)
    },
    async resumeDownload(id) {
      return main.resumeDownload(id)
    },
    async cancelDownload(id) {
      return main.cancelDownload(id)
    },
    async removeDownload(ids) {
      return main.removeDownload(ids)
    },
    async clearDownload() {
      return main.clearDownload()
    },
    async openDownloadDir() {
      return main.openDownloadDir()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
