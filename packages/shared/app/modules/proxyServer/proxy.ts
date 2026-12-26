import fs, { type ReadStream } from 'node:fs'
import { lookup } from 'node:dns/promises'
import type { IncomingHttpHeaders } from 'node:http'
import { isIP } from 'node:net'
import { PassThrough } from 'node:stream'

import { getMimeType } from '@any-listen/common/mime'
import { isUrl } from '@any-listen/common/utils'
import { extname, getFileStats, joinPath, removeFileIgnoreError } from '@any-listen/nodejs'
import { request, type Response } from '@any-listen/nodejs/request'

import { logs } from '../logs'
import { checkAllowedExt, parseRange, TEMP_FILE_EXT } from './shared'
import { proxyServerState } from './state'

export interface Result {
  statusCode: number
  headers: Response<unknown>['headers']
  body?: ReadStream | PassThrough
}

// const NOT_FOUND_RESULT: Result = {
//   statusCode: 404,
//   headers: {
//     'content-type': 'text/plain',
//   },
// }
const RANGE_NOT_SATISFIABLE_RESULT: Result = {
  statusCode: 416,
  headers: {
    'content-type': 'text/plain',
  },
}

const getCachedFile = async (id: string, rangeHeader?: string): Promise<Result | null> => {
  const filePath = joinPath(proxyServerState.cacheDir, id)
  const stat = await getFileStats(filePath)
  if (!stat) return null
  const size = stat.size
  // 极小的缓存文件（上游把错误页/JSON 当 200 返回时写进来的）不可能是有效音频/图片，删掉并重新走上游
  if (size < 2048 && !getMimeType(id).startsWith('image/')) {
    await removeFileIgnoreError(filePath)
    return null
  }
  const range = parseRange(rangeHeader, size)
  let finalStart = 0
  let finalEnd = size - 1
  if (range) {
    if (range.start != null) {
      if (range.start >= size) return RANGE_NOT_SATISFIABLE_RESULT
      finalStart = range.start
    }
    if (range.end != null) {
      // end 超出文件长度按 RFC 7233 截断到末尾并返回 206，只有 start 越界才 416
      if (range.end >= size) range.end = size - 1
      finalEnd = range.end
    }
  }

  return {
    headers: {
      'content-range': `bytes ${finalStart}-${finalEnd}/${size}`,
      'accept-ranges': 'bytes',
      'content-length': (finalEnd - finalStart + 1).toString(),
      'content-type': getMimeType(id),
      'cache-control': 'public, max-age=31536000, immutable',
      'last-modified': stat.mtime.toUTCString(),
    },
    statusCode: range ? 206 : 200,
    body: fs.createReadStream(filePath, { start: finalStart, end: finalEnd }),
  }
}

const isFullRange = (contentRange?: string, size?: number) => {
  if (!contentRange || size == null) return true
  const result = /bytes (\d+)-(\d+)(?:\/(\d+))?/.exec(contentRange)
  if (!result) return true
  const start = parseInt(result[1], 10)
  const end = parseInt(result[2], 10)
  const total = result[3] ? parseInt(result[3], 10) : size
  return start === 0 && end === total - 1
}
const hopByHopHeaders = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]
const excludeHeaders = [
  // hop-by-hop
  ...hopByHopHeaders,

  // source leaking
  'host',
  'origin',
  'referer',
  'forwarded',
  'via',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',

  // optional
  'cookie',
]
const excludeResponseHeaders = [...hopByHopHeaders, 'set-cookie']
const removeExcludeHeaders = (headers?: IncomingHttpHeaders, excludeList: string[] = excludeHeaders) => {
  if (headers) {
    for (const header of excludeList) {
      if (header in headers) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete headers[header]
      }
    }
  }
}

