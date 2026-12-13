import {
  checkHostResolution,
  checkPublicUrl,
  type LookupFn,
  defaultLookup
} from './source-policy'

/**
 * 媒体可用性核验（仅文件层面）。
 *
 * 只做低频 HEAD（必要时单字节 Range GET）；手动跟随重定向并逐跳校验
 * 协议/host/私网地址；不发送 Cookie、Referer 或任何身份头，不尝试
 * 绕过 401/403/429/验证码。只回答“文件是否可公开取得”，不回答
 * “是否允许保存”（见 rights-policy）。
 */

export interface MediaRequestOptions {
  method: 'GET' | 'HEAD'
  headers: Record<string, string>
  timeoutMs: number
  maxBytes: number
}

export interface MediaHttpResponse {
  status: number
  headers: Record<string, string>
}

export type MediaRequestFn = (url: string, opts: MediaRequestOptions) => Promise<MediaHttpResponse>

export const defaultMediaRequest: MediaRequestFn = async (url, opts) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs)
  try {
    const res = await fetch(url, {
      method: opts.method,
      headers: opts.headers,
      redirect: 'manual',
      signal: controller.signal
    })
    const headers: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v
    })
    // 不消费响应体：HEAD 本无体；GET 仅探测首字节范围，立即取消连接
    try {
      await res.body?.cancel()
    } catch {
      /* 取消失败不影响状态判断 */
    }
    return { status: res.status, headers }
  } finally {
    clearTimeout(timer)
  }
}

export type MediaVerifyStatus =
  | 'public_copy_available'
  | 'access_restricted'
  | 'unavailable'
  | 'reference_only'

export type MediaVerifyResult =
  | {
      ok: true
      status: 'public_copy_available'
      finalUrl: string
      httpStatus: number
      mimeType: string | null
      byteSize: number | null
    }
  | {
      ok: false
      status: Exclude<MediaVerifyStatus, 'public_copy_available'>
      reason: string
      httpStatus?: number
    }

export interface MediaVerifyInput {
  url: string
  allowedHosts?: readonly string[]
  allowAnyHost?: boolean
}

const MAX_REDIRECTS = 5
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024

export class MediaVerifier {
  private readonly request: MediaRequestFn
  private readonly lookup: LookupFn
  private readonly timeoutMs: number
  private readonly maxBytes: number

  constructor(opts: {
    request?: MediaRequestFn
    lookup?: LookupFn
    timeoutMs?: number
    maxBytes?: number
  } = {}) {
    this.request = opts.request ?? defaultMediaRequest
    this.lookup = opts.lookup ?? defaultLookup
    this.timeoutMs = opts.timeoutMs ?? 15_000
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
  }

  async verify(input: MediaVerifyInput): Promise<MediaVerifyResult> {
    let current = input.url
    const policy = { allowedHosts: input.allowedHosts, allowAnyHost: input.allowAnyHost }
    const headers = {
      Accept: '*/*',
      'User-Agent': 'InstaDownloader-HistoricalDiscovery/1.0'
    }

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const checked = checkPublicUrl(current, policy)
      if (!checked.ok) {
        if (checked.reason === 'invalid') return { ok: false, status: 'unavailable', reason: 'invalid_url' }
        return { ok: false, status: 'access_restricted', reason: checked.reason }
      }
      // 与来源请求一致：允许代理把公网域名映射到 198.18.0.0/15 的 fake-IP；
      // 该绕过只针对 benchmark 段，私网/环回/链路本地仍会被拒绝。
      const host = await checkHostResolution(checked.hostname, this.lookup, {
        allowBenchmark: true
      })
      if (!host.ok) {
        return { ok: false, status: 'access_restricted', reason: host.reason }
      }

      let res: MediaHttpResponse
      try {
        res = await this.request(current, {
          method: 'HEAD',
          headers,
          timeoutMs: this.timeoutMs,
          maxBytes: this.maxBytes
        })
        if (res.status === 405 || res.status === 501) {
          res = await this.request(current, {
            method: 'GET',
            headers,
            timeoutMs: this.timeoutMs,
            maxBytes: 1
          })
        }
      } catch (e) {
        const aborted = (e as Error)?.name === 'AbortError'
        return {
          ok: false,
          status: 'unavailable',
          reason: aborted ? 'timeout' : 'network'
        }
      }

      const status = res.status
      if (status >= 300 && status < 400) {
        const location = headerOf(res.headers, 'location')
        if (!location) return { ok: false, status: 'unavailable', reason: 'redirect_without_location', httpStatus: status }
        try {
          current = new URL(location, current).toString()
        } catch {
          return { ok: false, status: 'unavailable', reason: 'invalid_redirect', httpStatus: status }
        }
        continue
      }

      if (status === 401 || status === 403 || status === 407 || status === 451) {
        return { ok: false, status: 'access_restricted', reason: `http_${status}`, httpStatus: status }
      }
      if (status === 429) {
        return { ok: false, status: 'access_restricted', reason: 'rate_limited', httpStatus: status }
      }
      if (status === 404 || status === 410) {
        return { ok: false, status: 'unavailable', reason: `http_${status}`, httpStatus: status }
      }
      if (status < 200 || status >= 300) {
        return { ok: false, status: 'unavailable', reason: `http_${status}`, httpStatus: status }
      }

      const mime = (headerOf(res.headers, 'content-type') ?? '').split(';')[0].trim().toLowerCase()
      const byteSize = contentLengthOf(res.headers)
      if (byteSize != null && byteSize <= 0) {
        return { ok: false, status: 'unavailable', reason: 'empty_file', httpStatus: status }
      }
      if (byteSize != null && byteSize > this.maxBytes) {
        return { ok: false, status: 'unavailable', reason: 'too_large', httpStatus: status }
      }
      const looksMedia =
        mime.startsWith('image/') ||
        mime.startsWith('video/') ||
        (mime === 'application/octet-stream' && hasMediaExtension(current))
      if (looksMedia) {
        return {
          ok: true,
          status: 'public_copy_available',
          finalUrl: current,
          httpStatus: status,
          mimeType: mime || null,
          byteSize
        }
      }
      if (!mime) {
        return { ok: false, status: 'reference_only', reason: 'mime_unknown', httpStatus: status }
      }
      return { ok: false, status: 'unavailable', reason: 'mime_mismatch', httpStatus: status }
    }

    return { ok: false, status: 'unavailable', reason: 'too_many_redirects' }
  }
}

function headerOf(headers: Record<string, string>, name: string): string | undefined {
  const direct = headers[name]
  if (direct != null) return direct
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name)
  return key ? headers[key] : undefined
}

function contentLengthOf(headers: Record<string, string>): number | null {
  const len = parseInt(headerOf(headers, 'content-length') ?? '', 10)
  if (Number.isFinite(len) && len >= 0) return len
  const range = headerOf(headers, 'content-range')
  if (range) {
    const total = parseInt(range.split('/')[1] ?? '', 10)
    if (Number.isFinite(total) && total >= 0) return total
  }
  return null
}

function hasMediaExtension(url: string): boolean {
  return /\.(jpe?g|png|webp|avif|gif|heic|mp4|mov|m4v|webm)(?:[?#]|$)/i.test(url)
}
