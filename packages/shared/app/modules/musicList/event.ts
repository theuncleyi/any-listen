import { LIST_IDS } from '@any-listen/common/constants'
import _Event, { type EventType } from '@any-listen/nodejs/Event'

import { getDeviceId } from '../../common/deviceId'
import { getSyncFilesSignature } from '../../common/syncFiles'
import { verifyListCreate, verifyListDelete, verifyListUpdate, verifyMusicRemove } from '../extension/remoteListProvider'
import type { DBSeriveTypes } from '../worker/utils'
import {
  verifyLocalListCreate,
  verifyLocalListDelete,
  verifyLocalListMusicRemove,
  verifyLocalListUpdate,
} from './localListProvider'
import { appendLoveSyncAdd, appendLoveSyncRemove, readLoveSyncOps } from './loveSync'

let dbService: DBSeriveTypes
let lastLoveMergeSignature = ''

// import {
//   // getAllUserList as getAllUserListByDB,
//   createUserLists,
//   removeUserLists,
//   updateUserLists,
//   updateUserListsPosition,
//   musicsAdd,
//   musicsMove,
//   musicsRemove,
//   musicsUpdate,
//   musicsClear,
//   musicsPositionUpdate,
//   musicOverwrite,
// } from '@/workers/dbService/modules/list'

export class Event extends _Event {
  emitEvent<K extends keyof EventMethods>(eventName: K, ...args: unknown[]) {
    this.emit(eventName, ...args)
  }

  list_changed() {
    this.emitEvent('list_changed')
  }

  list_music_changed(ids: string[]) {
    this.emitEvent('list_music_changed', ids)
  }

  /**
   * 覆盖整个列表数据
   * @param listData 列表数据
   * @param isRemote 是否属于远程操作
   */
  async list_data_overwrite(listData: AnyListen.List.ListDataFull, isRemote = false) {
    await dbService.breakChangeBackup()
    await dbService.listDataOverwrite(listData)
    this.emitEvent('list_data_overwrite', listData, isRemote)
    this.list_changed()
    // TODO: verifyListDataOverwrite local and remote
  }

  /**
   * 批量创建列表
   * @param position 列表位置
   * @param lists 列表信息
   * @param isRemote 是否属于远程操作
   */
  async list_create(position: number, lists: AnyListen.List.UserListInfo[], isRemote = false) {
    for (const list of lists) {
      switch (list.type) {
        case 'local':
          await verifyLocalListCreate(list)
          break
        case 'remote':
          await verifyListCreate(list)
          break
        default:
          break
      }
    }
    await dbService.createUserLists(position, lists)
    this.emitEvent('list_create', position, lists, isRemote)
    this.list_changed()
  }

  /**
   * 批量删除列表及列表内歌曲
   * @param ids 列表ids
   * @param isRemote 是否属于远程操作
   */
  async list_remove(ids: string[], isRemote = false) {
    const userList = (await dbService.getAllUserLists()).userList
    for (const id of ids) {
      const targetList = userList.find((l) => l.id === id)
      if (targetList) {
        switch (targetList.type) {
          case 'local':
            await verifyLocalListDelete(targetList)
            break
          case 'remote':
            await verifyListDelete(targetList)
            break
          default:
            break
        }
      }
    }
    await dbService.removeUserLists(ids)
    this.emitEvent('list_remove', ids, isRemote)
    this.list_changed()
  }

  /**
   * 批量更新列表信息
   * @param lists 列表信息
   * @param isSync 是否为同步操作
   * @param isRemote 是否属于远程操作
   */
  async list_update(lists: AnyListen.List.MyListInfo[], isSync = false, isRemote = false) {
    if (!isSync && !isRemote) {
      for (const list of lists) {
        switch (list.type) {
          case 'local':
            await verifyLocalListUpdate(list)
            break
          case 'remote':
            await verifyListUpdate(list)
            break
          default:
            break
        }
      }
      await dbService.updateUserLists(lists)
    }
    this.emitEvent('list_update', lists, isSync, isRemote)
    this.list_changed()
  }

  /**
   * 批量移动列表
   * @param id 目标列表id
   * @param position 列表位置
   * @param lists 列表信息
   * @param isRemote 是否属于远程操作
   */
  async list_move(id: string | null, position: number, ids: string[], isRemote = false) {
    await dbService.moveUserList(id, position, ids)
    this.emitEvent('list_update', id, position, ids, isRemote)
    this.list_changed()
  }

