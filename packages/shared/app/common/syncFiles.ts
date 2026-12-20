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
  return files
}

export const readSyncOps = <T extends { t?: number }>(name: string, validate: (op: unknown) => op is T): T[] => {
  const entries: Array<{ op: T; t: number; fileIdx: number; lineIdx: number }> = []
  const files = getSyncFileList(name)
  for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
    let raw: string
    try {
      raw = fs.readFileSync(files[fileIdx], 'utf8')
    } catch {
      continue
    }
    const lines = raw.split('\n')
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const text = lines[lineIdx].trim()
      if (!text) continue
      try {
        const op = JSON.parse(text) as unknown
        if (validate(op)) {
          const t = (op as { t?: unknown }).t
          entries.push({ op, t: typeof t === 'number' ? t : 0, fileIdx, lineIdx })
        }
      } catch {}
    }
  }
  entries.sort((a, b) => a.t - b.t || a.fileIdx - b.fileIdx || a.lineIdx - b.lineIdx)
  return entries.map((entry) => entry.op)
}

export const appendSyncOps = (name: string, ops: object[]): void => {
  if (!ops.length) return
  try {
    fs.mkdirSync(getSyncDir(), { recursive: true })
    fs.appendFileSync(getOwnSyncFile(name), `${ops.map((op) => JSON.stringify(op)).join('\n')}\n`)
  } catch (err) {
    console.error(`[syncFiles] write ${name} sync failed:`, err)
  }
}
