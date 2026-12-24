import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

// 离线壳 + 断网续播 Service Worker：web 构建产物里生成 sw.js
const SW_SOURCE = `// Any Listen offline shell + offline audio continuity (auto-generated)
const SHELL_CACHE = 'anylisten-shell-v1'
const RUNTIME_CACHE = 'anylisten-runtime-v1'
const AUDIO_CACHE = 'anylisten-audio-v2'
const AUDIO_MAX_ITEMS = 30
// iOS Safari 的媒体元素对 Service Worker 合成的 206 响应兼容性很差（会导致切歌无声/卡顿），
// 音频代理请求在 iOS 上直接放行给网络，不做缓存拦截
const IS_IOS =
  /iP(hone|ad|od)/.test(self.navigator.userAgent) ||
  (self.navigator.platform === 'MacIntel' && self.navigator.maxTouchPoints > 1)

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      try {
        await cache.add(new Request('./index.html', { cache: 'reload' }))
      } catch {}
      try {
        await cache.add(new Request('./', { cache: 'reload' }))
      } catch {}
      await self.skipWaiting()
    })()
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith('anylisten-shell-') && key !== SHELL_CACHE)
          .map((key) => caches.delete(key))
      )
      await self.clients.claim()
    })()
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting()
})

const isStaticAsset = (pathname) =>
  /\\.(?:js|css|svg|png|jpg|jpeg|webp|gif|woff2?|ttf|eot|ico|json|map)$/i.test(pathname)

const handleAudio = async (request, url) => {
  const cache = await caches.open(AUDIO_CACHE)
  const rangeHeader = request.headers.get('range')
  let cached = await cache.match(url.href)
  if (cached && cached.status === 200) {
    if (!rangeHeader) return cached
    try {
      const buffer = await cached.clone().arrayBuffer()
      const total = buffer.byteLength
      const match = /bytes=(\\d*)-(\\d*)/.exec(rangeHeader)
      let start
      let end
      if (match && !match[1] && match[2]) {
        // 后缀范围 bytes=-N 表示最后 N 字节
        const suffix = parseInt(match[2], 10)
        start = Math.max(0, total - suffix)
        end = total - 1
      } else {
        start = match && match[1] ? parseInt(match[1], 10) : 0
        end = match && match[2] ? parseInt(match[2], 10) : total - 1
      }
      if (Number.isNaN(start) || start < 0) start = 0
      if (Number.isNaN(end) || end >= total) end = total - 1
      if (start >= total || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total } })
      }
      const headers = new Headers(cached.headers)
      headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + total)
      headers.set('Content-Length', String(end - start + 1))
      headers.set('Accept-Ranges', 'bytes')
      headers.delete('content-encoding')
      return new Response(buffer.slice(start, end + 1), {
        status: 206,
        statusText: 'Partial Content',
        headers,
      })
    } catch {
      return cached
    }
  }
  const response = await fetch(request).catch(() => null)
  if (!response) return Response.error()
  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const isAudio =
    contentType.startsWith('audio/') ||
    contentType.startsWith('video/') ||
    contentType.includes('mpeg') ||
    contentType.includes('ogg') ||
    contentType.includes('octet-stream')
  if (isAudio && response.ok && !rangeHeader && response.status === 200) {
    const clone = response.clone()
    void (async () => {
      try {
        await cache.put(url.href, clone)
        const keys = await cache.keys()
        if (keys.length > AUDIO_MAX_ITEMS) {
          for (const key of keys.slice(0, keys.length - AUDIO_MAX_ITEMS)) await cache.delete(key)
        }
      } catch {}
    })()
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) {
    // 音频代理（/api/p_url/...）不再由 SW 拦截：合成 206 响应在切歌时会让音频元素卡在 waiting（前十几秒无声）。
    // 离线壳与静态资源缓存保留，音频直接走网络/服务端代理缓存。
    return
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request)
          if (response.ok) {
            const cache = await caches.open(SHELL_CACHE)
            cache.put('./index.html', response.clone()).catch(() => {})
          }
          return response
        } catch {
          const cache = await caches.open(SHELL_CACHE)
          return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error()
        }
      })()
    )
    return
  }
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME_CACHE)
        const cached = await cache.match(request)
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone()).catch(() => {})
            return response
          })
          .catch(() => null)
        if (cached) return cached
        const fresh = await network
        return fresh || Response.error()
      })()
    )
  }
})
`

// SW 内容 hash：注册 URL 带 ?v=<hash>，SW 一改 URL 就变，CDN 长缓存再挡不住更新
export const SW_VERSION = crypto.createHash('sha1').update(SW_SOURCE).digest('hex').slice(0, 8)

export const emitServiceWorkerPlugin = (outDir) => ({
  name: 'anylisten-emit-sw',
  apply: 'build',
  closeBundle() {
    try {
      fs.mkdirSync(outDir, { recursive: true })
      fs.writeFileSync(path.join(outDir, 'sw.js'), SW_SOURCE)
    } catch (err) {
      console.error('[emit-sw] failed to write sw.js', err)
    }
  },
})
