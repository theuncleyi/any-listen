import { get } from 'svelte/store'

import { getListMusics } from '@/modules/musicLibrary/actions'
import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
import { i18n } from '@/plugins/i18n'

import { ALL_RATING_KEYS, UNRATED_KEY, type RatingKey } from './shared'
import { ratingState } from './state.svelte'

export interface RatingGroup {
  key: RatingKey
  label: string
  songs: AnyListen.Music.MusicInfo[]
}

const getGroupLabel = (key: RatingKey) => {
  if (key === UNRATED_KEY) return i18n.t('rating_unrated')
  return i18n.t('rating_level', { star: key })
}

export const useRatings = () => {
  let allSongs = $state<AnyListen.Music.MusicInfo[]>([])
  let loaded = $state(false)
  let rootListId = $state('')

  const collectSongs = async () => {
    const roots = get(userListsAll).filter((l) => l.type === 'local' && l.meta.folderTreeRoot === true)
    if (!roots.length) {
      allSongs = []
      rootListId = ''
      loaded = true
      return
    }
    rootListId = roots[0].id
    const lists = await Promise.all(roots.map((l) => getListMusics(l.id)))
    const seen = new Set<string>()
    const merged: AnyListen.Music.MusicInfo[] = []
    for (const list of lists) {
      for (const m of list) {
        if (seen.has(m.id)) continue
        seen.add(m.id)
        merged.push(m)
      }
    }
    allSongs = merged
    loaded = true
  }

  const groups = $derived.by(() => {
    const map = new Map<RatingKey, AnyListen.Music.MusicInfo[]>()
    for (const key of ALL_RATING_KEYS) map.set(key, [])
    for (const song of allSongs) {
      const rating = ratingState.ratings[song.id]
      const key = (rating ? String(rating) : UNRATED_KEY) as RatingKey
      map.get(key)?.push(song)
    }
    return ALL_RATING_KEYS.map((key): RatingGroup => {
      return {
        key,
        label: getGroupLabel(key),
        songs: map.get(key)!,
      }
    })
  })

  const selectedSongs = $derived.by(() => {
    const selected = ratingState.selected
    if (!selected.length) return []
    const songs: AnyListen.Music.MusicInfo[] = []
    for (const group of groups) {
      if (selected.includes(group.key)) songs.push(...group.songs)
    }
    return songs
  })

  $effect(() => {
    void collectSongs()
    const unsub = musicLibraryEvent.on('anyListMusicChanged', () => {
      void collectSongs()
    })
    const unsub2 = musicLibraryEvent.on('listSubListChanged', () => {
      void collectSongs()
    })
    return () => {
      unsub()
      unsub2()
    }
  })

  return {
    get groups() {
      return groups
    },
    get selectedSongs() {
      return selectedSongs
    },
    get allSongs() {
      return allSongs
    },
    get loaded() {
      return loaded
    },
    get rootListId() {
      return rootListId
    },
  }
}
