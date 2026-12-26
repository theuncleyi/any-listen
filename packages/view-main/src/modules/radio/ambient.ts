// 封面取色：生成电台页沉浸式氛围背景（拿不到跨域像素时返回 null，回退主题色）
import { buildUrl } from '@any-listen/web'

import { appState } from '@/modules/app/store/state'

export interface AmbientColors {
  a: string
  b: string
  c: string
}

const sampleColors = (source: CanvasImageSource): AmbientColors => {
  const size = 14
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('no ctx')
  ctx.drawImage(source, 0, 0, size, size)
  const data = ctx.getImageData(0, 0, size, size).data
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  let best = [120, 120, 200]
  let bestScore = -1
  for (let i = 0; i < data.length; i += 4) {
    const R = data[i] ?? 0
    const G = data[i + 1] ?? 0
    const B = data[i + 2] ?? 0
    const A = data[i + 3] ?? 0
    if (A < 128) continue
    const max = Math.max(R, G, B)
    const min = Math.min(R, G, B)
    const sat = max === 0 ? 0 : (max - min) / max
    const lum = (R + G + B) / 3
    if (lum < 16 || lum > 244) continue
    r += R
    g += G
    b += B
    n++
    const score = sat * 1.2 + (1 - Math.abs(lum - 140) / 140) * 0.35
    if (score > bestScore) {
      bestScore = score
      best = [R, G, B]
    }
  }
  if (!n) throw new Error('empty')
  const avg = [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
  const boost = (c: number[], mul = 1.15) => c.map((v) => Math.min(255, Math.round(v * mul))).join(',')
  const mix = avg.map((v, i) => Math.round(v * 0.45 + (best[i] ?? v) * 0.55))
  return {
    a: `rgba(${boost(avg)}, 0.6)`,
    b: `rgba(${boost(best, 1.2)}, 0.46)`,
    c: `rgba(${boost(mix, 1.05)}, 0.36)`,
  }
}

const loadImageSrc = (src: string, crossOrigin?: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    if (crossOrigin) img.crossOrigin = crossOrigin
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('load fail'))
    img.src = src
  })

export const extractAmbientColors = async (pic?: string | null): Promise<AmbientColors | null> => {
  if (!pic) return null
  try {
    // 先试直连（同源可用），不行就走服务端代理抓取图片字节再取色（跨域封面也能取）
    try {
      const img = await loadImageSrc(pic, 'anonymous')
      return sampleColors(img)
    } catch {}
    const proxied = buildUrl(pic, true, appState.proxyServerHost)
    if (!proxied || proxied === pic) return null
    const res = await fetch(proxied)
    if (!res.ok) return null
    const blob = await res.blob()
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob)
      try {
        return sampleColors(bitmap)
      } finally {
        bitmap.close?.()
      }
    }
    return null
  } catch {
    // 跨域/无封面：返回 null，保留主题色默认渐变
    return null
  }
}
