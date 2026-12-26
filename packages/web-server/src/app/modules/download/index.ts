import fs from 'node:fs/promises'
import path from 'node:path'

import { deleteFile } from '@any-listen/app/common'
import { handleAddMusics } from '@any-listen/app/modules/musicList/localListProvider'
import {
  buildMusicCacheId,
  buildMusicName,
  buildRealPublicPath,
  getFileType,
  VIRTUAL_PROTOCOL,
} from '@any-listen/common/tools'
import { getFriendlySourceError } from '@any-listen/common/sourceError'
import { filterFileName } from '@any-listen/common/utils'
import { createDownload, type DownloaderType } from '@any-listen/nodejs/download'

import { appState } from '@/app/app'
import { rendererIPC } from '@/app/renderer/winMain/rendererEvent'
import { workers } from '@/app/worker'

import { getMusicUrl } from '../music/online'

interface TaskRecord {
  task: DownloaderType
  item: AnyListen.Download.ListItem
}

const tasks = new Map<string, TaskRecord>()
let inited = false

const getProxy = (): { host: string; port: number } | undefined => {
  if (appState.appSetting['network.proxy.enable'] && appState.proxy.host) {
    return { host: appState.proxy.host, port: parseInt(appState.proxy.port || '80') }
  }
  return undefined
}

const sendAction = (action: AnyListen.IPCDownload.DownloadAction) => {
  void rendererIPC.downloadAction(action)
}

const ensureSavePath = async (): Promise<string> => {
  const savePath = appState.appSetting['download.savePath']
  if (!savePath) throw new Error('未设置下载目录')
  return savePath
}

export const getDownloadFolders = async (): Promise<{ savePath: string; folders: string[] }> => {
  const savePath = await ensureSavePath()
  const entries = await fs.readdir(savePath, { withFileTypes: true })
  const folders = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
  return { savePath, folders }
}

const resolveTargetDir = (savePath: string, folder?: string) => {
  if (!folder) return savePath
  if (folder === '.' || folder === '..' || /[/\\]/.test(folder)) throw new Error('invalid folder name')
  return path.join(savePath, folder)
}

const QUALITY_FALLBACKS = ['flac', '320k', '128k'] as const

const ENCRYPTED_AUDIO_EXTS = new Set(['.mgg', '.mflac', '.qmcflac', '.qmcogg', '.qmc0', '.qmc3', '.tkm', '.bkcmp3', '.bkcflac'])

const assertDecodableAudioUrl = (url: string) => {
  let pathname: string
  try {
    pathname = new URL(url).pathname
  } catch {
    return
  }
  const dotIndex = pathname.lastIndexOf('.')
  if (dotIndex < 0) return
  const ext = pathname.slice(dotIndex).toLowerCase()
  if (ENCRYPTED_AUDIO_EXTS.has(ext)) {
    throw new Error(`音源返回加密格式（${ext}），无法直接下载，请换个音源`)
  }
}

const resolveMusicUrl = async (musicInfo: AnyListen.Music.MusicInfoOnline, quality: string) => {
  const startIndex = (QUALITY_FALLBACKS as readonly string[]).indexOf(quality)
  const qualities = startIndex >= 0 ? QUALITY_FALLBACKS.slice(startIndex) : [quality]
  let lastError: unknown
  for (const q of qualities) {
    try {
      const urlInfo = await getMusicUrl({ musicInfo, quality: q, isRefresh: true })
      assertDecodableAudioUrl(urlInfo.url)
      return urlInfo
    } catch (err) {
      lastError = err
    }
  }
  const rawMessage = lastError instanceof Error ? lastError.message : 'Get music url failed'
  console.warn('[download] resolve music url failed:', rawMessage)
  throw new Error(getFriendlySourceError(rawMessage))
}

// 扩展通过 createProxyUrl 返回的虚拟代理路径（al-ps-host:...）需要换成服务端本机可访问的 HTTP 地址
const buildDownloadUrl = (url: string): string => {
  if (!url.startsWith(VIRTUAL_PROTOCOL)) return url
  const config = global.anylisten.config
  let host = config.bindIp || '127.0.0.1'
  if (host === '0.0.0.0' || host === '::') host = '127.0.0.1'
  return buildRealPublicPath(url, `http://${host}:${config.port}`)
}

