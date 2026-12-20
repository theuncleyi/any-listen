import crypto from 'node:crypto'
import fs from 'node:fs'

import { LIST_IDS } from '@any-listen/common/constants'

import { appendSyncOps } from '../../../common/syncFiles'
import { dbPrepare } from './db'

const MIGRATION_KEY = 'local_id_migration_v1'

interface LocalRow {
  id: string
  list_id: string
  name: string
  singer: string
  interval: string | null
  meta: string
}

const hashFile = (filePath: string): string | null => {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

const readRatingMap = (): Record<string, number> => {
  const result = dbPrepare<[], { field_value?: string }>(
    `SELECT "field_value" FROM "main"."metadata" WHERE "field_name"='music_ratings'`
  ).get()
  if (!result?.field_value) return {}
  try {
    return JSON.parse(result.field_value) as Record<string, number>
  } catch {
    return {}
  }
}

const writeRatingMap = (map: Record<string, number>) => {
  dbPrepare<unknown[]>(`INSERT OR REPLACE INTO "main"."metadata" ("field_name", "field_value") VALUES (?, ?)`).run(
    'music_ratings',
    JSON.stringify(map)
  )
}

/**
 * 一次性迁移：本地歌 id 从「文件绝对路径」改为「sha1(文件内容)」。
 * 同时补写同步日志（ratings/love）的补偿 op，避免旧日志回放把旧 id 复活。
 */
export const migrateLocalMusicIdToHash = async (deviceId: string): Promise<void> => {
  if (!deviceId) return
  const marker = dbPrepare<[], { field_value?: string }>(
    `SELECT "field_value" FROM "main"."metadata" WHERE "field_name"='${MIGRATION_KEY}'`
  ).get()
  if (marker) return
  const rows = dbPrepare<[], LocalRow>(
    `SELECT "id", "list_id", "name", "singer", "interval", "meta" FROM "main"."my_list_music_info" WHERE "is_local"=1`
  ).all()
  const idMap = new Map<string, string>()
  const newMetaRaw = new Map<string, string>()
  for (const row of rows) {
    if (idMap.has(row.id)) continue
    let meta: { deviceId?: string; filePath?: string; musicId?: string } | null = null
    try {
      meta = JSON.parse(row.meta) as typeof meta
    } catch {}
    if (!meta || meta.deviceId !== deviceId || !meta.filePath) continue
    if (row.id !== meta.filePath) continue
    if (!fs.existsSync(meta.filePath)) continue
    const newId = hashFile(meta.filePath)
    if (!newId) continue
    idMap.set(row.id, newId)
    newMetaRaw.set(row.id, JSON.stringify({ ...meta, musicId: newId }))
  }
  if (idMap.size) {
    for (const row of rows) {
      const newId = idMap.get(row.id)
      if (!newId) continue
      dbPrepare<unknown[]>(`UPDATE "main"."my_list_music_info" SET "id"=?, "meta"=? WHERE "id"=? AND "list_id"=?`).run(
        newId,
        newMetaRaw.get(row.id)!,
        row.id,
        row.list_id
      )
    }
    for (const [oldId, newId] of idMap) {
      dbPrepare<unknown[]>(`UPDATE "main"."my_list_music_info_order" SET "music_id"=? WHERE "music_id"=?`).run(
        newId,
        oldId
      )
      try {
        dbPrepare<unknown[]>(`UPDATE "main"."lyric" SET "id"=? WHERE "id"=?`).run(newId, oldId)
      } catch {}
      try {
        dbPrepare<unknown[]>(`UPDATE "main"."music_info_other_source" SET "id"=? WHERE "id"=?`).run(newId, oldId)
      } catch {}
    }
    try {
      // 清空当前播放队列，避免旧 id 队列残留（下次播歌重新入队）
      dbPrepare(`DELETE FROM "main"."play_list_music_info"`).run()
    } catch {}
    // 评分 map 换 key + 同步日志补偿（旧 id 清零 + 新 id 写值）
    const ratings = readRatingMap()
    const ratingOps: Array<{ t: number; id: string; r: number }> = []
    let ratingsChanged = false
    for (const [oldId, newId] of idMap) {
      if (!(oldId in ratings)) continue
      const r = ratings[oldId]
      delete ratings[oldId]
      ratings[newId] = r
      ratingsChanged = true
      const t = Date.now()
      ratingOps.push({ t, id: oldId, r: 0 }, { t, id: newId, r })
    }
    if (ratingsChanged) {
      writeRatingMap(ratings)
      appendSyncOps('ratings', ratingOps)
    }
    // love 列表同步日志补偿
    const loveOps: object[] = []
    for (const row of rows) {
      if (row.list_id !== LIST_IDS.LOVE) continue
      const newId = idMap.get(row.id)
      if (!newId) continue
      let metaObj: Record<string, unknown> = {}
      try {
        metaObj = JSON.parse(newMetaRaw.get(row.id)!) as Record<string, unknown>
      } catch {}
      const t = Date.now()
      loveOps.push({ t, op: 'remove', id: row.id })
      loveOps.push({
        t,
        op: 'add',
        id: newId,
        music: {
          id: newId,
          name: row.name,
          singer: row.singer,
          isLocal: true,
          interval: row.interval ?? undefined,
          meta: metaObj,
        },
      })
    }
    if (loveOps.length) appendSyncOps('love', loveOps)
  }
  dbPrepare<unknown[]>(`INSERT OR REPLACE INTO "main"."metadata" ("field_name", "field_value") VALUES (?, ?)`).run(
    MIGRATION_KEY,
    '1'
  )
}
