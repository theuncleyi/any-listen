// 离线音频缓存：播放过的在线歌曲整首缓存到 IndexedDB（不走 Service Worker 拦截，
// 避免 iOS 上合成 206 响应导致切歌卡顿/无声），断网时播放器自动回退到本地缓存。
import { buildUrl } from '@any-listen/web'

import { appState } from '@/modules/app/store/state'
import { settingState } from '@/modules/setting/store/state'

const DB_NAME = 'anylisten-offline-audio'
const STORE_NAME = 'tracks'
const MAX_TRACKS = 40
const MAX_FILE_BYTES = 20 * 1024 * 1024

export interface OfflineTrackMeta {
  id: string
  name: string
  singer: string
  size: number
  at: number
}

interface OfflineTrackRecord extends OfflineTrackMeta {
  blob: Blob
}

let dbPromise: Promise<IDBDatabase | null> | null = null
const openDb = (): Promise<IDBDatabase | null> => {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null)
        return
      }
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

const runTx = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> => {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, mode)
      const req = fn(tx.objectStore(STORE_NAME))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export const listOfflineTracks = async (): Promise<OfflineTrackMeta[]> => {
  const db = await openDb()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).getAll()
      req.onsuccess = () => {
        const list = ((req.result as OfflineTrackRecord[]) ?? [])
          .map((item) => ({ id: item.id, name: item.name, singer: item.singer, size: item.size, at: item.at }))
          .sort((a, b) => b.at - a.at)
        resolve(list)
      }
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export const getOfflineTrack = async (id: string): Promise<OfflineTrackRecord | null> => {
  if (!id) return null
  const record = await runTx<OfflineTrackRecord | undefined>('readonly', (store) => store.get(id))
  return record ?? null
}

export const hasOfflineTrack = async (id: string): Promise<boolean> => {
  const record = await getOfflineTrack(id)
  return !!record?.blob
}

export const getOfflineTrackUrl = async (id: string): Promise<string | null> => {
  const record = await getOfflineTrack(id)
  if (!record?.blob) return null
  try {
    return URL.createObjectURL(record.blob)
  } catch {
    return null
  }
}

export const removeOfflineTrack = async (id: string): Promise<void> => {
  await runTx('readwrite', (store) => store.delete(id))
}

export const clearOfflineTracks = async (): Promise<void> => {
  await runTx('readwrite', (store) => store.clear())
}

const pruneOfflineTracks = async () => {
  const list = await listOfflineTracks()
  if (list.length <= MAX_TRACKS) return
  for (const item of list.slice(MAX_TRACKS)) {
    await removeOfflineTrack(item.id)
  }
}

const inflight = new Set<string>()

/** 播放时后台缓存整首音频（仅在线歌曲；跳过超大文件，按数量 LRU 裁剪） */
export const cacheOnlineTrackInBackground = (musicInfo: { id: string; name?: string; singer?: string; isLocal?: boolean }, url: string) => {
  if (!musicInfo?.id || musicInfo.isLocal || !url) return
  const id = musicInfo.id
  if (inflight.has(id)) return
  inflight.add(id)
  void (async () => {
    try {
      if (typeof indexedDB === 'undefined') return
      if (await hasOfflineTrack(id)) return
      const conn = (navigator as unknown as { connection?: { saveData?: boolean; type?: string } }).connection
      if (conn?.saveData || conn?.type === 'cellular') return
      const finalUrl = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 120000)
      try {
        const res = await fetch(finalUrl, { signal: controller.signal })
        if (!res.ok) return
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
        if (contentType.includes('json') || contentType.startsWith('text/')) return
        const length = parseInt(res.headers.get('content-length') ?? '', 10)
        if (!Number.isNaN(length) && length > MAX_FILE_BYTES) {
          void res.body?.cancel?.().catch(() => {})
          return
        }
        const blob = await res.blob()
        if (!blob.size || blob.size > MAX_FILE_BYTES) return
        const record: OfflineTrackRecord = {
          id,
          name: musicInfo.name ?? '',
          singer: musicInfo.singer ?? '',
          size: blob.size,
          at: Date.now(),
          blob,
        }
        await runTx('readwrite', (store) => store.put(record))
        await pruneOfflineTracks()
      } finally {
        clearTimeout(timer)
      }
    } catch {
    } finally {
      inflight.delete(id)
    }
  })()
}