  /**
   * 批量更新列表位置
   * @param position 列表位置
   * @param ids 列表ids
   * @param isRemote 是否属于远程操作
   */
  async list_update_position(position: number, ids: string[], isRemote = false) {
    await dbService.updateUserListsPosition(position, ids)
    this.emitEvent('list_update_position', position, ids, isRemote)
    this.list_changed()
  }

  // /**
  //  * 更新播次数
  //  * @param position 列表位置
  //  * @param id 列表id
  //  * @param name 歌曲name
  //  * @param singer 歌曲singer
  //  * @param count 播放次数
  //  * @param isRemote 是否属于远程操作
  //  */
  // async list_update_play_count(id: string, name: string, singer: string, count?: number, isRemote = false) {
  //   await Promise.all([dbService.updateMetadataPlayCount(count),
  //     count == null ? dbService.playCountAdd({ name, singer })
  //       : dbService.playCountOverwrite({ name, singer, count })])
  //   this.emitEvent('list_update_play_count', id, name, singer, isRemote)
  //   this.list_changed()
  // }

  // /**
  //  * 批量更新播放时长
  //  * @param position 播放时长
  //  * @param id 列表id
  //  * @param name 歌曲name
  //  * @param singer 歌曲singer
  //  * @param time 歌曲time
  //  * @param isRemote 是否属于远程操作
  //  */
  // async list_update_play_time(id: string, name: string, singer: string, time: number, isAdd: boolean, isRemote = false) {
  //   await Promise.all([dbService.updateMetadataPlayTime(time, isAdd),
  //     isAdd ? dbService.playTimeAdd({ name, singer, time })
  //       : dbService.playTimeOverwrite({ name, singer, time })])
  //   this.emitEvent('list_update_play_time', id, name, singer, time, isAdd, isRemote)
  //   this.list_changed()
  // }

  /**
   * 覆盖列表内歌曲
   * @param listId 列表id
   * @param musicInfos 音乐信息
   * @param isRemote 是否属于远程操作
   */
  async list_music_overwrite(listId: string, musicInfos: AnyListen.Music.MusicInfo[], isRemote = false) {
    if (listId === LIST_IDS.LOVE && !isRemote) {
      const oldList = await dbService.getListMusics(LIST_IDS.LOVE)
      if (oldList.length) appendLoveSyncRemove(oldList.map((m) => m.id))
      if (musicInfos.length) appendLoveSyncAdd(musicInfos)
    }
    await dbService.musicOverwrite(listId, musicInfos)
    this.emitEvent('list_music_overwrite', listId, musicInfos, isRemote)
    this.list_music_changed([listId])
    this.list_changed()
  }

  /**
   * 批量添加歌曲到列表
   * @param listId 列表id
   * @param musicInfos 添加的歌曲信息
   * @param addMusicLocationType 添加在到列表的位置
   * @param isRemote 是否属于远程操作
   */
  async list_music_add(
    listId: string,
    musicInfos: AnyListen.Music.MusicInfo[],
    addMusicLocationType: AnyListen.AddMusicLocationType,
    isRemote = false
  ) {
    await dbService.musicsAdd(listId, musicInfos, addMusicLocationType)
    if (listId === LIST_IDS.LOVE && !isRemote) appendLoveSyncAdd(musicInfos)
    this.emitEvent('list_music_add', listId, musicInfos, addMusicLocationType, isRemote)
    this.list_music_changed([listId])
    this.list_changed()
  }

  /**
   * 批量移动歌曲
   * @param fromId 源列表id
   * @param toId 目标列表id
   * @param musicInfos 移动的歌曲信息
   * @param addMusicLocationType 添加在到列表的位置
   * @param isRemote 是否属于远程操作
   */
  async list_music_move(
    fromId: string,
    toId: string,
    musicInfos: AnyListen.Music.MusicInfo[],
    addMusicLocationType: AnyListen.AddMusicLocationType,
    isRemote = false
  ) {
    await dbService.musicsMove(fromId, toId, musicInfos, addMusicLocationType)
    if (!isRemote) {
      if (fromId === LIST_IDS.LOVE) appendLoveSyncRemove(musicInfos.map((m) => m.id))
      if (toId === LIST_IDS.LOVE) appendLoveSyncAdd(musicInfos)
    }
    this.emitEvent('list_music_move', fromId, toId, musicInfos, addMusicLocationType, isRemote)
    this.list_music_changed([fromId, toId])
    this.list_changed()
  }

