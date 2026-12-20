import fs from 'node:fs/promises'
import path from 'node:path'

import { getSyncDir } from '@any-listen/app/common/syncFiles'
import { getAllUserLists, getListMusics } from '@any-listen/app/modules/musicList'

import { appState } from '@/app/app'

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
