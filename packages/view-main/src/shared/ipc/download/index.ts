import { ipc } from '../ipc'

export const getDownloadList: AnyListen.IPC.ServerIPC['getDownloadList'] = async () => {
  return ipc.getDownloadList()
}
export const getDownloadFolders: AnyListen.IPC.ServerIPC['getDownloadFolders'] = async () => {
  return ipc.getDownloadFolders()
}
export const downloadMusic: AnyListen.IPC.ServerIPC['downloadMusic'] = async (musicInfo, quality, folder, targetDir) => {
  return ipc.downloadMusic(musicInfo, quality, folder, targetDir)
}
export const deleteLocalFiles: AnyListen.IPC.ServerIPC['deleteLocalFiles'] = async (paths) => {
  return ipc.deleteLocalFiles(paths)
}
export const pauseDownload: AnyListen.IPC.ServerIPC['pauseDownload'] = async (id) => {
  return ipc.pauseDownload(id)
}
export const resumeDownload: AnyListen.IPC.ServerIPC['resumeDownload'] = async (id) => {
  return ipc.resumeDownload(id)
}
export const cancelDownload: AnyListen.IPC.ServerIPC['cancelDownload'] = async (id) => {
  return ipc.cancelDownload(id)
}
export const removeDownload: AnyListen.IPC.ServerIPC['removeDownload'] = async (ids) => {
  return ipc.removeDownload(ids)
}
export const clearDownload: AnyListen.IPC.ServerIPC['clearDownload'] = async () => {
  return ipc.clearDownload()
}
export const openDownloadDir: AnyListen.IPC.ServerIPC['openDownloadDir'] = async () => {
  return ipc.openDownloadDir()
}
