import { HISTORICAL_LIMITS, type HistoricalDiscoveryRecord } from '@shared/historical'
import { HistoricalSourceError, isHistoricalSourceError } from '../errors'
import { HttpStatusError, defaultHttpText, parseRetryAfter, type HttpTextFn } from '../http'
import { HostRequestCoordinator } from '../host-coordinator'
import {
  extractInstagramPostUrlsFromHtml,
  normalizeInstagramPostUrl
} from '../url-normalizer'
import type {
  AdapterStatus,
  HistoricalSearchContext,
  HistoricalSourceAdapter,
  HistoricalSourceCapabilities
} from './types'

/**
 * Wayback / 公开网页档案适配器。
 *
 * 只用公开 CDX 查询与公开回放页：
 * 1) CDX 列出目标主页的历史快照；
 * 2) 低频读取少量快照 HTML，抽取其中的 Instagram 帖子链接；
 * 3) CDX 记录本身不作为“媒体文件存在”的证明，publishedAt 不自快照
 *    时间推断。
 * 不请求 CDN、不尝试恢复失效链接、不绕过原站访问限制。
 */

const HOST = 'web.archive.org'
const CDX_ENDPOINT = `https://${HOST}/cdx/search/cdx`
const IG_HOSTS = new Set(['www.instagram.com', 'instagram.com', 'm.instagram.com'])

function isProfileUrl(raw: string, username: string): boolean {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    if (!IG_HOSTS.has(u.hostname.toLowerCase())) return false
    const path = u.pathname.replace(/\/+$/, '').toLowerCase()
    return path === `/${username.toLowerCase()}`
  } catch {
    return false
  }
}

function mapHttpError(e: unknown): HistoricalSourceError {
  if (e instanceof HttpStatusError) {
    if (e.status === 429) return new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
    return new HistoricalSourceError('HI_SOURCE_FAILED', `http_${e.status}`)
  }
  if (isHistoricalSourceError(e)) return e
  return new HistoricalSourceError('HI_NETWORK', 'network')
}

export class WaybackAdapter implements HistoricalSourceAdapter {
  readonly id = 'wayback'
  readonly kind = 'web_archive' as const
  readonly displayName = 'Wayback Machine'
  readonly documentationUrl =
    'https://github.com/internetarchive/wayback/tree/master/wayback-cdx-server'
  readonly allowedHosts = [HOST] as const

  private readonly http: HttpTextFn
  private readonly now: () => number
  private readonly minIntervalMs: number
  private readonly maxSnapshots: number
  private readonly coordinator: HostRequestCoordinator

  constructor(
    opts: {
      http?: HttpTextFn
      now?: () => number
      minIntervalMs?: number
      maxSnapshots?: number
      coordinator?: HostRequestCoordinator
    } = {}
  ) {
    this.http = opts.http ?? defaultHttpText
    this.now = opts.now ?? Date.now
    this.minIntervalMs = opts.minIntervalMs ?? 1100
    this.maxSnapshots = opts.maxSnapshots ?? HISTORICAL_LIMITS.maxWaybackSnapshots
    this.coordinator =
      opts.coordinator ??
      new HostRequestCoordinator({ now: this.now, minIntervalMs: this.minIntervalMs })
  }

  getCapabilities(): HistoricalSourceCapabilities {
    return {
      supportsUsername: true,
      supportsUrl: true,
      supportsShortcode: false,
      supportsKeyword: false,
      supportsTimeRange: false,
      maxResults: 300
    }
  }

  getStatus(): AdapterStatus {
    return {
      enabled: true,
      configured: true,
      status: 'ready',
      permission: 'allowed_public_metadata'
    }
  }

