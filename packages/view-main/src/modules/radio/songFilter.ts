import { isRadioCoverJunk, radioSingerMatchesArtist } from '@any-listen/common/radioQuality'

import { t2s } from './t2s'

export const isCoverJunk = (name?: string | null, singer?: string | null): boolean => isRadioCoverJunk(name, singer)

export const singerMatchesArtist = (singer?: string | null, artist?: string | null): boolean =>
  radioSingerMatchesArtist(t2s(singer ?? ''), t2s(artist ?? ''))
