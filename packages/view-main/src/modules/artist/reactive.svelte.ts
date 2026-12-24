import { get } from 'svelte/store'
import { SINGERS_RXP } from '@any-listen/common/constants'
import { getListMusics } from '@/modules/musicLibrary/actions'
import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
import { i18n } from '@/plugins/i18n'

export interface SingerGroup {
  name: string
  songs: AnyListen.Music.MusicInfo[]
}

export const useArtists = () => {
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

  const singerList = $derived.by(() => {
    const map = new Map<string, AnyListen.Music.MusicInfo[]>()
    const unknownSongs: AnyListen.Music.MusicInfo[] = []
    for (const song of allSongs) {
      const names = song.singer ? song.singer.split(SINGERS_RXP) : []
      let hasName = false
      for (const raw of names) {
        const n = raw.trim()
        if (!n) continue
        hasName = true
        const arr = map.get(n) ?? []
        arr.push(song)
        map.set(n, arr)
      }
      if (!hasName) unknownSongs.push(song)
    }
    const result: SingerGroup[] = []
    for (const [name, songs] of map) {
      if (songs.length >= 3) result.push({ name, songs })
    }
    result.sort((a, b) => b.songs.length - a.songs.length || a.name.localeCompare(b.name))
    if (unknownSongs.length) {
      result.unshift({ name: i18n.t('artist_unknown_name'), songs: unknownSongs })
    }
    return result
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
    get singers() {
      return singerList
    },
    get loaded() {
      return loaded
    },
    get rootListId() {
      return rootListId
    },
  }
}
