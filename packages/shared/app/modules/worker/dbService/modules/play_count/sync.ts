import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getDBPath } from '../../db'

const SYNC_FILE = path.join(os.homedir(), '.any-listen-playstats-sync.jsonl')

// 每个运行时（web / desktop 的数据库）各自只迁移一次，避免共用标记导致另一端的旧数据漏迁
const getMigratedMarker = () => {
  const dbPath = getDBPath() || 'default'
  const hash = crypto.createHash('md5').update(dbPath).digest('hex')
  return `${SYNC_FILE}.${hash}.migrated`
}

export interface PlayStatsSyncOp {
  t: number
  op: 'count' | 'time'
  name: string
  singer: string
  sec?: number
}

const readOps = (): PlayStatsSyncOp[] => {
  let raw: string
  try {
    raw = fs.readFileSync(SYNC_FILE, 'utf8')
  } catch {
    return []
  }
  const ops: PlayStatsSyncOp[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const op = JSON.parse(line) as PlayStatsSyncOp
      if ((op?.op === 'count' || op?.op === 'time') && typeof op.name === 'string') ops.push(op)
    } catch {}
  }
  return ops
}

const appendRaw = (ops: PlayStatsSyncOp[]) => {
  if (!ops.length) return
  try {
    fs.appendFileSync(SYNC_FILE, `${ops.map((op) => JSON.stringify(op)).join('\n')}\n`)
  } catch (err) {
    console.error('[playStatsSync] write sync file failed:', err)
  }
}

export const appendPlayStatsOp = (op: Omit<PlayStatsSyncOp, 't'>, t = Date.now()) => {
  appendRaw([{ t, ...op }])
}

/** 首次启用同步时把本机 DB 中的历史统计迁移到共享文件 */
export const migratePlayStatsFromDB = (
  rows: Array<{ name: string; singer: string; count: number; time: number }>,
  logs: Array<{ time: number; content: string }>
) => {
  try {
    const fd = fs.openSync(getMigratedMarker(), 'wx')
    fs.closeSync(fd)
  } catch {
    return
  }
  const ops: PlayStatsSyncOp[] = []
  const logCounts = new Map<string, number>()
  for (const log of logs) {
    try {
      const data = JSON.parse(log.content) as { name?: string; singer?: string }
      if (!data?.name) continue
      const singer = data.singer ?? ''
      ops.push({ t: log.time, op: 'count', name: data.name, singer })
      const key = JSON.stringify([data.name, singer])
      logCounts.set(key, (logCounts.get(key) ?? 0) + 1)
    } catch {}
  }
  for (const row of rows) {
    const key = JSON.stringify([row.name, row.singer])
    const remains = Math.max(0, row.count - (logCounts.get(key) ?? 0))
    for (let i = 0; i < remains; i++) ops.push({ t: 0, op: 'count', name: row.name, singer: row.singer })
    if (row.time > 0) ops.push({ t: 0, op: 'time', name: row.name, singer: row.singer, sec: Math.round(row.time) })
  }
  appendRaw(ops)
}

export const getSyncedPlayStatistics = (): AnyListen.IPCList.PlayStatistics => {
  const ops = readOps()
  let totalCount = 0
  let totalTime = 0
  const hours = new Array<number>(24).fill(0)
  const songMap = new Map<string, { name: string; singer: string; count: number; time: number }>()
  const recentCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  const recentMap = new Map<string, { name: string; singer: string; count: number; time: number }>()
  for (const op of ops) {
    const key = JSON.stringify([op.name, op.singer])
    let song = songMap.get(key)
    if (!song) {
      song = { name: op.name, singer: op.singer, count: 0, time: 0 }
      songMap.set(key, song)
    }
    if (op.op === 'count') {
      song.count++
      totalCount++
      if (op.t > 0) {
        const hour = new Date(op.t).getHours()
        if (hour >= 0 && hour < 24) hours[hour]++
        if (op.t >= recentCutoff) {
          let recent = recentMap.get(key)
          if (!recent) {
            recent = { name: op.name, singer: op.singer, count: 0, time: 0 }
            recentMap.set(key, recent)
          }
          recent.count++
        }
      }
    } else {
      const sec = Math.max(0, Math.round(op.sec ?? 0))
      if (sec <= 0) continue
      song.time += sec
      totalTime += sec
    }
  }
  const songs = Array.from(songMap.values()).sort((a, b) => b.count - a.count || b.time - a.time)
  const singerMap = new Map<string, { count: number; time: number }>()
  for (const song of songs) {
    const singers = song.singer
      .split(/[、,，&/／;；]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (!singers.length) singers.push('')
    for (const singer of singers) {
      const info = singerMap.get(singer)
      if (info) {
        info.count += song.count
        info.time += song.time
      } else {
        singerMap.set(singer, { count: song.count, time: song.time })
      }
    }
  }
  const singers = Array.from(singerMap.entries())
    .map(([name, info]) => ({ name, count: info.count, time: info.time }))
    .sort((a, b) => b.count - a.count || b.time - a.time)
  const recentSongs = Array.from(recentMap.values()).sort((a, b) => b.count - a.count)
  return { totalCount, totalTime, songs, singers, recentSongs, hours }
}
