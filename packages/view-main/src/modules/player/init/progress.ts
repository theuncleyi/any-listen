import { getDocumentHidden, onVisibilityChange } from '@any-listen/web'

import { onRelease } from '@/modules/app/shared'
import { commandEvent } from '@/modules/command/event'
import { updateListMusic } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { getCurrentTime, getDuration, onTimeupdate, setCurrentTime } from '@/plugins/player'
import { createUnsubscriptionSet, formatPlayTime2, getRandom } from '@/shared'

import { onPlayerCreated } from '../shared'
import { setMaxPlayTime, setNowPlayTime, skipNext } from '../store/actions'
import { playerEvent } from '../store/event'
import { playerState } from '../store/state'

// const delaySavePlayInfo = throttle(savePlayInfo, 2000)

let restorePlayTime = 0
const mediaBuffer: {
  timeout: number | null
  playTime: number
} = {
  timeout: null,
  playTime: 0,
}

// const updateMusicInfo = useCommit('list', 'updateMusicInfo')
const seekTo = (time: number) => {
  setNowPlayTime(time)
  setCurrentTime(time)
}

const startBuffering = () => {
  // 缓冲时不再自动向前 seek 跳过「卡住」的部分：那样会让切歌后前十几秒被跳过/无声。
  // 现在只记录等待，卡死由 playErrorHandler 的加载超时处理。
  if (mediaBuffer.timeout) return
  mediaBuffer.timeout = setTimeout(() => {
    mediaBuffer.timeout = null
    mediaBuffer.playTime = 0
  }, 3000)
}
const clearBufferTimeout = () => {
  console.log('clear t')
  if (!mediaBuffer.timeout) return
  clearTimeout(mediaBuffer.timeout)
  mediaBuffer.timeout = null
  mediaBuffer.playTime = 0
}
const setProgress = (time: number, maxTime?: number, isRestore = false) => {
  if (!playerState.musicInfo.id) return
  console.log('setProgress', time, maxTime)
  // 只有「启动时恢复上次进度」才记 restorePlayTime；用户拖动/快进/歌词跳转不能记，
  // 否则之后每次缓冲恢复（playerPlaying）都会把音频拽回这个时间点，表现为反复循环同一小段
  restorePlayTime = isRestore ? time : 0
  if (mediaBuffer.playTime) {
    clearBufferTimeout()
    mediaBuffer.playTime = time
    startBuffering()
  }
  if (maxTime != null) setMaxPlayTime(maxTime)
  seekTo(time)
}

let unregistered = createUnsubscriptionSet()
export const initProgress = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on('pause', () => {
          clearBufferTimeout()
        })
      )
      unregistered.add(
        playerEvent.on('stop', () => {
          clearBufferTimeout()
          seekTo(0)
        })
      )
      unregistered.add(
        playerEvent.on('error', () => {
          restorePlayTime ||= getCurrentTime() // 记录出错的播放时间
          console.log('handleError')
        })
      )
      unregistered.add(
        commandEvent.register('seekForward', async (time) => {
          const seekOffset = time ?? 5
          setProgress(Math.min(getCurrentTime() + seekOffset, getDuration()))
        })
      )
      unregistered.add(
        commandEvent.register('seekBackward', async (time) => {
          const seekOffset = time ?? 5
          setProgress(Math.max(getCurrentTime() - seekOffset, 0))
        })
      )
      unregistered.add(playerEvent.on('setProgress', setProgress))
      unregistered.add(
        playerEvent.on('playerLoadeddata', () => {
          setMaxPlayTime(getDuration())
          if (playerState.playMusicInfo && !playerState.playMusicInfo.musicInfo.interval) {
            void updateListMusic(playerState.playMusicInfo.listId, {
              ...playerState.playMusicInfo.musicInfo,
              interval: formatPlayTime2(playerState.progress.maxPlayTime),
            })
          }
        })
      )
      unregistered.add(
        playerEvent.on('playerPlaying', () => {
          console.log('handlePlaying', mediaBuffer.playTime, restorePlayTime)
          clearBufferTimeout()
          if (mediaBuffer.playTime) {
            let playTime = mediaBuffer.playTime
            mediaBuffer.playTime = 0
            setCurrentTime(playTime)
          } else if (restorePlayTime) {
            setCurrentTime(restorePlayTime)
            restorePlayTime = 0
          }
        })
      )
      unregistered.add(
        playerEvent.on('playerWaiting', () => {
          startBuffering()
        })
      )
      unregistered.add(
        playerEvent.on('playerEmptied', () => {
          mediaBuffer.playTime = 0
          clearBufferTimeout()
        })
      )
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          // 切歌：进度归零并清掉「恢复时间」，否则新歌 playerPlaying 时会把上一首的进度 seek 过来，
          // 表现为切歌后前十几秒被跳过/无声、从上一首的秒数开始出声
          restorePlayTime = 0
          mediaBuffer.playTime = 0
          clearBufferTimeout()
          seekTo(0)
        })
      )
      let documentHidden = getDocumentHidden()
      unregistered.add(
        playerEvent.on('progressChanged', (progress, old) => {
          if (documentHidden) return
          if (Math.abs(progress.progress - old.progress) > 0.01) {
            console.log('activePlayProgressTransition')
            playerEvent.activePlayProgressTransition()
          }
        })
      )

      unregistered.add(
        onTimeupdate(() => {
          setNowPlayTime(getCurrentTime())
        })
      )

      let currentPlayProgress = 0
      unregistered.add(
        onVisibilityChange((hidden) => {
          documentHidden = hidden
          if (documentHidden) {
            currentPlayProgress = playerState.progress.progress
          } else if (Math.abs(playerState.progress.progress - currentPlayProgress) > 0.01) {
            playerEvent.activePlayProgressTransition()
          }
        })
      )
    })
  })
}
