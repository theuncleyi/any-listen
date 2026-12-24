import chokidar, { type FSWatcherEventMap } from 'chokidar'

import { isMusicFile } from './music'

type EventName = FSWatcherEventMap['all']['0']
export type FileAction = Extract<EventName, 'add' | 'change' | 'unlink'>
// export type FileAction = 'add' | 'change' | 'unlink'
export const watchMusicDir = (
  dir: string,
  callback: (action: FileAction, path: string, ctimeMs?: number, mtimeMs?: number, size?: number) => void,
  onReady: () => void,
  onError: (message: string) => void,
  options: {
    recursive?: boolean
    persistent?: boolean
    usePolling?:
      | false
      | {
          interval?: number
          binaryInterval?: number
        }
    ignorePermissionErrors?: boolean
  } = {}
) => {
  // console.log(`Start watching music dir: ${dir}, recursive: ${options.recursive ? 'yes' : 'no'}`)
  // console.log('ignorePermissionErrors', options.ignorePermissionErrors)
  const watcher = chokidar.watch(dir, {
    ignored: (filePath, stats) => {
      if (stats && !stats.isDirectory() && !isMusicFile(filePath, true)) {
        return true
      }
      return false
    },
    persistent: options.persistent ?? true,
    ignoreInitial: false,
    depth: options.recursive ? 5 : 0,
    ...(options.usePolling
      ? {
          usePolling: true,
          interval: options.usePolling.interval ?? 1000,
          binaryInterval: options.usePolling.binaryInterval ?? 2000,
        }
      : { usePolling: false }),
    awaitWriteFinish: {
      stabilityThreshold: 2000,
      pollInterval: 200,
    },
    ignorePermissionErrors: options.ignorePermissionErrors ?? false,
    atomic: 300,
  })

  watcher.on('all', (event, path, stats) => {
    // console.log(path, stats)
    // console.log(`File ${event}: ${path}`)
    callback(event as FileAction, path, stats?.ctimeMs, stats?.mtimeMs, stats?.size)
  })

  watcher.on('ready', () => {
    onReady()
  })

  watcher.on('error', (error) => {
    console.error('Watcher error:', error)
    onError(error instanceof Error ? error.message : String(error))
  })

  return async () => {
    await watcher.close()
  }
}

export type DirAction = 'addDir' | 'unlinkDir'
export const watchSubDirs = (
  dir: string,
  callback: (action: DirAction, path: string) => void,
  onReady: () => void,
  onError: (message: string) => void,
  options: {
    persistent?: boolean
    ignorePermissionErrors?: boolean
  } = {}
) => {
  // depth: 0 只枚举 watched dir 的直接子项（不递归），用于捕获第一层子目录的增删
  const watcher = chokidar.watch(dir, {
    persistent: options.persistent ?? true,
    ignoreInitial: false,
    depth: 0,
    usePolling: false,
    ignorePermissionErrors: options.ignorePermissionErrors ?? false,
  })

  watcher.on('all', (event, path) => {
    if (path === dir) return
    if (event === 'addDir') callback('addDir', path)
    else if (event === 'unlinkDir') callback('unlinkDir', path)
  })

  watcher.on('ready', () => {
    onReady()
  })

  watcher.on('error', (error) => {
    console.error('Watcher error:', error)
    onError(error instanceof Error ? error.message : String(error))
  })

  return async () => {
    await watcher.close()
  }
}