  async discover(context: HistoricalSearchContext): Promise<HistoricalDiscoveryRecord[]> {
    const username = context.target.username
    const limit = Math.max(1, Math.min(context.limit || 100, HISTORICAL_LIMITS.maxDirectoryLinks))
    const records: HistoricalDiscoveryRecord[] = []
    const seen = new Set<string>()

    const cdxUrl = new URL(CDX_ENDPOINT)
    cdxUrl.searchParams.set('url', `instagram.com/${username}`)
    cdxUrl.searchParams.set('matchType', 'prefix')
    cdxUrl.searchParams.set('output', 'json')
    cdxUrl.searchParams.set('fl', 'timestamp,original,mimetype,statuscode')
    cdxUrl.searchParams.set('filter', 'statuscode:200')
    cdxUrl.searchParams.set('collapse', 'urlkey')
    cdxUrl.searchParams.set('limit', '200')

    let res
    try {
      res = await this.coordinator.run(
        HOST,
        () =>
          this.http(cdxUrl.toString(), {
            signal: context.signal,
            allowedHosts: [HOST],
            maxBytes: 1024 * 1024,
            headers: { Accept: 'application/json' }
          }),
        { signal: context.signal, minIntervalMs: this.minIntervalMs }
      )
    } catch (e) {
      throw mapHttpError(e)
    }
    if (res.status === 429) {
      this.coordinator.noteRateLimited(HOST, parseRetryAfter(res.headers['retry-after'] ?? null))
      throw new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
    }
    if (res.status < 200 || res.status >= 300) {
      throw new HistoricalSourceError('HI_SOURCE_FAILED', `http_${res.status}`)
    }

    let rows: unknown
    try {
      rows = JSON.parse(res.text)
    } catch {
      throw new HistoricalSourceError('HI_SOURCE_PARSE_CHANGED', 'invalid_json')
    }
    if (!Array.isArray(rows)) {
      throw new HistoricalSourceError('HI_SOURCE_PARSE_CHANGED', 'cdx_shape')
    }
    if (rows.length === 0) return []

    const header = rows[0]
    let dataRows: unknown[]
    let tsIdx: number
    let originalIdx: number
    let mimeIdx: number | null
    if (Array.isArray(header) && header.includes('timestamp') && header.includes('original')) {
      tsIdx = header.indexOf('timestamp')
      originalIdx = header.indexOf('original')
      mimeIdx = header.indexOf('mimetype') >= 0 ? header.indexOf('mimetype') : null
      dataRows = rows.slice(1)
    } else {
      tsIdx = 0
      originalIdx = 1
      mimeIdx = 2
      dataRows = rows
    }

    const snapshots: Array<{ timestamp: string; original: string }> = []
    for (const row of dataRows) {
      if (!Array.isArray(row)) continue
      const original = String(row[originalIdx] ?? '')
      const timestamp = String(row[tsIdx] ?? '')
      if (!original || !timestamp) continue

      const post = normalizeInstagramPostUrl(original)
      if (post && !seen.has(post.canonicalUrl)) {
        seen.add(post.canonicalUrl)
        records.push(this.record(post.canonicalUrl, post.shortcode, post.postType, timestamp, original, false))
        if (records.length >= limit) return records
        continue
      }
      if (isProfileUrl(original, username)) {
        const mime = mimeIdx != null ? String(row[mimeIdx] ?? '') : ''
        if (!mime || /html/i.test(mime)) snapshots.push({ timestamp, original })
      }
    }

    snapshots.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
    for (const snap of snapshots.slice(0, this.maxSnapshots)) {
      if (context.signal?.aborted) throw new HistoricalSourceError('HI_CANCELED', 'canceled')
      const replay = `https://${HOST}/web/${snap.timestamp}id_/${snap.original}`
      let page
      try {
        page = await this.coordinator.run(
          HOST,
          () =>
            this.http(replay, {
              signal: context.signal,
              allowedHosts: [HOST],
              maxBytes: 2 * 1024 * 1024,
              headers: { Accept: 'text/html' }
            }),
          { signal: context.signal, minIntervalMs: this.minIntervalMs }
        )
      } catch {
        continue // 单个快照失败不影响其余来源结果
      }
      if (page.status === 429) {
        this.coordinator.noteRateLimited(HOST, parseRetryAfter(page.headers['retry-after'] ?? null))
        throw new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
      }
      if (page.status !== 200 || !page.text) continue
      for (const canonical of extractInstagramPostUrlsFromHtml(page.text)) {
        if (seen.has(canonical)) continue
        const post = normalizeInstagramPostUrl(canonical)
        if (!post) continue
        seen.add(canonical)
        records.push(
          this.record(canonical, post.shortcode, post.postType, snap.timestamp, snap.original, true, replay)
        )
        if (records.length >= limit) return records
      }
    }

    return records
  }

  private record(
    canonicalUrl: string,
    shortcode: string,
    postType: 'post' | 'reel' | 'tv' | 'unknown',
    timestamp: string,
    original: string,
    viaProfileSnapshot: boolean,
    replayOverride?: string
  ): HistoricalDiscoveryRecord {
    const replay =
      replayOverride ?? `https://${HOST}/web/${timestamp}/${original}`
    return {
      sourceId: this.id,
      sourceKind: this.kind,
      sourceRecordKey: `wayback:${timestamp}:${canonicalUrl}`,
      observedAt: this.now(),
      sourcePageUrl: replay,
      canonicalPostUrl: canonicalUrl,
      shortcode,
      // 快照页链接只作为发现线索：不据此宣称帖子归属（可能混入推荐内容）
      publishedAtConfidence: 'unknown',
      postType,
      evidenceType: 'web_archive',
      sourcePermission: 'allowed_public_metadata',
      rawEvidence: {
        snapshotTimestamp: timestamp,
        originalUrl: original.slice(0, 300),
        via: viaProfileSnapshot ? 'profile_snapshot' : 'cdx'
      }
    }
  }
}
