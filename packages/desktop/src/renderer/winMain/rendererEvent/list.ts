import {
  addFolderMusics,
  cancelAddFolderMusics,
  checkListExistMusic,
  getAllUserLists,
  getListMusics,
  getListScrollInfo,
  getMusicExistListIds,
  parseMusicMetadata,
  saveListScrollPosition,
  sendMusicListAction,
  sortListMusics,
  localLibraryAction,
  syncUserList,
} from '@any-listen/app/modules/musicList'

import { createFolderTreeList } from '@/modules/folderTreeList'
import { getListsCover } from '@/modules/musicList'
import { writeMusicTag, writeMusicCover } from '@any-listen/nodejs/write-music-tag'
import { searchMusicImages } from '@any-listen/nodejs/image-search'
import { request } from '@any-listen/nodejs/request'
import { writeProxyCache } from '@any-listen/app/modules/proxyServer'
import { getDownloadedSongs } from '@any-listen/app/modules/downloadedSongs'
import { getRadioSoftSignals, updateRadioSoftSignal } from '@any-listen/app/modules/radioSoftSignals'
import { workers } from '@/worker'

import type { ExposeFunctions } from '.'

const mimeToExt = (mime: string) => {
  if (mime.includes('png')) return '.png'
  if (mime.includes('webp')) return '.webp'
  if (mime.includes('gif')) return '.gif'
  return '.jpg'
}

// 依据魔数嗅探真实图片类型（部分源 content-type 与实际不符，如网易云 image/jpg 实为 PNG）
const sniffImageMime = (data: Uint8Array, fallback: string) => {
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif'
  if (data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46 && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return 'image/webp'
  return fallback
}

const downloadImageBytes = async (url: string): Promise<{ data: Uint8Array; mime: string } | null> => {
  try {
    const resp = await request(url, { needRaw: true, timeout: 20000, retryNum: 1 })
    if (!resp.raw?.length) return null
    const headerMime = resp.headers['content-type']?.split(';')[0]?.trim() || 'image/jpeg'
    const mime = sniffImageMime(resp.raw, headerMime)
    return { data: resp.raw, mime }
  } catch (err) {
    console.error('[downloadImageBytes] failed:', err)
    return null
  }
}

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
    async createFolderTreeList(event, rootPath, rootName) {
      return createFolderTreeList(rootPath, rootName)
    },
    async updateMusicTag(event, filePath, name, singer) {
      return writeMusicTag(filePath, name, singer)
    },
    async searchMusicImages(event, query, kind) {
      return searchMusicImages(query, kind)
    },
    async getArtistImages(event) {
      return workers.dbService.getArtistImages()
    },
    async setArtistImage(event, name, imageUrl) {
      const img = await downloadImageBytes(imageUrl)
      if (!img) throw new Error('download artist image failed')
      const url = await writeProxyCache(`artist${mimeToExt(img.mime)}`, img.data)
      const map = await workers.dbService.getArtistImages()
      map[name] = url
      await workers.dbService.saveArtistImages(map)
      return url
    },
    async setMusicCover(event, filePath, imageUrl) {
      const img = await downloadImageBytes(imageUrl)
      if (!img) return null
      const ok = await writeMusicCover(filePath, img.data, img.mime)
      if (!ok) return null
      return writeProxyCache(`cover${mimeToExt(img.mime)}`, img.data)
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
  } satisfies Partial<ExposeFunctions>
}