  /**
   * 批量移除歌曲
   * @param listId
   * @param listId 列表Id
   * @param ids 要删除歌曲的id
   * @param isSync 是否为同步操作
   * @param isRemote 是否属于远程操作
   */
  async list_music_remove(listId: string, ids: string[], isSync = false, isRemote = false) {
    if (!isSync && !isRemote) {
      switch (listId) {
        case LIST_IDS.DEFAULT:
        case LIST_IDS.LOVE:
        case LIST_IDS.LAST_PLAYED:
          break
        default: {
          const listInfo = await dbService.getUserListById(listId)
          if (!listInfo) throw new Error('list not found')
          switch (listInfo.type) {
            case 'local':
              await verifyLocalListMusicRemove(
                listInfo,
                (await dbService.getListMusicsByIds(listId, ids)) as AnyListen.Music.MusicInfoLocal[]
              )
              break
            case 'remote':
              await verifyMusicRemove(
                listInfo,
                (await dbService.getListMusicsByIds(listId, ids)) as AnyListen.Music.MusicInfoOnline[]
              )
              break
            default:
              break
          }
        }
      }
    }
    await dbService.musicsRemove(listId, ids)
    if (listId === LIST_IDS.LOVE && !isRemote) appendLoveSyncRemove(ids)
    this.emitEvent('list_music_remove', listId, ids, isSync, isRemote)
    this.list_music_changed([listId])
    this.list_changed()
  }

  /**
   * 批量更新歌曲信息
   * @param musicInfos 歌曲&列表信息
   * @param isRemote 是否属于远程操作
   */
  async list_music_update(musicInfos: AnyListen.IPCList.ListActionMusicUpdate, isRemote = false) {
    await dbService.musicsUpdate(musicInfos)
    this.emitEvent('list_music_update', musicInfos, isRemote)
    this.list_changed()
  }

  /**
   * 本地更新歌曲图片
   * @param listId
   * @param musicId
   * @param pic
   */
  async list_music_update_pic(listId: string, musicInfo: AnyListen.Music.MusicInfo) {
    const newInfo = await dbService.musicPicUpdate(listId, musicInfo.id, musicInfo.meta.picUrl || '')
    const info: AnyListen.IPCList.ListActionMusicUpdate = [{ id: listId, musicInfo: newInfo || musicInfo }]
    this.emitEvent('list_music_update_pic', info, false)
    this.list_changed()
    this.emitEvent('listAction', { action: 'list_music_update', data: info })
  }

  /**
   * 本地更新歌曲基础信息
   * @param listId
   * @param musicInfo
   */
  async list_music_base_info_update(listId: string, musicInfos: AnyListen.Music.MusicInfo[]) {
    const newInfos = await dbService.musicBaseInfosUpdate(listId, musicInfos)
    const info: AnyListen.IPCList.ListActionMusicUpdate = newInfos.map((musicInfo) => ({ id: listId, musicInfo }))
    this.emitEvent('list_music_update', info, false)
    this.list_changed()
    this.emitEvent('listAction', { action: 'list_music_update', data: info })
  }

  /**
   * 清空列表内的歌曲
   * @param ids 列表Id
   * @param isRemote 是否属于远程操作
   */
  async list_music_clear(ids: string[], isRemote = false) {
    if (ids.includes(LIST_IDS.LOVE) && !isRemote) {
      const oldList = await dbService.getListMusics(LIST_IDS.LOVE)
      if (oldList.length) appendLoveSyncRemove(oldList.map((m) => m.id))
    }
    await dbService.musicsClear(ids)
    this.emitEvent('list_music_clear', ids, isRemote)
    this.list_music_changed(ids)
    this.list_changed()
  }

