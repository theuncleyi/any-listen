import {
  cancelDownload,
  clearDownload,
  deleteLocalFiles,
  downloadMusic,
  getDownloadFolders,
  getDownloadList,
  openDownloadDir,
  pauseDownload,
  removeDownload,
  resumeDownload,
} from '@/modules/download'

import type { ExposeFunctions } from '.'

// 暴露给前端的方法
export const createExposeDownload = () => {
  return {
    async getDownloadList(event) {
      return getDownloadList()
    },
    async getDownloadFolders(event) {
      return getDownloadFolders()
    },
    async downloadMusic(event, musicInfo, quality, folder, targetDir) {
      return downloadMusic(musicInfo, quality, folder, targetDir)
    },
    async deleteLocalFiles(event, paths) {
      return deleteLocalFiles(paths)
    },
    async pauseDownload(event, id) {
      return pauseDownload(id)
    },
    async resumeDownload(event, id) {
      return resumeDownload(id)
    },
    async cancelDownload(event, id) {
      return cancelDownload(id)
    },
    async removeDownload(event, ids) {
      return removeDownload(ids)
    },
    async clearDownload(event) {
      return clearDownload()
    },
    async openDownloadDir(event) {
      return openDownloadDir()
    },
  } satisfies Partial<ExposeFunctions>
}