const sniffFileExt = async (filePath: string): Promise<AnyListen.Download.FileExt | null> => {
  const handle = await fs.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(12)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    if (bytesRead < 4) return null
    const head4 = buf.subarray(0, 4).toString('ascii')
    if (head4 === 'fLaC') return 'flac'
    if (head4 === 'MAC ') return 'ape'
    if (head4.startsWith('ID3')) return 'mp3'
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'
    if (head4 === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') return 'wav'
    return null
  } finally {
    await handle.close()
  }
}

const fixFileExt = async (item: AnyListen.Download.ListItem): Promise<AnyListen.Download.FileExt | null> => {
  try {
    const detectedExt = await sniffFileExt(item.metadata.filePath)
    if (!detectedExt) return null
    if (detectedExt === item.metadata.ext) return detectedExt
    const newFileName = `${item.metadata.fileName.replace(/\.[^.]+$/, '')}.${detectedExt}`
    const newFilePath = path.join(path.dirname(item.metadata.filePath), newFileName)
    await fs.rename(item.metadata.filePath, newFilePath)
    item.metadata.ext = detectedExt
    item.metadata.fileName = newFileName
    item.metadata.filePath = newFilePath
    item.metadata.quality = detectedExt
    return detectedExt
  } catch (err) {
    console.error('fix download file ext failed:', err)
    return null
  }
}

const buildListItem = (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  quality: string,
  folder?: string
): AnyListen.Download.ListItem => {
  const ext = getFileType(quality) as AnyListen.Download.FileExt
  const fileName = `${filterFileName(buildMusicName(appState.appSetting['download.fileName'], musicInfo.name, musicInfo.singer))}.${ext}`
  const id = folder ? `${buildMusicCacheId(musicInfo, quality)}_${folder}` : buildMusicCacheId(musicInfo, quality)
  return {
    id,
    isComplate: false,
    status: 'run',
    statusText: '',
    downloaded: 0,
    total: 0,
    writeQueue: 0,
    progress: 0,
    speed: '',
    metadata: {
      musicInfo,
      url: null,
      quality,
      ext,
      fileName,
      filePath: '',
    },
  }
}

const updateItem = (item: AnyListen.Download.ListItem) => {
  void workers.dbService.downloadInfoUpdate([item])
}

const findActiveDuplicate = (fileName: string): AnyListen.Download.ListItem | null => {
  const targetBase = path.basename(fileName).replace(/\.[^.]+$/, '').toLowerCase()
  for (const record of tasks.values()) {
    const base = path.basename(record.item.metadata.fileName).replace(/\.[^.]+$/, '').toLowerCase()
    if (base === targetBase) return record.item
  }
  return null
}

// 下载前查重：下载目录根目录和各分类文件夹里已有同名歌曲文件时直接提示，避免重复下载
const findExistingDownload = async (savePath: string, fileName: string): Promise<string | null> => {
  const targetBase = path.basename(fileName).replace(/\.[^.]+$/, '').toLowerCase()
  const checkDir = async (dir: string, rel: string): Promise<string | null> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (entry.name.startsWith('.') || entry.name.endsWith('.tmp')) continue
      const base = entry.name.replace(/\.[^.]+$/, '').toLowerCase()
      if (base === targetBase) return rel ? `${rel}/${entry.name}` : entry.name
    }
    return null
  }
  const rootHit = await checkDir(savePath, '')
  if (rootHit) return rootHit
  const dirs = await fs.readdir(savePath, { withFileTypes: true }).catch(() => [])
  for (const entry of dirs) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const hit = await checkDir(path.join(savePath, entry.name), entry.name)
    if (hit) return hit
  }
  return null
}

