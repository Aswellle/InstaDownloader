import { createHash } from 'node:crypto'
import { HISTORICAL_LIMITS, type HistoricalDiscoveryRecord } from '@shared/historical'
import { HistoricalSourceError, isHistoricalSourceError } from '../errors'
import { HttpStatusError, defaultHttpText, parseRetryAfter, type HttpTextFn } from '../http'
import { HostRequestCoordinator } from '../host-coordinator'
import { normalizeInstagramPostUrl } from '../url-normalizer'
import type {
  AdapterStatus,
  HistoricalSearchContext,
  HistoricalSourceAdapter,
  HistoricalSourceCapabilities
} from './types'

/**
 * 正式搜索 API 适配器（首个实现：Brave Search）。
 *
 * 只保存 title / snippet / canonical URL / 查询与观察时间：搜索结果
 * 是“发现线索”，不构成帖子归属或媒体真实性证明。不会抓取搜索
 * 结果页 HTML，也不会下载搜索缩略图或代理缓存。
 */

export type JsonRequestFn = (
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
) => Promise<unknown>

const HOST = 'api.search.brave.com'
const ENDPOINT = `https://${HOST}/res/v1/web/search`

export function makeBraveJsonRequest(http: HttpTextFn): JsonRequestFn {
  return async (url, headers, signal) => {
    const res = await http(url, {
      headers,
      signal,
      allowedHosts: [HOST],
      maxBytes: 1024 * 1024
    })
    if (res.status === 429) {
      throw new HttpStatusError(429, parseRetryAfter(res.headers['retry-after'] ?? null))
    }
    if (res.status < 200 || res.status >= 300) {
      throw new HttpStatusError(res.status, parseRetryAfter(res.headers['retry-after'] ?? null))
    }
    try {
      return JSON.parse(res.text)
    } catch {
      throw new HistoricalSourceError('HI_SOURCE_PARSE_CHANGED', 'invalid_json')
    }
  }
}

function shorten(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s ? s.slice(0, max) : undefined
}

function mapBraveError(e: unknown): HistoricalSourceError {
  if (e instanceof HttpStatusError) {
    if (e.status === 401) return new HistoricalSourceError('HI_SOURCE_NOT_CONFIGURED', 'invalid_api_key')
    if (e.status === 429) return new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
    return new HistoricalSourceError('HI_SOURCE_FAILED', `http_${e.status}`)
  }
  if (isHistoricalSourceError(e)) return e
  return new HistoricalSourceError('HI_NETWORK', 'network')
}

export class BraveSearchAdapter implements HistoricalSourceAdapter {
  readonly id = 'brave-search'
  readonly kind = 'search_api' as const
  readonly displayName = 'Brave Search'
  readonly documentationUrl = 'https://api.search.brave.com/app/documentation/web-search/get-started'
  readonly allowedHosts = [HOST] as const

  private readonly request: JsonRequestFn
  private readonly now: () => number
  private readonly minIntervalMs: number
  private readonly coordinator: HostRequestCoordinator

  constructor(
    private readonly opts: {
      apiKey: () => string | null
      http?: HttpTextFn
      request?: JsonRequestFn
      now?: () => number
      minIntervalMs?: number
      coordinator?: HostRequestCoordinator
    }
  ) {
    this.request = opts.request ?? makeBraveJsonRequest(opts.http ?? defaultHttpText)
    this.now = opts.now ?? Date.now
    this.minIntervalMs = opts.minIntervalMs ?? 1100
    this.coordinator =
      opts.coordinator ??
      new HostRequestCoordinator({ now: this.now, minIntervalMs: this.minIntervalMs })
  }

  getCapabilities(): HistoricalSourceCapabilities {
    return {
      supportsUsername: true,
      supportsUrl: true,
      supportsShortcode: false,
      supportsKeyword: true,
      supportsTimeRange: false,
      maxResults: 100
    }
  }

  getStatus(): AdapterStatus {
    const configured = !!this.opts.apiKey()
    return {
      enabled: true,
      configured,
      status: configured ? 'ready' : 'not_configured',
      permission: 'allowed_public_metadata',
      note: configured ? undefined : 'missing_api_key'
    }
  }

  async discover(context: HistoricalSearchContext): Promise<HistoricalDiscoveryRecord[]> {
    const key = this.opts.apiKey()
    if (!key) throw new HistoricalSourceError('HI_SOURCE_NOT_CONFIGURED', 'missing_api_key')

    const limit = Math.max(1, Math.min(context.limit || 60, 100))
    const out: HistoricalDiscoveryRecord[] = []
    const seen = new Set<string>()

    for (const query of this.queries(context)) {
      if (context.signal?.aborted) throw new HistoricalSourceError('HI_CANCELED', 'canceled')
      let data: unknown
      try {
        data = await this.coordinator.run(
          HOST,
          () =>
            this.request(
              this.endpoint(query),
              { Accept: 'application/json', 'X-Subscription-Token': key },
              context.signal
            ),
          { signal: context.signal, minIntervalMs: this.minIntervalMs }
        )
      } catch (e) {
        if (e instanceof HttpStatusError && e.status === 429) {
          this.coordinator.noteRateLimited(HOST, e.retryAfterMs)
        }
        throw mapBraveError(e)
      }

      const results = (data as { web?: { results?: unknown } } | null)?.web?.results
      if (!Array.isArray(results)) continue
      for (let rank = 0; rank < results.length; rank++) {
        const raw = results[rank] as Record<string, unknown>
        const post = normalizeInstagramPostUrl(raw?.url)
        if (!post || seen.has(post.canonicalUrl)) continue
        seen.add(post.canonicalUrl)
        out.push({
          sourceId: this.id,
          sourceKind: this.kind,
          sourceRecordKey: `brave:${digest(post.canonicalUrl)}`,
          observedAt: this.now(),
          sourcePageUrl: post.canonicalUrl,
          canonicalPostUrl: post.canonicalUrl,
          shortcode: post.shortcode,
          postType: post.postType,
          publishedAtConfidence: 'unknown',
          evidenceType: 'search_result',
          sourcePermission: 'allowed_public_metadata',
          rawEvidence: {
            provider: 'brave',
            query: query.slice(0, 200),
            rank,
            title: shorten(raw?.title, 200) ?? null,
            snippet: shorten(raw?.description, 500) ?? null
          }
        })
        if (out.length >= limit) return out
      }
    }
    return out
  }

  private queries(context: HistoricalSearchContext): string[] {
    const u = context.target.username
    const list = [
      context.query ?? `"${u}" Instagram`,
      `site:instagram.com/${u}/`,
      `site:instagram.com/p/ "${u}"`,
      `site:instagram.com/reel/ "${u}"`
    ]
    const display = context.target.displayName?.trim()
    if (display && display.toLowerCase() !== u.toLowerCase()) {
      list.push(`"${display}" "${u}" Instagram`)
    }
    const alias = context.target.aliases[0]
    if (alias) list.push(`site:instagram.com/${alias}/`)
    return list.slice(0, HISTORICAL_LIMITS.maxSearchQueries)
  }

  private endpoint(query: string): string {
    const u = new URL(ENDPOINT)
    u.searchParams.set('q', query)
    u.searchParams.set('count', String(HISTORICAL_LIMITS.maxSearchResultsPerQuery))
    u.searchParams.set('safesearch', 'moderate')
    return u.toString()
  }
}

function digest(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 24)
}
