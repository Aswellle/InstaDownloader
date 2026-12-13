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
    // 历史来源只读取公开页面，不携带任何登录信息。Clash/TUN 等代理会把
    // 公网域名解析成 198.18.0.0/15 的合成地址；它仍由代理转发到真实公网，
    // 不是本机/内网地址，因此这里显式放行 benchmark 段，其余私网/环回/
    // 链路本地地址仍由 checkHostResolution 拒绝。
    const host = await checkHostResolution(checked.hostname, lookup, { allowBenchmark: true })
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
      // 不能先 res.text() 再检查长度：chunked 响应可以不带 Content-Length，
      // 完整缓冲后才知道超限，恶意来源可用单个大响应耗尽内存。
      const text = opts.method === 'HEAD' ? '' : await readTextCapped(res, maxBytes)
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

/**
 * 流式读取并限制响应体字节数；超过上限时取消流并抛稳定错误。
 * 导出以便单测覆盖 chunked/无 Content-Length 的路径。
 */
export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  const body = res.body
  if (!body) return ''
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new HistoricalSourceError('HI_SOURCE_FAILED', 'response_too_large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(merged)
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
