const PREFS_KEY = 'anylistenDownloadFolderPrefs'

interface FolderPrefs {
  songs: Record<string, string>
  singers: Record<string, string>
}

const loadPrefs = (): FolderPrefs => {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return { songs: {}, singers: {} }
    const data = JSON.parse(raw) as Partial<FolderPrefs>
    return { songs: data.songs ?? {}, singers: data.singers ?? {} }
  } catch {
    return { songs: {}, singers: {} }
  }
}

const trimRecord = (record: Record<string, string>, max: number) => {
  const keys = Object.keys(record)
  if (keys.length <= max) return
  for (const key of keys.slice(0, keys.length - max)) delete record[key]
}

const savePrefs = (prefs: FolderPrefs) => {
  try {
    trimRecord(prefs.songs, 800)
    trimRecord(prefs.singers, 400)
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {}
}

const normalizeSinger = (singer?: string) => (singer ?? '').trim().toLowerCase()

const getLastDownloadFolder = (): string => {
  try {
    return localStorage.getItem('anylistenLastDownloadFolder') ?? ''
  } catch {
    return ''
  }
}

export const rememberDownloadFolders = (entries: Array<{ musicInfo: AnyListen.Music.MusicInfo; folder: string }>) => {
  if (!entries.length) return
  const prefs = loadPrefs()
  for (const { musicInfo, folder } of entries) {
    prefs.songs[musicInfo.id] = folder
    const singer = normalizeSinger(musicInfo.singer)
    if (singer) prefs.singers[singer] = folder
  }
  savePrefs(prefs)
}

export const learnFromDownloadList = (savePath: string, list: AnyListen.Download.ListItem[]) => {
  const base = savePath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!base) return
  const prefs = loadPrefs()
  let changed = false
  for (const item of list) {
    const info = item.metadata?.musicInfo
    const filePath = item.metadata?.filePath
    if (!info || !filePath) continue
    const norm = filePath.replace(/\\/g, '/')
    if (!norm.startsWith(`${base}/`)) continue
    const rel = norm.slice(base.length + 1)
    const folder = rel.includes('/') ? rel.split('/')[0]! : ''
    prefs.songs[info.id] = folder
    const singer = normalizeSinger(info.singer)
    if (singer) prefs.singers[singer] = folder
    changed = true
  }
  if (changed) savePrefs(prefs)
}

export const getSongsToFolderDefaults = (songs: AnyListen.Music.MusicInfo[]): Record<string, string> => {
  const prefs = loadPrefs()
  const lastFolder = getLastDownloadFolder()
  const defaults: Record<string, string> = {}
  for (const info of songs) {
    const bySong = prefs.songs[info.id]
    if (bySong != null) {
      defaults[info.id] = bySong
      continue
    }
    const singer = normalizeSinger(info.singer)
    const bySinger = singer ? prefs.singers[singer] : undefined
    defaults[info.id] = bySinger ?? lastFolder
  }
  return defaults
}
