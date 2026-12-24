import { createProxyCallback } from 'message2call'

import type { ClientCall, ExposeFunctions, MainCall } from '.'

// 暴露给后端的方法
export const createExposeList = (client: ClientCall) => {
  return {
    async listAction(event, action) {
      return client.listAction(action)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientList = (main: MainCall) => {
  return {
    async getAllUserLists() {
      return main.getAllUserLists()
    },
    async getListMusics(id) {
      return main.getListMusics(id)
    },
    async getListCover(listId) {
      return main.getListCover(listId)
    },
    async getMusicExistListIds(listId) {
      return main.getMusicExistListIds(listId)
    },
    async checkListExistMusic(listId, musicId) {
      return main.checkListExistMusic(listId, musicId)
    },
    async listAction(action) {
      return main.listAction(action)
    },
    async getListScrollPosition() {
      return main.getListScrollPosition()
    },
    async saveListScrollPosition(id, position) {
      return main.saveListScrollPosition(id, position)
    },
    async addFolderMusics(listId, filePaths, onEnd) {
      const proxyCallback = createProxyCallback((errorMessage?: string | null) => {
        proxyCallback.releaseProxy()
        onEnd(errorMessage)
      })
      return main.addFolderMusics(listId, filePaths, proxyCallback)
    },
    async cancelAddFolderMusics(taskId) {
      return main.cancelAddFolderMusics(taskId)
    },
    async syncUserList(id) {
      return main.syncUserList(id)
    },
    async parseMusicMetadata(listId, musicInfo) {
      return main.parseMusicMetadata(listId, musicInfo)
    },
    async sortListMusics(id, list, type) {
      return main.sortListMusics(id, list, type)
    },
    async localLibraryAction(action) {
      return main.localLibraryAction(action)
    },
    async createFolderTreeList(rootPath, rootName) {
      return main.createFolderTreeList(rootPath, rootName)
    },
    async updateMusicTag(filePath, name, singer) {
      return main.updateMusicTag(filePath, name, singer)
    },
    async searchMusicImages(query, kind) {
      return main.searchMusicImages(query, kind)
    },
    async getArtistImages() {
      return main.getArtistImages()
    },
    async setArtistImage(name, imageUrl) {
      return main.setArtistImage(name, imageUrl)
    },
    async setMusicCover(filePath, imageUrl) {
      return main.setMusicCover(filePath, imageUrl)
    },
    async getMusicRatings() {
      return main.getMusicRatings()
    },
    async setMusicRating(musicId, rating) {
      return main.setMusicRating(musicId, rating)
    },
    async getPlayStatistics() {
      return main.getPlayStatistics()
    },
    async getRadioSoftSignals() {
      return main.getRadioSoftSignals()
    },
    async updateRadioSoftSignal(action) {
      return main.updateRadioSoftSignal(action)
    },
    async getDownloadedSongs() {
      return main.getDownloadedSongs()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