  /**
   * 合并同机另一实例写入的收藏（love）列表变更
   */
  async loveSyncMerge() {
    // 同步日志没变化（文件签名一致）说明本端已收敛，直接跳过；避免每次读收藏都重跑整轮合并
    const signature = getSyncFilesSignature('love')
    if (signature === lastLoveMergeSignature) return
    const local = await dbService.getListMusics(LIST_IDS.LOVE)
    const ops = readLoveSyncOps()
    const localMap = new Map<string, AnyListen.Music.MusicInfo>(local.map((m) => [m.id, m]))
    const workMap = new Map(localMap)
    const seen = new Set<string>()
    let myLocalMap: Map<string, AnyListen.Music.MusicInfo> | null = null
    // 其他设备的本地歌：按同 id 找到本机的同一份文件，换成自己的 MusicInfo（本机路径/deviceId）
    const resolveMusic = async (music: AnyListen.Music.MusicInfo) => {
      if (!music.isLocal || music.meta.deviceId === getDeviceId()) return music
      if (!myLocalMap) {
        myLocalMap = new Map()
        const deviceId = getDeviceId()
        const lists = await dbService.getAllUserLists()
        for (const list of lists.userList) {
          if (list.type !== 'local' || list.meta.deviceId !== deviceId) continue
          for (const m of await dbService.getListMusics(list.id)) myLocalMap.set(m.id, m)
        }
      }
      return myLocalMap.get(music.id) ?? music
    }
    for (const op of ops) {
      if (op.op === 'add' && op.music) {
        seen.add(op.id)
        if (!workMap.has(op.id)) workMap.set(op.id, await resolveMusic(op.music))
      } else if (op.op === 'remove') {
        seen.add(op.id)
        workMap.delete(op.id)
      }
    }
    // 只有本端才有的收藏（开启同步前就有的）补写进共享日志，让另一端也能拿到
    const toPublish = local.filter((m) => !seen.has(m.id) && workMap.has(m.id))
    if (toPublish.length) appendLoveSyncAdd(toPublish)
    const toRemove: string[] = []
    for (const id of localMap.keys()) {
      if (!workMap.has(id)) toRemove.push(id)
    }
    const toAdd: AnyListen.Music.MusicInfo[] = []
    for (const [id, music] of workMap) {
      if (!localMap.has(id)) toAdd.push(music)
    }
    if (!toRemove.length && !toAdd.length) {
      lastLoveMergeSignature = getSyncFilesSignature('love')
      return
    }
    if (toRemove.length) {
      await dbService.musicsRemove(LIST_IDS.LOVE, toRemove)
      this.emitEvent('listAction', {
        action: 'list_music_remove',
        data: { listId: LIST_IDS.LOVE, ids: toRemove },
      })
    }
    if (toAdd.length) {
      await dbService.musicsAdd(LIST_IDS.LOVE, toAdd, 'bottom')
      this.emitEvent('listAction', {
        action: 'list_music_add',
        data: { id: LIST_IDS.LOVE, musicInfos: toAdd, addMusicLocationType: 'bottom' },
      })
    }
    this.list_music_changed([LIST_IDS.LOVE])
    this.list_changed()
    lastLoveMergeSignature = getSyncFilesSignature('love')
  }

  /**
   * 批量更新歌曲位置
   * @param listId 列表ID
   * @param position 新位置
   * @param ids 歌曲id
   * @param isRemote 是否属于远程操作
   */
  async list_music_update_position(listId: string, position: number, ids: string[], isRemote = false) {
    await dbService.musicsPositionUpdate(listId, position, ids)
    this.emitEvent('list_music_update_position', listId, position, ids, isRemote)
    this.list_changed()
  }

  /**
   * 列表操作
   * @param action
   */
  async listAction(action: AnyListen.IPCList.ActionList) {
    switch (action.action) {
      case 'list_data_overwrite':
        await this.list_data_overwrite(action.data)
        break
      case 'list_create':
        await this.list_create(action.data.position, action.data.listInfos)
        break
      case 'list_remove':
        await this.list_remove(action.data)
        break
      case 'list_move':
        await this.list_move(action.data.id, action.data.position, action.data.ids)
        break
      case 'list_update':
        await this.list_update(action.data.lists, action.data.sync)
        break
      case 'list_update_position':
        await this.list_update_position(action.data.position, action.data.ids)
        break
      // case 'list_update_play_count':
      //   await this.list_update_play_count(action.data.id, action.data.count)
      //   break
      // case 'list_update_play_time':
      //   await this.list_update_play_time(action.data)
      //   break
      case 'list_music_add':
        await this.list_music_add(action.data.id, action.data.musicInfos, action.data.addMusicLocationType)
        break
      case 'list_music_move':
        await this.list_music_move(action.data.fromId, action.data.toId, action.data.musicInfos, action.data.addMusicLocationType)
        break
      case 'list_music_remove':
        await this.list_music_remove(action.data.listId, action.data.ids, action.data.sync)
        break
      case 'list_music_update':
        await this.list_music_update(action.data)
        break
      case 'list_music_update_position':
        await this.list_music_update_position(action.data.listId, action.data.position, action.data.ids)
        break
      case 'list_music_overwrite':
        await this.list_music_overwrite(action.data.listId, action.data.musicInfos)
        break
      case 'list_music_clear':
        await this.list_music_clear(action.data)
        break
    }
    this.emitEvent('listAction', action)
  }
}

type EventMethods = Omit<Event, keyof _Event | 'emitEvent'>

export const musicListEvent = new Event() as EventType<Event>

export const initMusicListEvent = (_dbService: DBSeriveTypes) => {
  dbService = _dbService
}
