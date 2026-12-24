import fs from 'node:fs/promises'
import path from 'node:path'

import { request } from '@any-listen/nodejs/request'
import { writeMusicCover, writeMusicTag } from '@any-listen/nodejs/write-music-tag'
import { searchMusicImages } from '@any-listen/nodejs/image-search'

import { getSettings } from '../../common'

const SKIP_EXT = new Set(['.tmp', '.part', '.crdownload'])
const SKIP_NAMES = new Set(['.DS_Store', 'Thumbs.db'])
const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.ape', '.wav', '.ogg', '.aac', '.wma', '.opus'])

const getBaseDir = (): string => {
  const savePath = getSettings()['download.savePath']
  if (!savePath) throw new Error('未设置下载目录')
  return path.resolve(savePath)
}

const resolveInside = (base: string, filePath: string): string => {
  const target = path.resolve(filePath)
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('invalid path outside library')
  return target
}

const sniffImageMime = (data: Uint8Array, fallback: string) => {
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif'
  if (
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46 &&
    data[8] === 0x57 &&
    data[9] === 0x45 &&
    data[10] === 0x42 &&
    data[11] === 0x50
  )
    return 'image/webp'
  return fallback
}

const downloadImageBytes = async (url: string): Promise<{ data: Uint8Array; mime: string } | null> => {
  try {
    const resp = await request(url, { needRaw: true, timeout: 20000, retryNum: 1 })
    if (!resp.raw?.length) return null
    const headerMime = resp.headers['content-type']?.split(';')[0]?.trim() || 'image/jpeg'
    return { data: resp.raw, mime: sniffImageMime(resp.raw, headerMime) }
  } catch {
    return null
  }
}

const findDuplicateFiles = async (): Promise<
  Array<{ base: string; files: Array<{ path: string; rel: string; size: number }> }>
> => {
  const base = getBaseDir()
  const groups = new Map<string, Array<{ path: string; rel: string; size: number }>>()
  const walk = async (dir: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const fp = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fp)
        continue
      }
      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (SKIP_NAMES.has(entry.name) || SKIP_EXT.has(ext) || !AUDIO_EXT.has(ext)) continue
      const key = entry.name.slice(0, -ext.length).toLowerCase().trim()
      if (!key) continue
      const stat = await fs.stat(fp).catch(() => null)
      if (!stat) continue
      const rel = path.relative(base, fp).replace(/\\/g, '/')
      const list = groups.get(key)
      const item = { path: fp, rel, size: stat.size }
      if (list) list.push(item)
      else groups.set(key, [item])
    }
  }
  await walk(base)
  const result: Array<{ base: string; files: Array<{ path: string; rel: string; size: number }> }> = []
  for (const [key, files] of groups) {
    if (files.length > 1) result.push({ base: key, files: files.sort((a, b) => a.rel.localeCompare(b.rel)) })
  }
  result.sort((a, b) => a.base.localeCompare(b.base))
  return result
}

export const localLibraryAction = async (
  action: AnyListen.IPCList.LocalLibraryAction
): Promise<AnyListen.IPCList.LocalLibraryResult> => {
  const base = getBaseDir()
  switch (action.action) {
    case 'find_duplicates':
      return { ok: true, duplicates: await findDuplicateFiles() }
    case 'delete_files': {
      let deleted = 0
      const failed: string[] = []
      for (const file of action.paths) {
        try {
          const fp = resolveInside(base, file)
          await fs.unlink(fp)
          deleted++
        } catch (err) {
          failed.push(`${file}: ${(err as Error).message}`)
        }
      }
      return { ok: failed.length === 0, deleted, failed }
    }
    case 'move_files': {
      const folder = action.targetFolder?.trim() ?? ''
      if (folder && (/[/\\]/.test(folder) || folder === '.' || folder === '..')) throw new Error('invalid folder name')
      const targetDir = folder ? path.join(base, folder) : base
      await fs.mkdir(targetDir, { recursive: true })
      let moved = 0
      const failed: string[] = []
      const newPaths: string[] = []
      for (const file of action.paths) {
        try {
          const fp = resolveInside(base, file)
          const dest = path.join(targetDir, path.basename(fp))
          if (dest === fp) {
            newPaths.push(dest)
            continue
          }
          await fs.access(dest).then(
            () => {
              throw new Error('目标文件夹已存在同名文件')
            },
            () => {}
          )
          await fs.rename(fp, dest)
          moved++
          newPaths.push(dest)
        } catch (err) {
          failed.push(`${path.basename(file)}: ${(err as Error).message}`)
        }
      }
      return { ok: failed.length === 0, moved, failed, paths: newPaths }
    }
    case 'batch_rename': {
      let updated = 0
      const failed: string[] = []
      for (const item of action.items) {
        try {
          const fp = resolveInside(base, item.path)
          const ok = await writeMusicTag(fp, item.name, item.singer)
          if (ok) updated++
          else failed.push(`${path.basename(fp)}: 写入标签失败`)
        } catch (err) {
          failed.push(`${path.basename(item.path)}: ${(err as Error).message}`)
        }
      }
      return { ok: failed.length === 0, updated, failed }
    }
    case 'auto_covers': {
      let updated = 0
      const failed: string[] = []
      for (const item of action.items.slice(0, 60)) {
        try {
          const fp = resolveInside(base, item.path)
          const query = `${item.name} ${item.singer}`.trim()
          if (!query) {
            failed.push(`${path.basename(fp)}: 缺少歌名/歌手`)
            continue
          }
          const images = await searchMusicImages(query, 'song')
          const url = images[0]?.url
          if (!url) {
            failed.push(`${path.basename(fp)}: 未找到封面`)
            continue
          }
          const img = await downloadImageBytes(url)
          if (!img) {
            failed.push(`${path.basename(fp)}: 封面下载失败`)
            continue
          }
          const ok = await writeMusicCover(fp, img.data, img.mime)
          if (ok) updated++
          else failed.push(`${path.basename(fp)}: 写入封面失败`)
        } catch (err) {
          failed.push(`${path.basename(item.path)}: ${(err as Error).message}`)
        }
      }
      return { ok: failed.length === 0, updated, failed }
    }
    case 'rename_files': {
      let renamed = 0
      const failed: string[] = []
      const paths: string[] = []
      for (const item of action.items) {
        try {
          const fp = resolveInside(base, item.path)
          const ext = path.extname(fp)
          let fileName = item.fileName.replace(/[\\/:*?"<>|]/g, '_').trim()
          if (!fileName) throw new Error('文件名为空')
          if (!path.extname(fileName)) fileName += ext
          const dest = path.join(path.dirname(fp), fileName)
          if (dest !== fp) {
            await fs.access(dest).then(
              () => {
                throw new Error('同目录已存在同名文件')
              },
              () => {}
            )
            await fs.rename(fp, dest)
            renamed++
          }
          paths.push(dest)
        } catch (err) {
          failed.push(`${path.basename(item.path)}: ${(err as Error).message}`)
        }
      }
      return { ok: failed.length === 0, renamed, failed, paths }
    }
    default:
      throw new Error('unknown action')
  }
}