const startDownloadTask = async (item: AnyListen.Download.ListItem, presetUrl?: string): Promise<void> => {
  const musicInfo = item.metadata.musicInfo as AnyListen.Music.MusicInfoOnline
  let downloadUrl = presetUrl
  if (!downloadUrl) {
    const urlInfo = await resolveMusicUrl(musicInfo, item.metadata.quality)
    assertDecodableAudioUrl(urlInfo.url)
    downloadUrl = buildDownloadUrl(urlInfo.url)
    item.metadata.quality = urlInfo.quality
  }
  if (!item.metadata.filePath) throw new Error('missing file path')
  await fs.mkdir(path.dirname(item.metadata.filePath), { recursive: true })
  item.metadata.url = downloadUrl
  item.status = 'run'
  item.statusText = ''
  updateItem(item)
  sendAction({ action: 'start', data: item })

  const task = createDownload({
    url: downloadUrl,
    path: item.metadata.filePath,
    proxy: getProxy(),
    onProgress(progress) {
      item.downloaded = progress.downloaded
      item.total = progress.total
      item.progress = progress.progress
      item.speed = progress.speed
      item.writeQueue = progress.writeQueue
      updateItem(item)
      sendAction({ action: 'progress', data: item })
    },
    onCompleted() {
      void (async () => {
        const detectedExt = await fixFileExt(item)
        if (!detectedExt) {
          item.status = 'error'
          item.statusText = '文件内容无效（可能是加密格式或已损坏）'
          updateItem(item)
          sendAction({ action: 'error', data: item })
          tasks.delete(item.id)
          void fs.rm(item.metadata.filePath, { force: true }).catch(() => {})
          return
        }
        item.isComplate = true
        item.status = 'completed'
        item.progress = 100
        updateItem(item)
        sendAction({ action: 'complete', data: item })
        tasks.delete(item.id)
        const autoImportListId = appState.appSetting['download.autoImportListId']
        if (autoImportListId) {
          void handleAddMusics(autoImportListId, [item.metadata.filePath], true).catch((err: Error) => {
            console.error('auto import download failed:', err)
          })
        }
      })()
    },
    onError(err) {
      item.status = 'error'
      item.statusText = getFriendlySourceError(err.message)
      updateItem(item)
      sendAction({ action: 'error', data: item })
      tasks.delete(item.id)
    },
    onFail() {
      item.status = 'error'
      item.statusText = '下载请求失败，请稍后重试'
      updateItem(item)
      sendAction({ action: 'error', data: item })
      tasks.delete(item.id)
    },
  })
  tasks.set(item.id, { task, item })
}

// 服务重启后：未完成的任务自动续传（利用已下载的半截文件断点续传），不再直接标成失败
// 并发限制为 2，避免启动瞬间把所有任务一起取链把音源打爆
const resumeInterruptedTasks = async () => {
  const list = await workers.dbService.getDownloadList().catch(() => [])
  const pending = list.filter(
    (item) => (item.status === 'run' || item.status === 'waiting') && !!item.metadata?.musicInfo && !!item.metadata?.filePath
  )
  if (!pending.length) return
  let cursor = 0
  const runWorker = async () => {
    while (cursor < pending.length) {
      const item = pending[cursor++]!
      item.status = 'waiting'
      item.statusText = ''
      updateItem(item)
      sendAction({ action: 'progress', data: item })
      try {
        await startDownloadTask(item)
      } catch (err) {
        item.status = 'error'
        item.statusText = (err as Error).message || 'resume failed'
        updateItem(item)
        sendAction({ action: 'error', data: item })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, pending.length) }, () => runWorker()))
}

const init = () => {
  if (inited) return
  inited = true
  void resumeInterruptedTasks()
}

export const getDownloadList = (): Promise<AnyListen.Download.ListItem[]> => {
  init()
  return workers.dbService.getDownloadList()
}

