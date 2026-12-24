import { createProxyCallback } from 'message2call'

import type { IPCSocket } from '@/preload/ws'

import type { ClientCall, ExposeFunctions } from '.'

// 暴露给后端的方法
export const createExposeList = (client: ClientCall) => {
  return {
    async listAction(socket, action) {
      return client.listAction(action)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientList = (ipcSocket: IPCSocket) => {
  return {
    async getAllUserLists() {
      return ipcSocket.remoteQueueList.getAllUserLists()
    },
    async getListMusics(id) {
      return ipcSocket.remoteQueueList.getListMusics(id)
    },
    async getListCover(listId) {
      return ipcSocket.remoteQueueList.getListCover(listId)
    },
    async getMusicExistListIds(musicId) {
      return ipcSocket.remoteQueueList.getMusicExistListIds(musicId)
    },
    async checkListExistMusic(listId, musicId) {
      return ipcSocket.remoteQueueList.checkListExistMusic(listId, musicId)
    },
    async listAction(action) {
      return ipcSocket.remoteQueueList.listAction(action)
    },
    async getListScrollPosition() {
      return ipcSocket.remoteQueueList.getListScrollPosition()
    },
    async saveListScrollPosition(id, position) {
      return ipcSocket.remoteQueueList.saveListScrollPosition(id, position)
    },
    async addFolderMusics(listId, filePaths, onEnd) {
      const proxyCallback = createProxyCallback((errorMessage?: string | null) => {
        proxyCallback.releaseProxy()
        onEnd(errorMessage)
      })
      return ipcSocket.remoteQueueList.addFolderMusics(listId, filePaths, proxyCallback)
    },
    async cancelAddFolderMusics(taskId) {
      return ipcSocket.remoteQueueList.cancelAddFolderMusics(taskId)
    },
    async syncUserList(id) {
      return ipcSocket.remoteQueueList.syncUserList(id)
    },
    async parseMusicMetadata(listId, musicInfo) {
      return ipcSocket.remoteQueueList.parseMusicMetadata(listId, musicInfo)
    },
    async sortListMusics(id, list, type) {
      return ipcSocket.remoteQueueList.sortListMusics(id, list, type)
    },
    async localLibraryAction(action) {
      return ipcSocket.remoteQueueList.localLibraryAction(action)
    },
    async getMusicRatings() {
      return ipcSocket.remoteQueueList.getMusicRatings()
    },
    async setMusicRating(musicId, rating) {
      return ipcSocket.remoteQueueList.setMusicRating(musicId, rating)
    },
    async getPlayStatistics() {
      return ipcSocket.remoteQueueList.getPlayStatistics()
    },
    async getRadioSoftSignals() {
      return ipcSocket.remoteQueueList.getRadioSoftSignals()
    },
    async updateRadioSoftSignal(action) {
      return ipcSocket.remoteQueueList.updateRadioSoftSignal(action)
    },
    async getDownloadedSongs() {
      return ipcSocket.remoteQueueList.getDownloadedSongs()
    },
    async getSystemStatus() {
      return ipcSocket.remoteQueueList.getSystemStatus()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
