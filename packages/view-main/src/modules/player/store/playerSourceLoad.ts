/* eslint-disable @typescript-eslint/no-unnecessary-condition */
// 播放地址解析与音频加载（从 playerActions.ts 拆出，行为不变）
import { getFriendlySourceError } from '@any-listen/common/sourceError'

import { cacheOnlineTrackInBackground, getOfflineTrackUrl } from '@/modules/offlineCache/audioCache'
import { getSongPlatform, recordPlatformResult } from '@/modules/radio/platformHealth'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { fadeInTrack, getSrc, hasGaplessPrepared, setPlay, setResource, takeOverGapless } from '@/plugins/player'

import * as commit from './commit'
import { playerEvent } from './event'
import { getMusicUrl } from './playerRemoteAction'
import { playerState } from './state'

let gettingUrlId = ''
// 当前音频元素里实际装着的那首歌的 id：暂停状态下切歌只更新了播放信息没换音频源，
// 恢复播放时必须据此判断是否需要重新加载新歌，否则会续播上一首
let loadedMusicId = ''
export const getLoadedMusicId = () => loadedMusicId
export const getGettingUrlId = () => gettingUrlId
export const resetLoadedMusicId = () => {
  loadedMusicId = ''
}

// 自动切换下一首的回调由 playerActions 注入（避免模块循环依赖）
let onDelayNext: (() => void) | null = null
export const setDelayNextHandler = (handler: () => void) => {
  onDelayNext = handler
}

const createDelayNextTimeout = (delay: number) => {
  let timeout: number | null
  const clearDelayNextTimeout = () => {
    // console.log(this.timeout)
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
  }

  const addDelayNextTimeout = () => {
    clearDelayNextTimeout()
    timeout = setTimeout(() => {
      timeout = null
      if (!playerState.playing) return
      console.warn('delay next timeout timeout', delay)
      onDelayNext()
    }, delay)
  }

  return {
    clearDelayNextTimeout,
    addDelayNextTimeout,
  }
}
const { addDelayNextTimeout, clearDelayNextTimeout } = createDelayNextTimeout(5000)
const { addDelayNextTimeout: addLoadTimeout, clearDelayNextTimeout: clearLoadTimeout } = createDelayNextTimeout(100000)
export { clearDelayNextTimeout, clearLoadTimeout }

/**
 * 检查音乐信息是否已更改
 */
const diffCurrentMusicInfo = (curMusicInfo: AnyListen.Music.MusicInfo): boolean => {
  // return curMusicInfo !== playMusicInfo.musicInfo || isPlay.value
  return (
    gettingUrlId != curMusicInfo.id ||
    curMusicInfo.id != playerState.playMusicInfo?.musicInfo.id ||
    (!!getSrc() && playerState.playerPlaying)
  )
}

// let cancelDelayRetry: (() => void) | null = null
// const delayRetry = async (musicInfo: AnyListen.Music.MusicInfo, isRefresh = false): Promise<string | null> => {
//   // if (cancelDelayRetry) cancelDelayRetry()
//   return new Promise<string | null>((resolve, reject) => {
//     const time = getRandom(2, 6)
//     commit.setStatusText(i18n.t('player__geting_url_delay_retry', { time }))
//     const timeout = setTimeout(() => {
//       getMusicPlayUrl(musicInfo, isRefresh, true)
//         .then((result) => {
//           cancelDelayRetry = null
//           resolve(result)
//         })
//         .catch(async (err: Error) => {
//           cancelDelayRetry = null
//           reject(err)
//         })
//     }, time * 1000)
//     cancelDelayRetry = () => {
//       clearTimeout(timeout)
//       cancelDelayRetry = null
//       resolve(null)
//     }
//   })
// }
const getMusicPlayUrl = async (
  musicInfo: AnyListen.Music.MusicInfo,
  isRefresh = false,
  isRetryed = false
): Promise<string | null> => {
  // this.musicInfo.url = await getMusicPlayUrl(targetSong, type)
  commit.setStatusText(i18n.t('player__geting_url'))
  if (settingState.setting['player.autoSkipOnError']) addLoadTimeout()

  // const type = getPlayType(settingState.setting['player.playQuality'], musicInfo)

  return getMusicUrl({ musicInfo, isRefresh })
    .then(({ url }) => {
      recordPlatformResult(getSongPlatform(musicInfo), true)
      console.log('url', url)
      if (diffCurrentMusicInfo(musicInfo)) return null
      // console.log(url)
      return url
    })
    .catch(async (err: Error) => {
      // console.log('err', err.message)
      if (!playerState.playing || diffCurrentMusicInfo(musicInfo)) {
        return null
      }

      // if (err.message == requestMsg.tooManyRequests) return delayRetry(musicInfo, isRefresh)

      // 「找不到源」是确定性失败，重试一次也一样，直接抛出让上层快速跳过
      if (!isRetryed && !/source not found|no source/i.test(err.message)) {
        return getMusicPlayUrl(musicInfo, isRefresh, true)
      }

      recordPlatformResult(getSongPlatform(musicInfo), false, true)
      throw err
    })
}