const filterResponseHeaders = (headers: Record<string, string | string[]>) => {
  const newHeaders = { ...headers }
  removeExcludeHeaders(newHeaders, excludeResponseHeaders)
  if (newHeaders['content-disposition']) {
    const value = newHeaders['content-disposition'] as string
    const match = /filename\*=UTF-8''[^;]+/i.exec(value)
    if (match) {
      newHeaders['content-disposition'] = `attachment; ${match[0]}`
    }
  }
  return newHeaders
}
// iOS Safari 对 <audio> 的 MIME 很严格：上游 CDN 常返回 application/octet-stream，需按扩展名纠正为正确的 audio/* 等，否则 Safari 不播放
const fixResponseContentType = (headers: Record<string, string | string[]>, ...uris: Array<string | undefined>) => {
  const contentType = typeof headers['content-type'] === 'string' ? headers['content-type'].toLowerCase() : ''
  if (contentType && contentType !== 'application/octet-stream' && contentType !== 'binary/octet-stream') return
  for (const uri of uris) {
    if (!uri) continue
    let pathname = uri
    try {
      if (isUrl(uri)) pathname = new URL(uri).pathname
    } catch {}
    const mime = getMimeType(pathname)
    if (mime && mime !== 'application/octet-stream') {
      headers['content-type'] = mime
      return
    }
  }
}
export const proxyRequest = async (name: string, rawHeaders?: IncomingHttpHeaders): Promise<Result | null> => {
  if (name.length > 128 || !/^[\w.]+$/.test(name)) return null

  const ext = extname(name)
  if (ext && !checkAllowedExt(ext)) return null

  // check cache
  const result = await getCachedFile(name, rawHeaders?.range)
  if (result) return result

  const proxyInfo = proxyServerState.proxyMap.get(name)
  if (!proxyInfo) return null

  removeExcludeHeaders(rawHeaders)

  const resp = await request<ReadStream>(proxyInfo.url, {
    ...proxyInfo.requestOptions,
    headers: {
      ...((rawHeaders ?? {}) as Record<string, string | string[]>),
      ...(proxyInfo.requestOptions.headers ?? {}),
    },
    needBody: true,
  })

  if (!resp.statusCode || resp.statusCode < 200 || (resp.statusCode >= 300 && resp.statusCode !== 304)) {
    console.log(`Proxy request failed: ${resp.statusCode}`)
    return null
  }

  // 代理音频拿到 JSON/文本错误体（如源站死链返回 200 的 JSON 报错页），直接判失败，
  // 让客户端快速跳歌而不是等音频超时（代理名常无扩展名，不能依赖 ext 判断）
  const respContentType = typeof resp.headers['content-type'] === 'string' ? resp.headers['content-type'].toLowerCase() : ''
  if (respContentType.includes('json') || respContentType.startsWith('text/')) {
    logs.ProxyService.logcat.warn(`Proxy request got non-media content (${respContentType}), url: ${proxyInfo.url}`)
    resp.body.destroy()
    return null
  }

  let tee: PassThrough | undefined
  if (
    proxyInfo.enabledCache &&
    resp.statusCode !== 304 &&
    isFullRange(resp.headers['content-range'], parseInt(resp.headers['content-length'] ?? '0', 10)) &&
    !proxyServerState.activeWriteStreams.has(name)
  ) {
    // If the range is not specified, we can cache the entire file
    const filePath = joinPath(proxyServerState.cacheDir, name)
    const tempPath = `${filePath}${TEMP_FILE_EXT}`
    await removeFileIgnoreError(filePath)
    // use PassThrough to pipe the response body to both the caller and the file
    tee = new PassThrough()
    resp.body.pipe(tee)
    const writeStream = fs.createWriteStream(tempPath, { flags: 'w' })
    resp.body.pipe(writeStream)
    resp.body.on('error', (err) => {
      console.log('resp body error', err)
      logs.ProxyService.logcat.error(`resp body error, name: ${name}`, err)
      writeStream.destroy()
      void removeFileIgnoreError(tempPath)
    })
    writeStream.on('finish', () => {
      fs.rename(tempPath, filePath, (err) => {
        if (err) fs.unlink(tempPath, () => {})
      })
    })
    writeStream.on('error', (err) => {
      logs.ProxyService.logcat.error(`writeStream error, name: ${name}`, err)
      fs.unlink(tempPath, () => {})
    })
    writeStream.on('close', () => {
      proxyServerState.activeWriteStreams.delete(name)
    })
    proxyServerState.activeWriteStreams.set(name, writeStream)
  }
  const headers = filterResponseHeaders(resp.headers)
  fixResponseContentType(headers, proxyInfo.url, name)
  if (!headers['accept-ranges'] && typeof resp.headers['content-range'] === 'string') {
    headers['accept-ranges'] = 'bytes'
  }
  return {
    statusCode: resp.statusCode,
    headers,
    body: tee || resp.body,
  }
}

