import type { RadioThemeKind } from './themes'

export type RadioMode = 'personal' | 'random'

const MODE_STORAGE_KEY = 'radioMode'

// 完全随机模式已取消：电台固定为私人推荐模式（历史存过的 random 也回退为 personal）
const loadMode = (): RadioMode => {
  try {
    if (localStorage.getItem(MODE_STORAGE_KEY) === 'random') localStorage.setItem(MODE_STORAGE_KEY, 'personal')
  } catch {}
  return 'personal'
}

export type RadioDislikeReason = 'song' | 'singer' | 'version' | 'style' | 'theme'

export interface RadioLastDislike {
  kind: RadioDislikeReason
  name: string
  singer: string
  keys: string[]
  /** style 类型：被降权的曲风与本次权重变化（撤销时反向恢复） */
  style?: string
  styleDelta?: number
  /** theme 类型：被退出的场景/心情主题（撤销时重新进入） */
  theme?: { kind: RadioThemeKind; key: string }
  themeLabel?: string
  /** theme 类型：本次写入的主题上下文降权信息（撤销时回滚） */
  themeAvoid?: { ctx: string; style: string; lang: string }
  /** 本次连带从待播移除的歌曲及原位置（撤销时按原位置放回） */
  removedItems?: Array<{ item: AnyListen.Player.PlayMusicInfo; index: number }>
  /** 临时封禁到期时间（撤销时解除） */
  mutedUntil?: number
  /** 附带原因标签（太吵 / 太慢 / 听腻了 / 风格不对） */
  reason?: string
  /** 歌手连坐：本次一并降权的相近歌手及变化量（撤销时反向恢复） */
  coPenalty?: { singers: string[]; delta: number }
  /** 操作时的播放列表 id（撤销恢复队列前校验，避免误写别的列表） */
  listId?: string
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
  /** 当前电台主题（曲风 / 场景 / 心情）；null = 普通电台或心动模式 */
  theme: { kind: RadioThemeKind; key: string } | null
  mode: RadioMode
  lastDislike: RadioLastDislike | null
  /** 每首歌的推荐理由（key = musicInfo.id） */
  reasons: Record<string, RadioReason>
  /** 正在后台补货/预检（待播列表显示「补货中…」） */
  buffering: boolean
  /** 听歌反馈提示（完整听完/快跳后短暂展示） */
  feedbackHint: string
  /** 同会话内连续快跳同一歌手 2 首后，询问是否少推该歌手 */
  skipPrompt: { singer: string; count: number } | null
}

export const radioState = $state<RadioStoreState>({
  active: false,
  open: false,
  building: false,
  heartbeat: false,
  heartbeatSong: null,
  heartbeatClues: [],
  heartbeatClueWeights: {},
  theme: null,
  mode: loadMode(),
  lastDislike: null,
  reasons: {},
  buffering: false,
  feedbackHint: '',
  skipPrompt: null,
})

export const saveRadioMode = (_mode: RadioMode) => {
  radioState.mode = 'personal'
  try {
    localStorage.setItem(MODE_STORAGE_KEY, 'personal')
  } catch {}
}
