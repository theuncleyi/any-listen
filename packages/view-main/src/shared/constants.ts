import { LIST_IDS } from '@any-listen/common/constants'

export const GENERAL_LIST_TYPES: Array<AnyListen.List.MyListInfo['type']> = ['default', 'general']

export const LIST_PIC_ICON = {
  [LIST_IDS.LOVE]: 'music_heart',
  [LIST_IDS.DEFAULT]: 'play',
  [LIST_IDS.LAST_PLAYED]: 'time_machine',
  [LIST_IDS.ARTIST]: 'headphones',
  [LIST_IDS.RATING]: 'star',
} as const

export const MODAL_CLASSNAMES = {
  modal: 'show-modal',
  fullscreenModal: 'show-fullscreen-modal',
} as const
