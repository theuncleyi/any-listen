// import { initDielikeList } from './dislikeList'
import { initDislikeList } from '@any-listen/app/modules/dislikeList'
import { initAppLog } from '@any-listen/app/modules/logs'
import { initProxyServer } from '@any-listen/app/modules/proxyServer'
import { API_PREFIX, PROXY_SERVER_PATH } from '@any-listen/common/constants'

import { appState } from '../app'
// import { initUserApi } from './userApi'
import { workers } from '../worker'
import { initCommand } from './command'
import { initExtension } from './extension'
import { initFolderTreeList } from './folderTreeList'
import { initHotKey } from './hotKey'
import { initMusicList } from './musicList'
import { initPlayer } from './player'
import { initResources } from './resources'
import { initSync } from './sync'
import { initProxyCacheCleanup } from './system'
// import { initMusicList } from './musicList'
import { initTheme } from './theme'

export const initModules = async () => {
  await Promise.all([
    initHotKey(),
    initPlayer(),
    initTheme(),
    initDislikeList(workers.dbService),
    initMusicList(),
    initFolderTreeList(),
    initExtension(),
    initResources(),
    initSync(),
    initProxyServer(
      import.meta.env.DEV ? 'http://localhost:9500' : '.',
      `${API_PREFIX}${PROXY_SERVER_PATH}`,
      appState.cacheDataPath
    ),
    initCommand(),
    initAppLog(appState.dataPath),
  ])
  initProxyCacheCleanup()
  // 预热听歌统计缓存（要扫播放日志，较重）：纯后台，避免首次进电台/预热时把 DB worker 堵住
  setTimeout(() => {
    void workers.dbService.getPlayStatistics().catch(() => {})
  }, 3000)
  // initMusicList()
  // initDielikeList()
  // initUserApi()
}
