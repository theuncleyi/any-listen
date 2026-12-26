import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const sanitizeKey = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown'

export const getSyncDir = (): string => {
  const env = process.env.ANY_LISTEN_SYNC_DIR?.trim()
  return env || path.join(os.homedir(), 'any-listen-sync')
}

export const getSyncWriterKey = (): string => sanitizeKey(os.hostname())

export const getOwnSyncFile = (name: string): string =>
  path.join(getSyncDir(), `.any-listen-${name}-sync.${getSyncWriterKey()}.jsonl`)

export const getSyncFileList = (name: string): string[] => {
  const files: string[] = []
  try {
    for (const file of fs.readdirSync(getSyncDir())) {
      if (file.startsWith(`.any-listen-${name}-sync`) && file.endsWith('.jsonl')) {
        files.push(path.join(getSyncDir(), file))
      }
    }
  } catch {}
  // 兼容旧版单文件（home 下）
  const legacy = path.join(os.homedir(), `.any-listen-${name}-sync.jsonl`)
  if (!files.includes(legacy)) {
    try {
      if (fs.statSync(legacy).isFile()) files.push(legacy)
    } catch {}
  }
  // 固定顺序：避免 readdir 顺序变化导致签名抖动/缓存失效
  files.sort()
  return files
}

const getFilesSignature = (files: string[]): string => {
  const parts: string[] = []
  for (const file of files) {
    try {
      const stat = fs.statSync(file)
      parts.push(`${file}:${stat.size}:${stat.mtimeMs}`)
    } catch {
      parts.push(`${file}:missing`)
    }
  }
  return parts.join('|')
}

export const getSyncFilesSignature = (name: string): string => getFilesSignature(getSyncFileList(name))

// 读取结果按文件签名缓存：同步日志没变化时不必每次重新解析上百 KB 的 JSONL
const opsCache = new Map<string, { signature: string; ops: unknown[] }>()

// 单文件增量解析缓存：文件只追加时，仅读取新增字节并解析新行，避免整文件重读重解析
interface ParsedEntry {
  op: unknown
  t: number
  lineIdx: number
}
interface SyncFileCache {
  size: number
  mtimeMs: number
  entries: ParsedEntry[]
  lineIdx: number
  partial: string
}
const fileCacheMap = new Map<string, SyncFileCache>()

const parseSyncChunk = (cache: SyncFileCache, chunk: string) => {
  const lines = (cache.partial + chunk).split('\n')
  cache.partial = lines.pop() ?? ''
  for (const line of lines) {
    const text = line.trim()
    const lineIdx = cache.lineIdx++
    if (!text) continue
    try {
      const op = JSON.parse(text) as unknown
      const t = (op as { t?: unknown } | null)?.t
      cache.entries.push({ op, t: typeof t === 'number' ? t : 0, lineIdx })
    } catch {}
  }
}
const readSyncFileCache = (file: string): SyncFileCache | null => {
  let stat: fs.Stats
  try {
    stat = fs.statSync(file)
  } catch {
    fileCacheMap.delete(file)
    return null
  }
  const cached = fileCacheMap.get(file)
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached
  try {
    if (cached && cached.size < stat.size && cached.mtimeMs <= stat.mtimeMs) {
      // 仅追加：从上次读取末尾继续读
      const fd = fs.openSync(file, 'r')
      try {
        const length = stat.size - cached.size
        const buf = Buffer.alloc(length)
        fs.readSync(fd, buf, 0, length, cached.size)
        cached.size = stat.size
        cached.mtimeMs = stat.mtimeMs
        parseSyncChunk(cached, buf.toString('utf8'))
      } finally {
        fs.closeSync(fd)
      }
      return cached
    }
    // 首次读取 / 文件被重写：整文件解析
    const raw = fs.readFileSync(file, 'utf8')
    const fresh: SyncFileCache = { size: stat.size, mtimeMs: stat.mtimeMs, entries: [], lineIdx: 0, partial: '' }
    parseSyncChunk(fresh, raw)
    // 文件末尾没有换行符的行也尝试解析（旧版文件可能缺少结尾换行）
    if (fresh.partial.trim()) {
      parseSyncChunk(fresh, '\n')
    }
    fileCacheMap.set(file, fresh)
    return fresh
  } catch {
    fileCacheMap.delete(file)
    return null
  }
}

export const readSyncOps = <T extends { t?: number }>(name: string, validate: (op: unknown) => op is T): T[] => {
  const files = getSyncFileList(name)
  const signature = getFilesSignature(files)
  const cached = opsCache.get(name)
  if (cached && cached.signature === signature) return cached.ops.slice() as T[]
  const entries: Array<{ op: T; t: number; fileIdx: number; lineIdx: number }> = []
  for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
    const fileCache = readSyncFileCache(files[fileIdx]!)
    if (!fileCache) continue
    for (const entry of fileCache.entries) {
      if (validate(entry.op)) entries.push({ op: entry.op, t: entry.t, fileIdx, lineIdx: entry.lineIdx })
    }
  }
  entries.sort((a, b) => a.t - b.t || a.fileIdx - b.fileIdx || a.lineIdx - b.lineIdx)
  const ops = entries.map((entry) => entry.op)
  opsCache.set(name, { signature, ops })
  return ops.slice()
}

export const appendSyncOps = (name: string, ops: object[]): void => {
  if (!ops.length) return
  try {
    fs.mkdirSync(getSyncDir(), { recursive: true })
    const file = getOwnSyncFile(name)
    // 逐行追加：单行大小远小于一次 write 的原子上限，降低多进程同时追加时行交错损坏的风险
    for (const op of ops) fs.appendFileSync(file, `${JSON.stringify(op)}\n`)
    opsCache.delete(name)
  } catch (err) {
    console.error(`[syncFiles] write ${name} sync failed:`, err)
  }
}
