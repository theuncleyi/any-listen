export type RadioMode = 'personal' | 'random'

const MODE_STORAGE_KEY = 'radioMode'

const loadMode = (): RadioMode => {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === 'random' ? 'random' : 'personal'
  } catch {
    return 'personal'
  }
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
  | 'seedSinger'
  | 'seedAlbum'
  | 'seedFolder'
  | 'hot'
  | 'explore'
  | 'fallback'

export interface RadioReason {
  kind: RadioReasonKind
  value?: string
  num?: number
}

export interface RadioStoreState {
  active: boolean
  open: boolean
  /** 是否展示「种子电台」页面（独立于电台主页面，可返回电台主页面） */
  seedOpen: boolean
  mode: RadioMode
  seedName: string
  seedSinger: string
  lastDislike: RadioLastDislike | null
  /** 每首歌的推荐理由（key = musicInfo.id） */
  reasons: Record<string, RadioReason>
}

export const radioState = $state<RadioStoreState>({
  active: false,
  open: false,
  seedOpen: false,
  mode: loadMode(),
  seedName: '',
  seedSinger: '',
  lastDislike: null,
  reasons: {},
})

export const saveRadioMode = (mode: RadioMode) => {
  radioState.mode = mode
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode)
  } catch {}
}