// SSRF 防护：只允许 http/https 且目标必须是公网地址（拒绝 localhost / 内网 / 链路本地 / ULA 等）
const isPrivateAddress = (ip: string): boolean => {
  const addr = ip.toLowerCase()
  if (addr === '::1' || addr === '::' || addr === '0.0.0.0') return true
  if (addr.startsWith('127.') || addr.startsWith('10.') || addr.startsWith('192.168.') || addr.startsWith('169.254.')) {
    return true
  }
  if (addr.startsWith('172.')) {
    const second = Number(addr.split('.')[1])
    if (second >= 16 && second <= 31) return true
  }
  if (/^f[cd][0-9a-f]{2}:/.test(addr) || /^fe80:/.test(addr)) return true
  if (addr.startsWith('::ffff:')) return isPrivateAddress(addr.slice(7))
  return false
}
const isPublicHttpUrl = async (rawUrl: string): Promise<boolean> => {
  let target: URL
  try {
    target = new URL(rawUrl)
  } catch {
    return false
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false
  const host = target.hostname.replace(/^\[|\]$/g, '')
  if (!host) return false
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host)) return false
  if (isIP(host)) return !isPrivateAddress(host)
  try {
    const addrs = await lookup(host, { all: true, verbatim: true })
    if (!addrs.length) return false
    return addrs.every((entry) => !isPrivateAddress(entry.address))
  } catch {
    return false
  }
}

export const proxyRequestByUrl = async (url: string, rawHeaders?: IncomingHttpHeaders): Promise<Result | null> => {
  if (url.length > 4096 || !isUrl(url)) {
    logs.ProxyService.logcat.warn(`Invalid URL: ${url}`)
    return null
  }
  if (!(await isPublicHttpUrl(url))) {
    logs.ProxyService.logcat.warn(`Blocked private/invalid proxy target: ${url}`)
    return null
  }

  const ext = extname(url)
  if (ext && !checkAllowedExt(ext)) {
    logs.ProxyService.logcat.warn(`Not allowed file type: ${ext}, url: ${url}`)
    return null
  }

  removeExcludeHeaders(rawHeaders)

  const resp = await request<ReadStream>(url, {
    headers: rawHeaders as Record<string, string | string[]>,
    needBody: true,
  })

  if (!resp.statusCode || resp.statusCode < 200 || (resp.statusCode >= 300 && resp.statusCode !== 304)) {
    logs.ProxyService.logcat.warn(`Proxy request failed: ${resp.statusCode}, url: ${url}, headers: ${JSON.stringify(rawHeaders)}`)
    console.log(`Proxy request failed: ${resp.statusCode}`)
    return null
  }

  const headers = filterResponseHeaders(resp.headers)
  fixResponseContentType(headers, url)
  if (!headers['accept-ranges'] && typeof resp.headers['content-range'] === 'string') {
    headers['accept-ranges'] = 'bytes'
  }
  return {
    statusCode: resp.statusCode,
    headers,
    body: resp.body,
  }
}
