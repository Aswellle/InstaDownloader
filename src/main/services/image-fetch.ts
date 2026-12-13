import { MAX_CACHED_IMAGE_BYTES } from './remote-url-policy'

/**
 * 图片缓存的最小抓取单元（不依赖 Electron，便于用假 Response 做单测）。
 *
 * 调用方负责提供实际的 fetch（生产为 Electron net.fetch）。这里统一
 * 强制 HTTPS、禁止自动跳转、30s 超时、图片 Content-Type、字节上限与
 * 流式截断，避免每个调用点各自实现一套。
 */

export const IMAGE_FETCH_TIMEOUT_MS = 30_000

export interface ImageFetchInit {
  headers: Record<string, string>
  redirect: 'error'
  signal: AbortSignal
}

export type ImageFetchImpl = (url: string, init: ImageFetchInit) => Promise<Response>

export async function fetchImageBytes(
  url: string,
  fetchImpl: ImageFetchImpl,
  opts: { maxBytes?: number; timeoutMs?: number } = {}
): Promise<Buffer> {
  if (!/^https:\/\//i.test(url)) throw new Error('unsupported url')
  const maxBytes = opts.maxBytes ?? MAX_CACHED_IMAGE_BYTES
  const res = await fetchImpl(url, {
    headers: { Referer: 'https://www.instagram.com/' },
    redirect: 'error',
    signal: AbortSignal.timeout(opts.timeoutMs ?? IMAGE_FETCH_TIMEOUT_MS)
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  if (contentType && !contentType.startsWith('image/')) {
    throw new Error('unexpected content type')
  }
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('image too large')
  }

  const buf = await readBodyCapped(res, maxBytes)
  if (buf.length === 0) throw new Error('empty body')
  return buf
}

/** 流式读取并限制响应体大小：Content-Length 可缺失或撒谎，不能先
 *  arrayBuffer() 再检查，否则大响应已经完整进入内存。 */
export async function readBodyCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const body = res.body
  // 无 body 只可能是 204/304/HEAD 等空响应；直接按空图拒绝，避免
  // 回退到 arrayBuffer() 的整段缓冲路径。
  if (!body) throw new Error('empty body')
  const reader = body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('image too large')
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total)
}
