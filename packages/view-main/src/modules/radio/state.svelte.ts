export type RadioMode = 'personal' | 'random'

const MODE_STORAGE_KEY = 'radioMode'

// 完全随机模式已取消：电台固定为私人推荐模式（历史存过的 random 也回退为 personal）
const loadMode = (): RadioMode => {
  try {
    if (localStorage.getItem(MODE_STORAGE_KEY) === 'random') localStorage.setItem(MODE_STORAGE_KEY, 'personal')
  } catch {}
  return 'personal'
}

export type RadioDislikeReason = 'song' | 'singer' | 'version'

export interface RadioLastDislike {
  kind: RadioDislikeReason
  name: string
  singer: string
  keys: string[]
}

export type RadioReasonKind =
  | 'rated'
  | 'lovedSinger'
  | 'singer'
  | 'album'
  | 'folder'
  | 'heartbeatStyle'
  | 'heartbeatSinger'
  | 'heartbeatAlbum'
  | 'heartbeatMatch'
  | 'hot'
  | 'explore'
  | 'fallback'

export interface RadioReason {
  kind: RadioReasonKind
  value?: string
  num?: number
  /** 心动匹配命中的线索歌名（线索贡献统计用） */
  clue?: string
}

export interface RadioStoreState {
  active: boolean
  open: boolean
  /** 正在生成新的电台队列（此时页面显示加载中，不展示旧的播放歌曲） */
  building: boolean
  /** 心动模式（以一首歌为线索，推荐风格相近的歌） */
  heartbeat: boolean
  /** 心动模式的线索歌曲（主线索） */
  heartbeatSong: AnyListen.Music.MusicInfo | null
  /** 心动模式全部线索（含主线索，多线索发散） */
  heartbeatClues: AnyListen.Music.MusicInfo[]
  /** 心动线索权重（默认 1；可调 2 / 0.5） */
  heartbeatClueWeights: Record<string, number>
  /** 场景电台的曲风 key（如 guofeng / cantonese；null = 未开启场景模式） */
  sceneStyle: string | null
  /** 心情电台的心情 key（如 healing / sad；null = 未开启心情模式） */
  moodKey: string | null
  mode: RadioMode
  lastDislike: RadioLastDislike | null
  /** 每首歌的推荐理由（key = musicInfo.id） */
  reasons: Record<string, RadioReason>
  /** 正在后台补货/预检（待播列表显示「补货中…」） */
  buffering: boolean
  /** 听歌反馈提示（完整听完/快跳后短暂展示） */
  feedbackHint: string
}

export const radioState = $state<RadioStoreState>({
  active: false,
  open: false,
  building: false,
  heartbeat: false,
  heartbeatSong: null,
  heartbeatClues: [],
  heartbeatClueWeights: {},
  sceneStyle: null,
  moodKey: null,
  mode: loadMode(),
  lastDislike: null,
  reasons: {},
  buffering: false,
  feedbackHint: '',
})

export const saveRadioMode = (_mode: RadioMode) => {
  radioState.mode = 'personal'
  try {
    localStorage.setItem(MODE_STORAGE_KEY, 'personal')
  } catch {}
}
