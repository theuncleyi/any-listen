import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { appendSyncOps, readSyncOps } from '../../common/syncFiles'

interface DownloadedSongItem {
  id: string
  name: string
  singer: string
}

type DownloadedSongsOp =
  | { t: number; op: 'add'; items: DownloadedSongItem[] }
  | { t: number; op: 'remove'; ids: string[] }
  | { t: number; op: 'clear' }

// 兼容旧路径：仅用于 .migrated 标记文件（每 DB 本地、不进共享目录）
const LEGACY_SYNC_FILE = path.join(os.homedir(), '.any-listen-downloads-sync.jsonl')
const SYNC_NAME = 'downloads'

const isValidDownloadedOp = (op: unknown): op is DownloadedSongsOp => {
  const o = op as DownloadedSongsOp | null
  if (!o) return false
  if (o.op === 'add') return Array.isArray(o.items)
  if (o.op === 'remove') return Array.isArray(o.ids)
  return o.op === 'clear'
}

const readOps = (): DownloadedSongsOp[] => readSyncOps<DownloadedSongsOp>(SYNC_NAME, isValidDownloadedOp)

const appendOp = (op: DownloadedSongsOp) => {
  appendSyncOps(SYNC_NAME, [op])
}

export const addDownloadedSongs = (items: DownloadedSongItem[]) => {
  const list: DownloadedSongItem[] = []
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !item.id) continue
    list.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name : '',
      singer: typeof item.singer === 'string' ? item.singer : '',
    })
  }
  if (!list.length) return
  appendOp({ t: Date.now(), op: 'add', items: list })
}

export const removeDownloadedSongs = (ids: string[]) => {
  const list = ids.filter((id) => typeof id === 'string' && id)
  if (!list.length) return
  appendOp({ t: Date.now(), op: 'remove', ids: list })
}

export const clearDownloadedSongs = () => {
  appendOp({ t: Date.now(), op: 'clear' })
}

/** 首次接入同步时把某个运行时数据库里已有的下载记录写入共享文件（每个 DB 只迁移一次） */
export const migrateDownloadedSongs = (dbPath: string, items: DownloadedSongItem[]) => {
  const hash = crypto.createHash('md5').update(dbPath || 'default').digest('hex')
  const marker = `${LEGACY_SYNC_FILE}.${hash}.migrated`
  try {
    const fd = fs.openSync(marker, 'wx')
    fs.closeSync(fd)
  } catch {
    return
  }
  addDownloadedSongs(items)
}

/** 读取共享文件，聚合出当前下载列表内的歌曲（按歌名+歌手去重），用于电台过滤 */
export const getDownloadedSongs = (): AnyListen.IPCList.DownloadedSong[] => {
  const map = new Map<string, { name: string; singer: string }>()
  for (const op of readOps()) {
    if (op.op === 'add') {
      for (const item of op.items) {
        if (!item || typeof item.id !== 'string' || !item.id) continue
        map.set(item.id, {
          name: typeof item.name === 'string' ? item.name : '',
          singer: typeof item.singer === 'string' ? item.singer : '',
        })
      }
    } else if (op.op === 'remove') {
      for (const id of op.ids) map.delete(id)
    } else {
      map.clear()
    }
  }
  const seen = new Set<string>()
  const result: AnyListen.IPCList.DownloadedSong[] = []
  for (const item of map.values()) {
    if (!item.name.trim()) continue
    const key = `${item.name.toLowerCase()}::${item.singer.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
  }
  return result
}
