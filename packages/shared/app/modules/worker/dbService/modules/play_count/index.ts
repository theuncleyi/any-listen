import {
  clearPlayCount,
  countPlayCount,
  insertPlayCount,
  insertPlayLog,
  queryAllPlayCount,
  queryPlayCount,
  queryPlayLogs,
  updatePlayCount,
  updatePlayTime,
} from './dbHelper'
import type { PlayCount, PlayCountKey, PlayTime } from './statements'
import { appendPlayStatsOp, getSyncedPlayStatistics, migratePlayStatsFromDB } from './sync'

/**
 * 获取播放统计
 * @param id 歌曲id
 * @returns 播放统计
 */
export const getPlayCount = (info: PlayCountKey) => {
  return queryPlayCount(info) ?? { count: 0, time: 0 }
}

/**
 * 保存播放次数统计
 * @param info url信息
 */
export const playCountAdd = (info: PlayCountKey) => {
  let count = queryPlayCount(info)
  if (count) updatePlayCount({ ...info, count: count.count + 1 })
  else insertPlayCount([{ ...info, count: 1, time: 0 }])
  appendPlayStatsOp({ op: 'count', name: info.name, singer: info.singer })
}

/**
 * 保存播放次数统计
 * @param info url信息
 */
export const playCountOverwrite = (info: PlayCount) => {
  let count = queryPlayCount(info)
  if (count) updatePlayCount(info)
  else insertPlayCount([{ ...info, time: 0 }])
}

/**
 * 保存播放时长统计
 * @param info url信息
 */
export const playTimeAdd = (info: PlayTime) => {
  let count = queryPlayCount(info)
  if (count) updatePlayTime({ ...info, time: count.time + info.time })
  else insertPlayCount([{ ...info, count: 1 }])
  const sec = Math.round(info.time)
  if (sec > 0) appendPlayStatsOp({ op: 'time', name: info.name, singer: info.singer, sec })
}

/**
 * 保存播放时长统计
 * @param info url信息
 */
export const playTimeOverwrite = (info: PlayTime) => {
  let count = queryPlayCount(info)
  if (count) updatePlayTime(info)
  else insertPlayCount([{ ...info, count: 1 }])
}

/**
 * 清空播放统计
 */
export const playCountClear = () => {
  clearPlayCount()
}

/**
 * 统计播放统计数量
 */
export const playCountCount = () => {
  return countPlayCount()
}

/**
 * 记录一次歌曲播放日志
 */
export const playLogAdd = (info: PlayCountKey) => {
  insertPlayLog({
    time: Date.now(),
    type: 'music_play',
    content: JSON.stringify({ name: info.name, singer: info.singer }),
  })
}

// 听歌统计查询较重（要扫播放日志），结果缓存 5 分钟，避免每次进电台/预热都卡 DB worker
let playStatsCache: { at: number; data: AnyListen.IPCList.PlayStatistics } | null = null
const PLAY_STATS_CACHE_TTL = 5 * 60 * 1000
export const invalidatePlayStatisticsCache = () => {
  playStatsCache = null
}
/**
 * 获取听歌统计信息（合并多端共享的播放记录）
 */
export const getPlayStatistics = (): AnyListen.IPCList.PlayStatistics => {
  if (playStatsCache && Date.now() - playStatsCache.at < PLAY_STATS_CACHE_TTL) return playStatsCache.data
  migratePlayStatsFromDB(queryAllPlayCount(), queryPlayLogs())
  const data = getSyncedPlayStatistics()
  playStatsCache = { at: Date.now(), data }
  return data
}
