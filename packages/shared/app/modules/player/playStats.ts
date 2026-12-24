import { workers } from '../worker'
import { playerEvent } from './event'
import { getPlayMusicInfo } from './state'

let curKey = ''
let curName = ''
let curSinger = ''
let lastPos = 0
let accTime = 0

const flushTime = () => {
  const time = Math.floor(accTime)
  if (time < 1 || !curName) {
    accTime = 0
    return
  }
  accTime -= time
  void workers.dbService
    .playTimeAdd({ name: curName, singer: curSinger, time })
    .catch(() => {})
}

const resetTrack = (name: string, singer: string) => {
  flushTime()
  curName = name
  curSinger = singer
  lastPos = 0
  accTime = 0
  curKey = ''
}

export const recordMusicPlay = (musicInfo: { name?: string; singer?: string }) => {
  const name = musicInfo.name?.trim() ?? ''
  const singer = musicInfo.singer?.trim() ?? ''
  if (!name) return
  resetTrack(name, singer)
  void workers.dbService
    .playCountAdd({ name, singer })
    .catch(() => {})
  void workers.dbService
    .playLogAdd({ name, singer })
    .catch(() => {})
}

const handleProgress = (progress: AnyListen.IPCPlayer.Progress) => {
  const info = getPlayMusicInfo()
  if (!info) return
  const mInfo = info.musicInfo
  const name = mInfo.name?.trim() ?? ''
  if (!name) return
  const singer = mInfo.singer?.trim() ?? ''
  const key = info.itemId
  if (key != curKey || name != curName || singer != curSinger) {
    flushTime()
    curKey = key
    curName = name
    curSinger = singer
    lastPos = progress.nowPlayTime
    accTime = 0
    return
  }
  const now = progress.nowPlayTime
  // 仅累计自然播放推进的时间，跳过拖动进度条造成的跳变
  if (now > lastPos && now - lastPos <= 5) accTime += now - lastPos
  lastPos = now
  if (accTime >= 20) flushTime()
}

let inited = false
export const initPlayStats = () => {
  if (inited) return
  inited = true
  playerEvent.on('progress', handleProgress)
}