export const setMusicUrl = (musicInfo: AnyListen.Music.MusicInfo, isRefresh?: boolean) => {
  // if (settingState.setting['player.autoSkipOnError']) addLoadTimeout()
  if (!playerState.playing || !diffCurrentMusicInfo(musicInfo)) return
  // 无缝衔接：下一首已在备用音频元素里预缓冲就绪，直接接管，不再走取链/重新加载
  if (hasGaplessPrepared(musicInfo.id)) {
    if (takeOverGapless()) {
      gettingUrlId = musicInfo.id
      loadedMusicId = musicInfo.id
      if (playerState.playing) setPlay()
      gettingUrlId = ''
      return
    }
  }
  // if (cancelDelayRetry) cancelDelayRetry()
  gettingUrlId = musicInfo.id
  const offlineFirst = !musicInfo.isLocal && typeof navigator !== 'undefined' && navigator.onLine === false
  const resolveUrl = async (): Promise<string | null> => {
    if (offlineFirst) {
      const blobUrl = await getOfflineTrackUrl(musicInfo.id).catch(() => null)
      if (blobUrl) return blobUrl
    }
    return getMusicPlayUrl(musicInfo, isRefresh)
  }
  void resolveUrl()
    .then((url) => {
      if (!url) return
      // 异步解析期间又切歌了：丢弃过期的解析结果
      if (playerState.playMusicInfo?.musicInfo.id !== musicInfo.id) return
      setResource(url)
      fadeInTrack()
      loadedMusicId = musicInfo.id
      // 播放中的在线歌曲后台缓存整首，供离线时回退播放
      if (!url.startsWith('blob:')) cacheOnlineTrackInBackground(musicInfo, url)
      // 显式调用 play()，避免锁屏/后台等场景下依赖 autoplay 属性不生效
      if (playerState.playing) setPlay()
    })
    .catch(async (err: Error) => {
      // 取链失败 / 离线：尝试播放本地离线缓存
      const blobUrl = await getOfflineTrackUrl(musicInfo.id).catch(() => null)
      if (blobUrl && playerState.playMusicInfo?.musicInfo.id === musicInfo.id) {
        setResource(blobUrl)
        fadeInTrack()
        loadedMusicId = musicInfo.id
        if (playerState.playing) setPlay()
        return
      }
      // 首次取链失败（如源插件超时被重置）：稍后强制刷新 URL 重试一次（服务端会走备用音源）
      if (!isRefresh && playerState.playMusicInfo?.musicInfo.id === musicInfo.id) {
        console.warn('[player] resolve url failed, retry with refresh:', err.message)
        window.setTimeout(() => {
          if (playerState.playing && playerState.playMusicInfo?.musicInfo.id === musicInfo.id) {
            setMusicUrl(musicInfo, true)
          }
        }, 600)
        return
      }
      console.log(err)
      commit.setStatusText(getFriendlySourceError(err.message))
      playerEvent.error()
      if (settingState.setting['player.autoSkipOnError']) addDelayNextTimeout()
    })
    .finally(() => {
      if (musicInfo.id === playerState.playMusicInfo?.musicInfo.id) {
        gettingUrlId = ''
        clearLoadTimeout()
      }
    })
}
