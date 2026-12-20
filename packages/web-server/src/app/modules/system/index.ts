import fs from 'node:fs/promises'
import path from 'node:path'

import { getSyncDir } from '@any-listen/app/common/syncFiles'
import { getAllUserLists, getListMusics } from '@any-listen/app/modules/musicList'
import { proxyServerState } from '@any-listen/app/modules/proxyServer'
import { TEMP_FILE_EXT } from '@any-listen/app/modules/proxyServer/shared'

import { appState } from '@/app/app'

// 代理音频缓存（cache/proxy）自动清理：超过 14 天删除；总量超过 2GB 时按最旧优先删
const PROXY_CACHE_MAX_BYTES = 2 * 1024 * 1024 * 1024
const PROXY_CACHE_MAX_AGE = 14 * 24 * 60 * 60 * 1000
const PROXY_CACHE_CLEAN_INTERVAL = 30 * 60 * 1000
const PROXY_CACHE_TMP_MAX_AGE = 60 * 60 * 1000

export const cleanProxyCache = async () => {
  const cacheDir = proxyServerState.cacheDir
  if (!cacheDir) return
  let names: string[]
  try {
    names = await fs.readdir(cacheDir)
  } catch {
    return
  }
  const now = Date.now()
  const files: Array<{ filePath: string; size: number; mtime: number }> = []
  for (const name of names) {
    const filePath = path.join(cacheDir, name)
    try {
      const stat = await fs.stat(filePath)
      if (!stat.isFile()) continue
      if (name.endsWith(TEMP_FILE_EXT)) {
        // 写入中断残留的临时文件
        if (now - stat.mtimeMs > PROXY_CACHE_TMP_MAX_AGE) await fs.rm(filePath, { force: true }).catch(() => {})
        continue
      }
      if (now - stat.mtimeMs > PROXY_CACHE_MAX_AGE) {
        await fs.rm(filePath, { force: true }).catch(() => {})
        continue
      }
      files.push({ filePath, size: stat.size, mtime: stat.mtimeMs })
    } catch {}
  }
  let total = files.reduce((sum, file) => sum + file.size, 0)
  if (total <= PROXY_CACHE_MAX_BYTES) return
  files.sort((a, b) => a.mtime - b.mtime)
  for (const file of files) {
    if (total <= PROXY_CACHE_MAX_BYTES) break
    await fs.rm(file.filePath, { force: true }).catch(() => {})
    total -= file.size
  }
}

export const initProxyCacheCleanup = () => {
  void cleanProxyCache()
  setInterval(() => {
    void cleanProxyCache()
  }, PROXY_CACHE_CLEAN_INTERVAL)
}

const getDiskSpace = async (dir: string): Promise<AnyListen.IPCList.DiskSpaceInfo> => {
  const stats = await fs.statfs(dir)
  return {
    total: stats.blocks * stats.bsize,
    free: stats.bavail * stats.bsize,
  }
}

const countLocalSongs = async (): Promise<number> => {
  const lists = await getAllUserLists()
  let songCount = 0
  const localRootLists = (lists.userList ?? []).filter((list) => list.type === 'local' && !list.meta.folderTreeRootId)
  for (const list of localRootLists) {
    try {
      songCount += (await getListMusics(list.id)).length
    } catch {}
  }
  return songCount
}

// mac-disk.json 由 Mac 上的同步脚本每次运行写入并同步到本机
const readMacInfo = async (): Promise<AnyListen.IPCList.SystemStatus['mac']> => {
  try {
    const raw = await fs.readFile(path.join(getSyncDir(), 'mac-disk.json'), 'utf8')
    const data = JSON.parse(raw) as { total?: unknown; free?: unknown; updatedAt?: unknown; songCount?: unknown }
    if (typeof data.total === 'number' && typeof data.free === 'number' && typeof data.updatedAt === 'number') {
      return {
        total: data.total,
        free: data.free,
        updatedAt: data.updatedAt,
        songCount: typeof data.songCount === 'number' ? data.songCount : null,
      }
    }
  } catch {}
  return null
}

export const getSystemStatus = async (): Promise<AnyListen.IPCList.SystemStatus> => {
  const [vps, mac, songCount] = await Promise.all([getDiskSpace(appState.dataPath), readMacInfo(), countLocalSongs()])
  return { vps: { ...vps, songCount }, mac }
}
