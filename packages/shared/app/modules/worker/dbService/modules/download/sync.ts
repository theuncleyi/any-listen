import { migrateDownloadedSongs } from '../../../../downloadedSongs'
import { getDBPath } from '../../db'
import { queryDownloadList } from './dbHelper'

/** 把当前数据库里的历史下载记录迁移到跨端共享文件（每个数据库只需迁移一次） */
export const migrateDownloadedSongsFromDB = () => {
  const rows = queryDownloadList()
  const items = rows.map((row) => {
    let name = ''
    let singer = ''
    try {
      const musicInfo = JSON.parse(row.music_info) as { name?: string; singer?: string }
      name = musicInfo.name ?? ''
      singer = musicInfo.singer ?? ''
    } catch {}
    return { id: row.id, name, singer }
  })
  migrateDownloadedSongs(getDBPath(), items)
}
