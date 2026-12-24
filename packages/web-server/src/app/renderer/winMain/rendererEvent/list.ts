import {
  addFolderMusics,
  cancelAddFolderMusics,
  checkListExistMusic,
  getAllUserLists,
  getListMusics,
  getListScrollInfo,
  getMusicExistListIds,
  localLibraryAction,
  onMusicListAction,
  parseMusicMetadata,
  saveListScrollPosition,
  sendMusicListAction,
  sortListMusics,
  syncUserList,
} from '@any-listen/app/modules/musicList'

import { getListsCover } from '@/app/modules/musicList'
import { getSystemStatus } from '@/app/modules/system'
import { getDownloadedSongs } from '@any-listen/app/modules/downloadedSongs'
import { getRadioSoftSignals, updateRadioSoftSignal } from '@any-listen/app/modules/radioSoftSignals'
import { workers } from '@/app/worker'
import { broadcast } from '@/modules/ipc/websocket'

import type { ExposeClientFunctions, ExposeServerFunctions } from '.'

// 暴露给前端的方法
export const createExposeList = () => {
  return {
    async getAllUserLists(event) {
      return getAllUserLists()
    },
    async getListMusics(event, listId) {
      return getListMusics(listId)
    },
    async getListCover(event, listId) {
      return (await getListsCover([listId]))[listId]
    },
    async getMusicExistListIds(event, musicId) {
      return getMusicExistListIds(musicId)
    },
    async checkListExistMusic(event, listId, musicId) {
      return checkListExistMusic(listId, musicId)
    },
    async listAction(event, action) {
      return sendMusicListAction(action)
    },
    async getListScrollPosition(event) {
      return getListScrollInfo()
    },
    async saveListScrollPosition(event, id, position) {
      return saveListScrollPosition(id, position)
    },
    async addFolderMusics(event, listId, filePaths, onEnd) {
      return addFolderMusics(listId, filePaths, onEnd)
    },
    async cancelAddFolderMusics(event, taskId) {
      return cancelAddFolderMusics(taskId)
    },
    async syncUserList(event, id) {
      return syncUserList(id)
    },
    async parseMusicMetadata(event, listId, musicInfo) {
      return parseMusicMetadata(listId, musicInfo)
    },
    async sortListMusics(event, id, list, type) {
      return sortListMusics(id, list, type)
    },
    async localLibraryAction(event, action) {
      return localLibraryAction(action)
    },
    async getMusicRatings(event) {
      return workers.dbService.getMusicRatings()
    },
    async setMusicRating(event, musicId, rating) {
      const map = await workers.dbService.getMusicRatings()
      if (rating > 0) map[musicId] = rating
      else delete map[musicId]
      await workers.dbService.saveMusicRatings(map)
    },
    async getPlayStatistics(event) {
      return workers.dbService.getPlayStatistics()
    },
    async getRadioSoftSignals(event) {
      return getRadioSoftSignals()
    },
    async updateRadioSoftSignal(event, action) {
      return updateRadioSoftSignal(action)
    },
    async getDownloadedSongs(event) {
      return getDownloadedSongs()
    },
    async getSystemStatus(event) {
      return getSystemStatus()
    },
  } satisfies Partial<ExposeClientFunctions>
}

// 暴露给后端的方法
export const createServerList = () => {
  const actions = {
    async listAction(action) {
      broadcast((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        void socket.remoteQueueList.listAction(action)
      })
    },
  } satisfies Partial<ExposeServerFunctions>

  // eslint-disable-next-line @typescript-eslint/unbound-method
  onMusicListAction(actions.listAction)

  return actions
}
