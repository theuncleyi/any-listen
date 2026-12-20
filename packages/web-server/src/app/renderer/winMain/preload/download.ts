import type { IPCSocket } from '@/preload/ws'

import type { ClientCall, ExposeFunctions } from '.'

// 暴露给后端的方法
export const createExposeDownload = (client: ClientCall) => {
  return {
    async downloadAction(socket, action) {
      return client.downloadAction(action)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientDownload = (ipcSocket: IPCSocket) => {
  return {
    async getDownloadList() {
      return ipcSocket.remote.getDownloadList()
    },
    async getDownloadFolders() {
      return ipcSocket.remote.getDownloadFolders()
    },
    async downloadMusic(musicInfo, quality, folder, targetDir) {
      return ipcSocket.remote.downloadMusic(musicInfo, quality, folder, targetDir)
    },
    async deleteLocalFiles(paths) {
      return ipcSocket.remote.deleteLocalFiles(paths)
    },
    async pauseDownload(id) {
      return ipcSocket.remote.pauseDownload(id)
    },
    async resumeDownload(id) {
      return ipcSocket.remote.resumeDownload(id)
    },
    async cancelDownload(id) {
      return ipcSocket.remote.cancelDownload(id)
    },
    async removeDownload(ids) {
      return ipcSocket.remote.removeDownload(ids)
    },
    async clearDownload() {
      return ipcSocket.remote.clearDownload()
    },
    async openDownloadDir() {
      return ipcSocket.remote.openDownloadDir()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
