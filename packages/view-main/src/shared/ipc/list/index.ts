import { ipc } from '../ipc'

export const getAllList: AnyListen.IPC.ServerIPC['getAllUserLists'] = async () => {
  return ipc.getAllUserLists()
}
export const getListMusics: AnyListen.IPC.ServerIPC['getListMusics'] = async (id) => {
  return ipc.getListMusics(id)
}
export const checkListExistMusic: AnyListen.IPC.ServerIPC['checkListExistMusic'] = async (id, musicId) => {
  return ipc.checkListExistMusic(id, musicId)
}
export const getListCover: AnyListen.IPC.ServerIPC['getListCover'] = async (listId) => {
  return ipc.getListCover(listId)
}
export const getMusicExistListIds: AnyListen.IPC.ServerIPC['getMusicExistListIds'] = async (id) => {
  return ipc.getMusicExistListIds(id)
}

export const sendListAction: AnyListen.IPC.ServerIPC['listAction'] = async (action) => {
  return ipc.listAction(action)
}

let lastId: string | null = null
export const getListPrevSelectId: AnyListen.IPC.ServerIPC['getListPrevSelectId'] = async () => {
  lastId = await ipc.getListPrevSelectId()
  return lastId
}
export const saveListPrevSelectId: AnyListen.IPC.ServerIPC['saveListPrevSelectId'] = async (id) => {
  if (lastId === id) return
  lastId = id
  await ipc.saveListPrevSelectId(id)
}
export const getListScrollPosition: AnyListen.IPC.ServerIPC['getListScrollPosition'] = async () => {
  return ipc.getListScrollPosition()
}
export const saveListScrollPosition: AnyListen.IPC.ServerIPC['saveListScrollPosition'] = async (id, position) => {
  return ipc.saveListScrollPosition(id, position)
}

export const addFolderMusics: AnyListen.IPC.ServerIPC['addFolderMusics'] = async (listId, filePaths, onEnd) => {
  return ipc.addFolderMusics(listId, filePaths, onEnd)
}
export const cancelAddFolderMusics: AnyListen.IPC.ServerIPC['cancelAddFolderMusics'] = async (taskId) => {
  return ipc.cancelAddFolderMusics(taskId)
}

export const syncUserList: AnyListen.IPC.ServerIPC['syncUserList'] = async (id) => {
  return ipc.syncUserList(id)
}

export const parseMusicMetadata: AnyListen.IPC.ServerIPC['parseMusicMetadata'] = async (listId, musicInfo) => {
  return ipc.parseMusicMetadata(listId, musicInfo)
}

export const sortListMusics: AnyListen.IPC.ServerIPC['sortListMusics'] = async (id, list, type) => {
  return ipc.sortListMusics(id, list, type)
}

export const localLibraryAction: AnyListen.IPC.ServerIPC['localLibraryAction'] = async (action) => {
  return ipc.localLibraryAction(action)
}

export const createFolderTreeList: AnyListen.IPC.ServerIPC['createFolderTreeList'] = async (rootPath, rootName) => {
  return ipc.createFolderTreeList(rootPath, rootName)
}

export const updateMusicTag: AnyListen.IPC.ServerIPC['updateMusicTag'] = async (filePath, name, singer) => {
  return ipc.updateMusicTag(filePath, name, singer)
}

export const searchMusicImages: AnyListen.IPC.ServerIPC['searchMusicImages'] = async (query, kind) => {
  return ipc.searchMusicImages(query, kind)
}

export const getArtistImages: AnyListen.IPC.ServerIPC['getArtistImages'] = async () => {
  return ipc.getArtistImages()
}

export const setArtistImage: AnyListen.IPC.ServerIPC['setArtistImage'] = async (name, imageUrl) => {
  return ipc.setArtistImage(name, imageUrl)
}

export const setMusicCover: AnyListen.IPC.ServerIPC['setMusicCover'] = async (filePath, imageUrl) => {
  return ipc.setMusicCover(filePath, imageUrl)
}

export const getMusicRatings: AnyListen.IPC.ServerIPC['getMusicRatings'] = async () => {
  return ipc.getMusicRatings()
}

export const setMusicRating: AnyListen.IPC.ServerIPC['setMusicRating'] = async (musicId, rating) => {
  return ipc.setMusicRating(musicId, rating)
}

export const getPlayStatistics: AnyListen.IPC.ServerIPC['getPlayStatistics'] = async () => {
  return ipc.getPlayStatistics()
}

export const getRadioSoftSignals: AnyListen.IPC.ServerIPC['getRadioSoftSignals'] = async () => {
  return ipc.getRadioSoftSignals()
}

export const updateRadioSoftSignal: AnyListen.IPC.ServerIPC['updateRadioSoftSignal'] = async (action) => {
  return ipc.updateRadioSoftSignal(action)
}

export const getDownloadedSongs: AnyListen.IPC.ServerIPC['getDownloadedSongs'] = async () => {
  return ipc.getDownloadedSongs()
}

export const getSystemStatus: AnyListen.IPC.ServerIPC['getSystemStatus'] = async () => {
  return ipc.getSystemStatus()
}

// export const importLocalFile: AnyListen.IPC.ServerIPC['importLocalFile'] = async(listId) => {
//   return ipc.importLocalFile(listId)
// }
