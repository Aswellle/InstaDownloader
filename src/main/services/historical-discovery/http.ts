import {
  checkHostResolution,
  checkPublicUrl,
  defaultLookup,
  type LookupFn
} from './source-policy'
import { HistoricalSourceError, canceledError } from './errors'

/**
 * 来源适配器共用的受限 HTTP 客户端。
 *
 * - 仅 HTTPS；hostname 精确 allowlist；每次请求先做 DNS 私网拒绝。
 * - 不跟随重定向（redirect: 'error'），避免跨域跳转绕过 allowlist。
 * - 不发送 Cookie / Referer / 身份头；限制响应体大小与超时。
 * - 非 2xx 由适配器按来源语义映射，不在此处静默吞掉。
 */

export interface HttpTextOptions {
  headers?: Record<string, string>
  signal?: AbortSignal
  method?: 'GET' | 'HEAD'
  allowedHosts: readonly string[]
  allowAnyHost?: boolean
  maxBytes?: number
  timeoutMs?: number
}

export interface HttpTextResponse {
  status: number
  headers: Record<string, string>
  text: string
}

export type HttpTextFn = (url: string, opts: HttpTextOptions) => Promise<HttpTextResponse>

export class HttpStatusError extends Error {
  constructor(
    public readonly status: number,
    public readonly retryAfterMs: number | null = null
  ) {
    super(`HTTP ${status}`)
    this.name = 'HttpStatusError'
  }
}

export function parseRetryAfter(value: string | null | undefined): number | null {
  if (!value) return null
  const s = value.trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Math.min(Number(s) * 1000, 300_000)
  const at = Date.parse(s)
  return Number.isFinite(at) ? Math.min(Math.max(0, at - Date.now()), 300_000) : null
}

export function makeHttpText(lookup: LookupFn = defaultLookup): HttpTextFn {
  return async (url, opts) => {
    const checked = checkPublicUrl(url, {
      allowedHosts: opts.allowedHosts,
      allowAnyHost: opts.allowAnyHost
    })
    if (!checked.ok) {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', `url_${checked.reason}`)
    }
    const host = await checkHostResolution(checked.hostname, lookup)
    if (!host.ok) {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', host.reason)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000)
    const onAbort = (): void => controller.abort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await fetch(url, {
        method: opts.method ?? 'GET',
        headers: {
          Accept: 'application/json, text/html;q=0.9, */*;q=0.8',
          'User-Agent': 'InstaDownloader-HistoricalDiscovery/1.0',
          ...(opts.headers ?? {})
        },
        redirect: 'error',
        signal: controller.signal
      })
      const headers: Record<string, string> = {}
      res.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v
      })
      const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024
      const declared = parseInt(headers['content-length'] ?? '', 10)
      if (Number.isFinite(declared) && declared > maxBytes) {
        throw new HistoricalSourceError('HI_SOURCE_FAILED', 'response_too_large')
      }
      const text = opts.method === 'HEAD' ? '' : await res.text()
      if (text.length > maxBytes) {
        throw new HistoricalSourceError('HI_SOURCE_FAILED', 'response_too_large')
      }
      return { status: res.status, headers, text }
    } catch (e) {
      if (e instanceof HistoricalSourceError) throw e
      if (opts.signal?.aborted) throw canceledError()
      if (controller.signal.aborted) throw new HistoricalSourceError('HI_NETWORK', 'timeout')
      const msg = (e as Error)?.message ?? 'network'
      if (/redirect/i.test(msg)) throw new HistoricalSourceError('HI_SOURCE_FAILED', 'redirect_blocked')
      throw new HistoricalSourceError('HI_NETWORK', 'network')
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
    }
  }
}

export const defaultHttpText: HttpTextFn = makeHttpText()

/** 每次请求之间的最小间隔（尊重来源速率）；可被取消 */
export async function politeDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return
  if (signal?.aborted) throw canceledError()
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(canceledError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
