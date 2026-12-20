import { exposeWorker } from '../utils/worker'
import { breakChangeBackup, setBackupPath } from './backupTask'
import { init, backupDB, getDB } from './db'
import {
  dislike_list,
  download,
  lyric,
  metadata,
  music_library,
  music_other_source,
  music_url,
  play_count,
  play_list,
} from './modules/index'
import { migrateDownloadedSongsFromDB } from './modules/download/sync'
import { migrateLocalMusicIdToHash } from './localIdMigration'

const common = {
  init: async (...args: Parameters<typeof init>) => {
    const res = await init(...args)
    if (res !== null) {
      // 开启跨端共享下载列表前，先做一次历史数据迁移
      try {
        migrateDownloadedSongsFromDB()
      } catch (err) {
        console.error('[downloadedSongs] migrate from DB failed:', err)
      }
      // 一次性迁移：本地歌 id 从绝对路径改为内容 sha1（args[2] = machineId = deviceId）
      try {
        await migrateLocalMusicIdToHash(args[2])
      } catch (err) {
        console.error('[localIdMigration] migrate failed:', err)
      }
    }
    return res
  },
  backupDB,
  breakChangeBackup: async () => {
    await breakChangeBackup(getDB())
  },
  setBackupPath: async (backupPath: string) => {
    await setBackupPath(backupPath)
  },
}

void exposeWorker<{
  inited: () => void
}>({
  ...common,
  ...metadata,
  ...play_list,
  ...music_library,
  ...lyric,
  ...music_url,
  ...music_other_source,
  ...download,
  ...dislike_list,
  ...play_count,
}).then(({ remote }) => {
  remote.inited()
})

export type workerDBSeriveTypes = typeof common &
  typeof metadata &
  typeof play_list &
  typeof music_library &
  typeof lyric &
  typeof music_url &
  typeof music_other_source &
  typeof download &
  typeof dislike_list &
  typeof play_count
