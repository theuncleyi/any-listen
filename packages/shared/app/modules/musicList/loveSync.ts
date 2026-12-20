import { appendSyncOps, readSyncOps } from '../../common/syncFiles'

// 跨端共享的收藏列表（love）变更日志（每端独立文件，读取时合并所有端文件）
const SYNC_NAME = 'love'

export interface LoveSyncOp {
  t: number
  op: 'add' | 'remove'
  id: string
  music?: AnyListen.Music.MusicInfo
}

const isValidLoveOp = (op: unknown): op is LoveSyncOp => {
  const o = op as LoveSyncOp | null
  if (!o || typeof o.id !== 'string') return false
  if (o.op === 'add') return !!o.music && typeof o.music === 'object'
  return o.op === 'remove'
}

export const readLoveSyncOps = (): LoveSyncOp[] => readSyncOps<LoveSyncOp>(SYNC_NAME, isValidLoveOp)

const appendOps = (ops: Array<{ op: 'add' | 'remove'; id: string; music?: AnyListen.Music.MusicInfo }>) => {
  if (!ops.length) return
  const t = Date.now()
  appendSyncOps(
    SYNC_NAME,
    ops.map((op) => ({ t, ...op }))
  )
}

export const appendLoveSyncAdd = (musicInfos: AnyListen.Music.MusicInfo[]) => {
  appendOps(musicInfos.map((music) => ({ op: 'add' as const, id: music.id, music })))
}

export const appendLoveSyncRemove = (ids: string[]) => {
  appendOps(ids.map((id) => ({ op: 'remove' as const, id })))
}
