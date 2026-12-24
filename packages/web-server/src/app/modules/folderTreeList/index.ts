import fs from 'node:fs/promises'
import path from 'node:path'

import { getDeviceId } from '@any-listen/app/common/deviceId'
import { getAllUserLists, sendMusicListAction } from '@any-listen/app/modules/musicList'
import { debounce, generateIdSimple } from '@any-listen/common/utils'
import { watchSubDirs } from '@any-listen/nodejs/watcher'

const isFolderTreeRoot = (list: AnyListen.List.UserListInfo): list is AnyListen.List.LocalListInfo => {
  return list.type === 'local' && list.meta.folderTreeRoot === true
}

const buildBaseMeta = (): AnyListen.List.UserListInfoBaseMeta => ({
  songCount: 0,
  pic: '',
  playCount: 0,
  createTime: Date.now(),
  updateTime: Date.now(),
  posTime: Date.now(),
  desc: '',
})

const buildRootList = (rootPath: string, rootName: string): AnyListen.List.LocalListInfo => ({
  id: generateIdSimple(),
  type: 'local',
  name: rootName,
  parentId: null,
  meta: {
    ...buildBaseMeta(),
    deviceId: getDeviceId(),
    path: rootPath,
    includeSubDir: true,
    syncTime: 0,
    folderTreeRoot: true,
  },
})

const buildChildList = (rootId: string, name: string, dirPath: string): AnyListen.List.LocalListInfo => ({
  id: generateIdSimple(),
  type: 'local',
  name,
  parentId: null,
  meta: {
    ...buildBaseMeta(),
    deviceId: getDeviceId(),
    path: dirPath,
    includeSubDir: true,
    syncTime: 0,
    folderTreeRootId: rootId,
  },
})

const getFirstLevelSubDirs = async (rootPath: string) => {
  const entries = await fs.readdir(rootPath, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, path: path.join(rootPath, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

const getChildLists = (lists: AnyListen.List.UserListInfo[], rootId: string): AnyListen.List.LocalListInfo[] => {
  return lists.filter((l): l is AnyListen.List.LocalListInfo => l.type === 'local' && l.meta.folderTreeRootId === rootId)
}

const syncFolderTreeList = async (rootId: string, rootPath: string) => {
  let diskDirs: { name: string; path: string }[]
  try {
    diskDirs = await getFirstLevelSubDirs(rootPath)
  } catch (err) {
    console.error(`[folderTreeList] read dir failed (${rootPath}):`, err)
    return
  }
  const lists = (await getAllUserLists()).userList
  const existing = getChildLists(lists, rootId)

  const existingByPath = new Map(existing.map((l) => [l.meta.path, l]))
  const diskPaths = new Set(diskDirs.map((d) => d.path))

  const toCreate = diskDirs.filter((d) => !existingByPath.has(d.path)).map((d) => buildChildList(rootId, d.name, d.path))
  const toRemove = existing.filter((l) => !diskPaths.has(l.meta.path)).map((l) => l.id)

  if (toCreate.length) {
    await sendMusicListAction({
      action: 'list_create',
      data: { position: lists.length, listInfos: toCreate },
    })
  }
  if (toRemove.length) {
    await sendMusicListAction({ action: 'list_remove', data: toRemove })
  }
}

const watchers = new Map<string, () => Promise<void>>() // rootId => unwatch

const watchFolderTreeList = (rootId: string, rootPath: string) => {
  if (watchers.has(rootId)) return

  const sync = debounce(() => {
    void syncFolderTreeList(rootId, rootPath)
  }, 1000)

  const unwatch = watchSubDirs(
    rootPath,
    () => sync(),
    () => {
      // ready 后全量对比一次，兜底初始状态与可能遗漏的事件
      void syncFolderTreeList(rootId, rootPath)
    },
    (message) => {
      console.error(`[folderTreeList] watcher error (${rootPath}):`, message)
    }
  )

  watchers.set(rootId, unwatch)
}

export const createFolderTreeList = async (rootPath: string, rootName: string): Promise<string> => {
  const stat = await fs.stat(rootPath)
  if (!stat.isDirectory()) throw new Error('not a directory')

  const lists = (await getAllUserLists()).userList
  const existing = lists.filter(isFolderTreeRoot).find((l) => l.meta.path === rootPath)
  if (existing) {
    watchFolderTreeList(existing.id, existing.meta.path)
    return existing.id
  }

  const rootList = buildRootList(rootPath, rootName)
  await sendMusicListAction({
    action: 'list_create',
    data: { position: lists.length, listInfos: [rootList] },
  })

  await syncFolderTreeList(rootList.id, rootPath)
  watchFolderTreeList(rootList.id, rootPath)

  return rootList.id
}

export const initFolderTreeList = async () => {
  const lists = (await getAllUserLists()).userList
  for (const list of lists) {
    if (!isFolderTreeRoot(list)) continue
    await syncFolderTreeList(list.id, list.meta.path)
    watchFolderTreeList(list.id, list.meta.path)
  }
}
