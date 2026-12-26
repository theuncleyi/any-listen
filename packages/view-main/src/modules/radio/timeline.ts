// 电台回放时间线：记录最近播过的电台歌曲（可一键加回待播）
const TIMELINE_KEY = 'radioPlayedTimeline'
const TIMELINE_MAX = 24

export interface RadioTimelineEntry {
  at: number
  musicInfo: AnyListen.Music.MusicInfo
}

export const getRadioPlayedTimeline = (): RadioTimelineEntry[] => {
  try {
    const raw = localStorage.getItem(TIMELINE_KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list)
      ? (list as RadioTimelineEntry[]).filter((entry) => entry && entry.musicInfo && typeof entry.musicInfo.id === 'string')
      : []
  } catch {
    return []
  }
}

export const recordRadioPlayed = (musicInfo: AnyListen.Music.MusicInfo) => {
  if (!musicInfo || !musicInfo.id) return
  try {
    const entry: RadioTimelineEntry = { at: Date.now(), musicInfo }
    const list = [entry, ...getRadioPlayedTimeline().filter((item) => item.musicInfo.id !== musicInfo.id)].slice(0, TIMELINE_MAX)
    localStorage.setItem(TIMELINE_KEY, JSON.stringify(list))
  } catch {}
}