export const downloadMusic = async (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  quality: string,
  folder?: string,
  targetDir?: string
): Promise<string> => {
  init()
  const savePath = await ensureSavePath()
  let saveDir: string
  if (targetDir) {
    // web 端只允许写入下载目录内
    const target = path.resolve(targetDir)
    const base = path.resolve(savePath)
    if (target !== base && !target.startsWith(base + path.sep)) throw new Error('invalid target dir')
    const stat = await fs.stat(target).catch(() => null)
    if (!stat?.isDirectory()) throw new Error('invalid target dir')
    saveDir = target
  } else {
    saveDir = resolveTargetDir(savePath, folder)
  }
  await fs.mkdir(saveDir, { recursive: true })
  const item = buildListItem(musicInfo, quality, folder)
  const activeDuplicate = findActiveDuplicate(item.metadata.fileName)
  if (activeDuplicate) throw new Error(`该歌曲正在下载中：${activeDuplicate.metadata.fileName}`)
  const existing = await findExistingDownload(savePath, item.metadata.fileName)
  if (existing) throw new Error(`已存在相同歌曲：${existing}`)
  item.metadata.filePath = path.join(saveDir, item.metadata.fileName)
  const addMusicLocationType = appState.appSetting['list.addMusicLocationType']
  await workers.dbService.downloadInfoSave([item], addMusicLocationType)
  sendAction({ action: 'start', data: item })
  await startDownloadTask(item)
  return item.id
}

export const pauseDownload = (id: string) => {
  const record = tasks.get(id)
  if (!record) return
  record.task.stop()
  record.item.status = 'pause'
  updateItem(record.item)
  sendAction({ action: 'pause', data: record.item })
}

export const resumeDownload = async (id: string) => {
  const record = tasks.get(id)
  if (!record) {
    // 服务重启/失败后任务不在内存里：从数据库取回任务并断点续传（失败任务也可重试）
    const list = await workers.dbService.getDownloadList().catch(() => [])
    const item = list.find((entry) => entry.id === id)
    if (!item || !item.metadata?.musicInfo || !item.metadata?.filePath) return
    item.status = 'waiting'
    item.statusText = ''
    updateItem(item)
    sendAction({ action: 'resume', data: item })
    try {
      await startDownloadTask(item)
    } catch (err) {
      item.status = 'error'
      item.statusText = (err as Error).message || 'retry failed'
      updateItem(item)
      sendAction({ action: 'error', data: item })
    }
    return
  }
  void record.task.start()
  record.item.status = 'run'
  updateItem(record.item)
  sendAction({ action: 'resume', data: record.item })
}

export const cancelDownload = (id: string) => {
  const record = tasks.get(id)
  if (!record) return
  record.task.stop()
  tasks.delete(id)
  void workers.dbService.downloadInfoRemove([id])
  sendAction({ action: 'remove', data: [id] })
}

export const removeDownload = (ids: string[]) => {
  for (const id of ids) {
    const record = tasks.get(id)
    if (record) {
      record.task.stop()
      tasks.delete(id)
    }
  }
  void workers.dbService.downloadInfoRemove(ids)
  sendAction({ action: 'remove', data: ids })
}

export const clearDownload = () => {
  for (const record of tasks.values()) record.task.stop()
  tasks.clear()
  void workers.dbService.downloadInfoClear()
  sendAction({ action: 'clear' })
}

export const deleteLocalFiles = async (paths: string[]): Promise<void> => {
  const savePath = appState.appSetting['download.savePath']
  if (!savePath) throw new Error('未设置下载目录')
  const base = path.resolve(savePath)
  const baseReal = await fs.realpath(base).catch(() => base)
  for (const filePath of paths) {
    const resolved = path.resolve(filePath)
    if (!(resolved === base || resolved.startsWith(base + path.sep))) {
      throw new Error(`Not allow path: ${filePath}`)
    }
    // 防软链逃逸：父目录真实路径也必须在下载目录内
    const parentReal = await fs.realpath(path.dirname(resolved)).catch(() => '')
    if (!parentReal || !(parentReal === baseReal || parentReal.startsWith(baseReal + path.sep))) {
      throw new Error(`Not allow path: ${filePath}`)
    }
    await deleteFile(resolved)
  }
}

export const openDownloadDir = () => {
  // web 端没有本地目录可打开
}
