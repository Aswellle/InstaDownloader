import { parseRetryAfter } from './http'
import { HostRequestCoordinator } from './host-coordinator'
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
 *
 * Range 细节：
 * - HEAD 405/501 后必须发送 `Range: bytes=0-0`；
 * - 服务器返回 206 时校验 Content-Range 从 0 开始；
 * - 服务器忽略 Range 返回 200 时，底层最多消费首字节并立即取消，
 *   绝不把整个文件读进内存；
 * - maxBytes 同时在请求层阻断声明过大的文件。
 */

export interface MediaRequestOptions {
  method: 'GET' | 'HEAD'
  headers: Record<string, string>
  timeoutMs: number
  /** 整个文件允许的最大字节数（元数据级上限） */
  maxBytes: number
  /** 允许消费的响应体字节数；HEAD 为 0，Range GET 为 1 */
  readLimitBytes?: number
  signal?: AbortSignal
}

export interface MediaHttpResponse {
  status: number
  headers: Record<string, string>
  /** 实际从响应体消费的字节数（用于证明忽略 Range 时没有读整文件） */
  bodyBytesRead?: number
}

export type MediaRequestFn = (url: string, opts: MediaRequestOptions) => Promise<MediaHttpResponse>

export const defaultMediaRequest: MediaRequestFn = async (url, opts) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs)
  const onAbort = (): void => controller.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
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

    const declared = parseInt(headers['content-length'] ?? '', 10)
    const readLimit = Math.max(0, Math.trunc(opts.readLimitBytes ?? (opts.method === 'HEAD' ? 0 : 1)))
    // 声明已超总上限时连一个字节都不读。
    if (Number.isFinite(declared) && declared > opts.maxBytes) {
      try {
        await res.body?.cancel()
      } catch {
        /* 取消失败不影响状态判断 */
      }
      return { status: res.status, headers, bodyBytesRead: 0 }
    }

    let bodyBytesRead = 0
    if (res.body && readLimit > 0) {
      const reader = res.body.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value || value.byteLength === 0) continue
          bodyBytesRead += value.byteLength
          // 只需要探测首字节/Range 响应，读到第一批就取消，不等整个文件。
          break
        }
      } finally {
        try {
          await reader.cancel()
        } catch {
          /* ignore */
        }
        reader.releaseLock()
      }
    } else {
      try {
        await res.body?.cancel()
      } catch {
        /* ignore */
      }
    }
    return { status: res.status, headers, bodyBytesRead }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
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
      redirectChain: string[]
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
  signal?: AbortSignal
}

const MAX_REDIRECTS = 5
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024
const DEFAULT_MIN_INTERVAL_MS = 250

export class MediaVerifier {
  private readonly request: MediaRequestFn
  private readonly lookup: LookupFn
  private readonly timeoutMs: number
  private readonly maxBytes: number
  private readonly coordinator: HostRequestCoordinator
  private readonly minIntervalMs: number

  constructor(opts: {
    request?: MediaRequestFn
    lookup?: LookupFn
    timeoutMs?: number
    maxBytes?: number
    coordinator?: HostRequestCoordinator
    minIntervalMs?: number
  } = {}) {
    this.request = opts.request ?? defaultMediaRequest
    this.lookup = opts.lookup ?? defaultLookup
    this.timeoutMs = opts.timeoutMs ?? 15_000
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
    this.minIntervalMs = Math.max(0, opts.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS)
    this.coordinator =
      opts.coordinator ??
      new HostRequestCoordinator({
        minIntervalMs: this.minIntervalMs,
        maxConcurrent: 2
      })
  }

  async verify(input: MediaVerifyInput): Promise<MediaVerifyResult> {
    let current = input.url
    const redirectChain: string[] = []
    const policy = { allowedHosts: input.allowedHosts, allowAnyHost: input.allowAnyHost }
    const headers = {
      Accept: '*/*',
      'User-Agent': 'InstaDownloader-HistoricalDiscovery/1.0'
    }

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (input.signal?.aborted) {
        return { ok: false, status: 'unavailable', reason: 'aborted' }
      }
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
      redirectChain.push(current)

      let res: MediaHttpResponse
      try {
        res = await this.coordinator.run(
          checked.hostname,
          () =>
            this.request(current, {
              method: 'HEAD',
              headers,
              timeoutMs: this.timeoutMs,
              maxBytes: this.maxBytes,
              readLimitBytes: 0,
              signal: input.signal
            }),
          { signal: input.signal, minIntervalMs: this.minIntervalMs }
        )
        if (res.status === 405 || res.status === 501) {
          res = await this.coordinator.run(
            checked.hostname,
            () =>
              this.request(current, {
                method: 'GET',
                headers: { ...headers, Range: 'bytes=0-0' },
                timeoutMs: this.timeoutMs,
                maxBytes: this.maxBytes,
                readLimitBytes: 1,
                signal: input.signal
              }),
            { signal: input.signal, minIntervalMs: this.minIntervalMs }
          )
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

      if (status === 429) {
        this.coordinator.noteRateLimited(
          checked.hostname,
          parseRetryAfter(headerOf(res.headers, 'retry-after') ?? null)
        )
        return { ok: false, status: 'access_restricted', reason: 'rate_limited', httpStatus: status }
      }
      if (status === 401 || status === 403 || status === 407 || status === 451) {
        return { ok: false, status: 'access_restricted', reason: `http_${status}`, httpStatus: status }
      }
      if (status === 404 || status === 410) {
        return { ok: false, status: 'unavailable', reason: `http_${status}`, httpStatus: status }
      }
      if (status < 200 || status >= 300) {
        return { ok: false, status: 'unavailable', reason: `http_${status}`, httpStatus: status }
      }

      // GET 回退必须是 Range 响应或明确忽略 Range 的 200；206 必须从 0 开始。
      const rangeHeader = headerOf(res.headers, 'content-range')
      if (status === 206) {
        const range = parseContentRange(rangeHeader)
        if (!range || range.start !== 0) {
          return {
            ok: false,
            status: 'unavailable',
            reason: 'invalid_content_range',
            httpStatus: status
          }
        }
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
          redirectChain: [...redirectChain],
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
  // 206 的 Content-Length 是本次 Range 的字节数（通常为 1），不是文件总大小。
  const range = parseContentRange(headerOf(headers, 'content-range'))
  if (range && range.total != null) return range.total
  const len = parseInt(headerOf(headers, 'content-length') ?? '', 10)
  if (Number.isFinite(len) && len >= 0) return len
  return range ? range.total : null
}

function parseContentRange(value: string | undefined): { start: number; end: number; total: number | null } | null {
  if (!value) return null
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim())
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  const total = m[3] === '*' ? null : Number(m[3])
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  if (total != null && (!Number.isFinite(total) || total < end + 1)) return null
  return { start, end, total }
}

function hasMediaExtension(url: string): boolean {
  return /\.(jpe?g|png|webp|avif|gif|heic|mp4|mov|m4v|webm)(?:[?#]|$)/i.test(url)
}
