import { appendSyncOps as appendSyncOpsFile, readSyncOps as readSyncOpsFile } from '../../../../../common/syncFiles'

import { dbPrepare } from '../../db'

// 跨端共享的评分变更日志（每端独立文件，读取时合并所有端文件）
const SYNC_NAME = 'ratings'

interface RatingSyncOp {
  t: number
  id: string
  r: number
}

const readLocalRatings = (): Record<string, number> => {
  const result = dbPrepare<[], { field_value: string }>(`
    SELECT "field_value"
    FROM "main"."metadata"
    WHERE "field_name"='music_ratings'
  `).get()
  if (result?.field_value) {
    try {
      return JSON.parse(result.field_value) as Record<string, number>
    } catch {}
  }
  return {}
}

const writeLocalRatings = (map: Record<string, number>) => {
  dbPrepare<string>(
    `
    INSERT INTO "main"."metadata" ("field_name", "field_value")
    VALUES ('music_ratings', ?)
  `
  ).run(JSON.stringify(map))
}

const isValidRatingOp = (op: unknown): op is RatingSyncOp => {
  const o = op as RatingSyncOp | null
  return !!o && typeof o.id === 'string' && typeof o.r === 'number'
}

const readSyncOps = (): RatingSyncOp[] => readSyncOpsFile<RatingSyncOp>(SYNC_NAME, isValidRatingOp)

const appendSyncOps = (ops: Array<{ id: string; r: number }>) => {
  if (!ops.length) return
  const t = Date.now()
  appendSyncOpsFile(
    SYNC_NAME,
    ops.map((op) => ({ t, id: op.id, r: op.r }))
  )
}

/**
 * 获取歌曲评分映射（歌曲 id -> 评分，0.5 步进，范围 0.5-5）
 */
export const getMusicRatings = (): Record<string, number> => {
  const local = readLocalRatings()
  const ops = readSyncOps()
  const seen = new Set<string>()
  let changed = false
  for (const op of ops) {
    seen.add(op.id)
    if (op.r > 0) {
      if (local[op.id] !== op.r) {
        local[op.id] = op.r
        changed = true
      }
    } else if (op.id in local) {
      delete local[op.id]
      changed = true
    }
  }
  // 只有本端才有的评分（开启同步前打的）补写进共享日志，让另一端也能拿到
  const toPublish: Array<{ id: string; r: number }> = []
  for (const [id, r] of Object.entries(local)) {
    if (!seen.has(id)) toPublish.push({ id, r })
  }
  appendSyncOps(toPublish)
  if (changed) writeLocalRatings(local)
  return local
}

/**
 * 保存歌曲评分映射
 */
export const saveMusicRatings = (map: Record<string, number>) => {
  const local = readLocalRatings()
  const ops: Array<{ id: string; r: number }> = []
  for (const [id, r] of Object.entries(map)) {
    if (local[id] !== r) ops.push({ id, r })
  }
  for (const id of Object.keys(local)) {
    if (!(id in map)) ops.push({ id, r: 0 })
  }
  appendSyncOps(ops)
  writeLocalRatings(map)
}
