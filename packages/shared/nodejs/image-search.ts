import { request } from './request'

const ITUNES_UPSCALE_RXP = /\/\d+x\d+bb\.(jpg|png)$/

const upscaleItunes = (url: string) => url.replace(ITUNES_UPSCALE_RXP, '/600x600bb.$1')

interface ItunesResult {
  results?: Array<{
    collectionName?: string
    trackName?: string
    artistName?: string
    artworkUrl100?: string
  }>
}

const searchItunes = async (query: string, entity: 'album' | 'song'): Promise<AnyListen.IPCList.MusicSearchImage[]> => {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=${entity}&limit=24`
  try {
    const resp = await request<ItunesResult>(url, { timeout: 10000, retryNum: 0 })
    return (resp.body?.results ?? [])
      .filter((r) => r.artworkUrl100)
      .map((r) => {
        const thumbUrl = r.artworkUrl100!
        const title = [r.collectionName ?? r.trackName, r.artistName].filter(Boolean).join(' - ')
        return {
          url: upscaleItunes(thumbUrl),
          thumbUrl,
          width: 600,
          height: 600,
          source: 'itunes' as const,
          title,
        }
      })
  } catch (err) {
    console.error('[searchItunes] failed:', err)
    return []
  }
}

interface DeezerItem {
  name?: string
  title?: string
  picture?: string
  picture_medium?: string
  picture_big?: string
  cover?: string
  cover_medium?: string
  cover_big?: string
  album?: {
    cover?: string
    cover_medium?: string
    cover_big?: string
  }
}

const searchDeezer = async (query: string, kind: 'artist' | 'album' | 'track'): Promise<AnyListen.IPCList.MusicSearchImage[]> => {
  const url = `https://api.deezer.com/search/${kind}?q=${encodeURIComponent(query)}&limit=24`
  try {
    const resp = await request<{ data?: DeezerItem[] }>(url, { timeout: 10000, retryNum: 0 })
    return (resp.body?.data ?? []).flatMap((item): AnyListen.IPCList.MusicSearchImage[] => {
      if (kind === 'artist') {
        const big = item.picture_big || item.picture_medium || item.picture
        if (!big) return []
        return [
          {
            url: big,
            thumbUrl: item.picture_medium || item.picture || big,
            width: 500,
            height: 500,
            source: 'deezer',
            title: item.name ?? query,
          },
        ]
      }
      if (kind === 'album') {
        const big = item.cover_big || item.cover_medium || item.cover
        if (!big) return []
        return [
          {
            url: big,
            thumbUrl: item.cover_medium || item.cover || big,
            width: 500,
            height: 500,
            source: 'deezer',
            title: item.title ?? query,
          },
        ]
      }
      // track
      const big = item.album?.cover_big || item.album?.cover_medium || item.album?.cover
      if (!big) return []
      return [
        {
          url: big,
          thumbUrl: item.album?.cover_medium || item.album?.cover || big,
          width: 500,
          height: 500,
          source: 'deezer',
          title: item.title ?? query,
        },
      ]
    })
  } catch (err) {
    console.error('[searchDeezer] failed:', err)
    return []
  }
}

const dedupeImages = (list: AnyListen.IPCList.MusicSearchImage[]): AnyListen.IPCList.MusicSearchImage[] => {
  const seen = new Set<string>()
  return list.filter((img) => {
    if (seen.has(img.url)) return false
    seen.add(img.url)
    return true
  })
}

interface NeteaseSearchResponse {
  result?: {
    artists?: Array<{
      name?: string
      picUrl?: string
    }>
  }
}

const decodeHtmlEntities = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

// 必应图片搜索：谷歌在国内被墙、百度图片有反爬，必应 cn.bing.com 是国内可用的通用图片搜索替代
const searchBingImages = async (query: string): Promise<AnyListen.IPCList.MusicSearchImage[]> => {
  const url = `https://cn.bing.com/images/async?q=${encodeURIComponent(query)}&first=0&count=35&mmasync=1`
  try {
    const resp = await request<string>(url, {
      timeout: 10000,
      retryNum: 0,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
    const html = typeof resp.body === 'string' ? resp.body : ''
    if (!html) return []
    const murls: string[] = []
    const turls: string[] = []
    const mrxp = /murl&quot;:&quot;(.*?)&quot;/g
    const trxp = /turl&quot;:&quot;(.*?)&quot;/g
    let m: RegExpExecArray | null
    while ((m = mrxp.exec(html))) murls.push(decodeHtmlEntities(m[1]))
    while ((m = trxp.exec(html))) turls.push(decodeHtmlEntities(m[1]))
    return murls
      .filter((u) => u.startsWith('http'))
      .map((u, i) => ({
        url: u,
        thumbUrl: turls[i]?.startsWith('http') ? turls[i] : u,
        width: 0,
        height: 0,
        source: 'bing' as const,
        title: query,
      }))
  } catch (err) {
    console.error('[searchBingImages] failed:', err)
    return []
  }
}

// 网易云音乐提供真正的歌手头像（iTunes 只有专辑封面，Deezer 部分网络不可达）
const searchNeteaseArtist = async (query: string): Promise<AnyListen.IPCList.MusicSearchImage[]> => {
  const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=100&limit=20`
  try {
    const resp = await request<NeteaseSearchResponse>(url, { timeout: 10000, retryNum: 0 })
    const artists = (resp.body?.result?.artists ?? []).filter((a) => a.picUrl)
    // 优先精确同名歌手，避免“周杰伦♚”“Jay”之类的蹭名结果
    const exact = artists.filter((a) => a.name?.trim() === query)
    const chosen = exact.length ? exact : artists
    return chosen.map((a) => ({
      url: a.picUrl!,
      thumbUrl: a.picUrl!,
      width: 300,
      height: 300,
      source: 'netease' as const,
      title: a.name ?? query,
    }))
  } catch (err) {
    console.error('[searchNeteaseArtist] failed:', err)
    return []
  }
}

export const searchMusicImages = async (
  query: string,
  kind: AnyListen.IPCList.MusicImageKind
): Promise<AnyListen.IPCList.MusicSearchImage[]> => {
  const trimmed = query.trim()
  if (!trimmed) return []
  const tasks: Promise<AnyListen.IPCList.MusicSearchImage[]>[] = []
  if (kind === 'artist') {
    // 网易云给真正的歌手头像（优先）；必应补充海量通用图片；Deezer 部分网络不可达；
    // iTunes 没有歌手头像，退而求其次用专辑封面
    tasks.push(
      searchNeteaseArtist(trimmed),
      searchBingImages(trimmed),
      searchDeezer(trimmed, 'artist'),
      searchItunes(trimmed, 'album')
    )
  } else if (kind === 'album') {
    tasks.push(searchItunes(trimmed, 'album'), searchDeezer(trimmed, 'album'))
  } else {
    tasks.push(searchItunes(trimmed, 'song'), searchDeezer(trimmed, 'track'))
  }
  const results = await Promise.all(tasks)
  return dedupeImages(results.flat())
}
