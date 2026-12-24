import { SPLIT_CHAR } from '@any-listen/common/constants'
import { toMD5 } from '@any-listen/nodejs'

import { inertDislikeList, overwirteDislikeList, queryDislikeList } from './dbHelper'
import type { DislikeInfo } from './statements'
import { appendDislikeSyncOp, mergeDislikeRules } from './sync'

// let dislikeInfo: AnyListen.Dislike.DislikeInfo

const toDBDislikeInfo = (musicInfos: string[]): DislikeInfo[] => {
  const list: DislikeInfo[] = []
  for (const item of musicInfos) {
    if (!item.trim()) continue
    list.push({
      content: item,
    })
  }
  return list
}

const parseRules = (rawRules: string): AnyListen.Dislike.DislikeInfo => {
  const names = new Set<string>()
  const singerNames = new Set<string>()
  const musicNames = new Set<string>()
  const list: string[] = []
  for (const item of rawRules.split('\n')) {
    const rule = item.trim()
    if (!rule) continue
    let [name, singer] = rule.split(SPLIT_CHAR.DISLIKE_NAME)
    if (name) {
      name = name.toLowerCase().trim()
      if (singer) {
        singer = singer.toLowerCase().trim()
        const fullRule = `${name}${SPLIT_CHAR.DISLIKE_NAME}${singer}`
        names.add(fullRule)
        list.push(fullRule)
      } else {
        musicNames.add(name)
        list.push(name)
      }
    } else if (singer) {
      singer = singer.toLowerCase().trim()
      singerNames.add(singer)
      list.push(`${SPLIT_CHAR.DISLIKE_NAME}${singer}`)
    }
  }
  return {
    names: Array.from(names),
    singerNames: Array.from(singerNames),
    musicNames: Array.from(musicNames),
    rules: Array.from(new Set(list)).join('\n'),
  }
}

const initDislikeList = (): AnyListen.Dislike.DislikeInfo => {
  const localRules = queryDislikeList()
    .map((item) => item?.content?.trim() ?? '')
    .filter(Boolean)
    .join('\n')
  return parseRules(mergeDislikeRules(localRules))
}

/**
 * 获取不喜欢列表信息
 * @returns 不喜欢列表信息
 */
export const getDislikeListInfo = (): AnyListen.Dislike.DislikeInfo => {
  // if (!dislikeInfo) initDislikeList()
  return initDislikeList()
}

/**
 * 获取不喜欢列表规则
 * @returns 不喜欢列表规则
 */
export const getDislikeRules = () => {
  return getDislikeListInfo().rules
}

/**
 * 获取不喜欢列表规则的MD5值
 * @returns 不喜欢列表规则的MD5值
 */
export const getDislikeRulesMD5 = () => {
  return toMD5(getDislikeListInfo().rules)
}

/**
 * 添加信息
 * @param lists 列表信息
 */
export const dislikeInfoAdd = async (lists: AnyListen.Dislike.DislikeMusicInfo[]) => {
  const contents = lists.map((info) => `${info.name}${SPLIT_CHAR.DISLIKE_NAME}${info.singer}`)
  await inertDislikeList(contents.map((content) => ({ content })))
  appendDislikeSyncOp({ op: 'add', items: contents })
}

/**
 * 覆盖列表信息
 * @param rules 规则信息
 */
export const dislikeInfoOverwrite = async (rules: string) => {
  await overwirteDislikeList(toDBDislikeInfo(rules.split('\n')))
  appendDislikeSyncOp({ op: 'overwrite', rules })
}
