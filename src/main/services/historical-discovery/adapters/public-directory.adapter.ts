import { createHash } from 'node:crypto'
import { HISTORICAL_LIMITS, type HistoricalDiscoveryRecord } from '@shared/historical'
import { HistoricalSourceError, isHistoricalSourceError } from '../errors'
import { HttpStatusError, defaultHttpText, parseRetryAfter, type HttpTextFn } from '../http'
import { HostRequestCoordinator } from '../host-coordinator'
import { checkPublicUrl } from '../source-policy'
import { extractInstagramPostUrlsFromHtml, normalizeInstagramPostUrl } from '../url-normalizer'
import type {
  AdapterStatus,
  HistoricalSearchContext,
  HistoricalSourceAdapter,
  HistoricalSourceCapabilities
} from './types'

/**
 * 公开第三方账号索引 / 粉丝档案页。
 *
 * 合规边界（比技术实现更重要）：
 * - 每个域名必须单独审核 ToS / robots / 数据许可；默认全部 pending。
 * - 只读取用户显式提供的那一个页面，不扩展为全站爬虫、不翻页、
 *   不登录、不绕过付费墙、不模拟浏览器指纹。
 * - robots 允许不等于版权许可：本适配器只产出元数据证据，mediaHints
 *   永远为空；权利状态在下载前另行裁决。
 */

export interface DirectorySitePolicy {
  host: string
  siteKind: 'directory' | 'fan_archive'
  reviewStatus: 'approved' | 'pending' | 'blocked'
  termsUrl?: string
  /** 保留字段：即使为 true，本适配器也只读取元数据，不抓取媒体字节 */
  mediaDownloadApproved: boolean
  note?: string
}

/** 已知候选站点：全部待审核，未审核前不允许自动读取 */
export const DEFAULT_DIRECTORY_POLICIES: readonly DirectorySitePolicy[] = [
  {
    host: 'storyviewerfree.com',
    siteKind: 'directory',
    reviewStatus: 'pending',
    mediaDownloadApproved: false,
    note: 'index_only_until_reviewed'
  },
  {
    host: 'igdatahub.com',
    siteKind: 'directory',
    reviewStatus: 'pending',
    mediaDownloadApproved: false,
    note: 'prefer_user_csv_until_reviewed'
  },
  {
    host: 'iulovey.tistory.com',
    siteKind: 'fan_archive',
    reviewStatus: 'pending',
    mediaDownloadApproved: false,
    note: 'fan_archive_until_reviewed'
  }
]

interface RobotsGroup {
  agents: string[]
  allow: string[]
  disallow: string[]
}

export interface RobotsRules {
  allow: string[]
  disallow: string[]
}

function escapeRegExp(ch: string): string {
  return /[.*+?^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch
}

function robotsPatternMatches(pattern: string, path: string): boolean {
  if (!pattern) return false
  let re = '^'
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '*') re += '.*'
    else if (ch === '$' && i === pattern.length - 1) re += '$'
    else re += escapeRegExp(ch)
  }
  try {
    return new RegExp(re).test(path)
  } catch {
    return true // 解析异常按“可能命中”处理（保守拒绝）
  }
}

/** 解析 robots.txt，选择与 UA 最匹配的组（无匹配组则视为全允许） */
export function parseRobotsTxt(text: string, userAgent = 'InstaDownloader'): RobotsRules {
  const groups: RobotsGroup[] = []
  let current: RobotsGroup | null = null
  let inRules = false

  const finish = (): void => {
    if (current && current.agents.length > 0) groups.push(current)
    current = null
    inRules = false
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) continue
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === 'user-agent') {
      if (!current || inRules) {
        finish()
        current = { agents: [], allow: [], disallow: [] }
      }
      current.agents.push(value.toLowerCase())
      continue
    }
    if (key !== 'allow' && key !== 'disallow') continue
    if (!current) {
      current = { agents: ['*'], allow: [], disallow: [] }
    }
    inRules = true
    if (key === 'allow') current.allow.push(value)
    else current.disallow.push(value)
  }
  finish()

  const ua = userAgent.toLowerCase()
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && ua.includes(a)))
  const wildcard = groups.filter((g) => g.agents.includes('*'))
  const chosen = specific.length > 0 ? specific : wildcard
  const rules: RobotsRules = { allow: [], disallow: [] }
  for (const g of chosen) {
    rules.allow.push(...g.allow)
    rules.disallow.push(...g.disallow)
  }
  return rules
}

export function isPathAllowedByRobots(path: string, rules: RobotsRules): boolean {
  let best: { allow: boolean; len: number } | null = null
  for (const p of rules.disallow) {
    if (p && robotsPatternMatches(p, path)) {
      const len = p.replace(/\*/g, '').length
      if (!best || len > best.len) best = { allow: false, len }
    }
  }
  for (const p of rules.allow) {
    if (p && robotsPatternMatches(p, path)) {
      const len = p.replace(/\*/g, '').length
      if (!best || len >= best.len) best = { allow: true, len }
    }
  }
  return best ? best.allow : true
}

function normalizeHost(h: string): string {
  return h.trim().toLowerCase().replace(/\.$/, '')
}

function mapError(e: unknown): HistoricalSourceError {
  if (e instanceof HttpStatusError) {
    if (e.status === 429) return new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
    return new HistoricalSourceError('HI_SOURCE_FAILED', `http_${e.status}`)
  }
  if (isHistoricalSourceError(e)) return e
  return new HistoricalSourceError('HI_NETWORK', 'network')
}

export class PublicDirectoryAdapter implements HistoricalSourceAdapter {
  readonly id = 'public-directory'
  readonly kind = 'public_directory' as const
  readonly displayName = 'Public directory page'
  readonly allowedHosts: readonly string[]

  private readonly policies: readonly DirectorySitePolicy[]
  private readonly http: HttpTextFn
  private readonly now: () => number
  private readonly minIntervalMs: number
  private readonly coordinator: HostRequestCoordinator
  private readonly robotsCache = new Map<string, RobotsRules | null>()

  constructor(
    opts: {
      policies?: readonly DirectorySitePolicy[]
      http?: HttpTextFn
      now?: () => number
      minIntervalMs?: number
      coordinator?: HostRequestCoordinator
    } = {}
  ) {
    this.policies = opts.policies ?? DEFAULT_DIRECTORY_POLICIES
    this.http = opts.http ?? defaultHttpText
    this.now = opts.now ?? Date.now
    this.minIntervalMs = opts.minIntervalMs ?? 1100
    this.coordinator =
      opts.coordinator ??
      new HostRequestCoordinator({ now: this.now, minIntervalMs: this.minIntervalMs })
    this.allowedHosts = this.policies.map((p) => normalizeHost(p.host))
  }

  getCapabilities(): HistoricalSourceCapabilities {
    return {
      supportsUsername: true,
      supportsUrl: true,
      supportsShortcode: false,
      supportsKeyword: false,
      supportsTimeRange: false,
      maxResults: HISTORICAL_LIMITS.maxDirectoryLinks
    }
  }

  getStatus(): AdapterStatus {
    const approved = this.policies.some((p) => p.reviewStatus === 'approved')
    return {
      enabled: approved,
      configured: true,
      status: approved ? 'ready' : 'review_required',
      permission: 'metadata_only',
      note: approved ? 'user_selected_page_only' : 'site_review_required'
    }
  }

  async discover(context: HistoricalSearchContext): Promise<HistoricalDiscoveryRecord[]> {
    if (!context.directoryUrl) {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'directory_url_required')
    }
    const checked = checkPublicUrl(context.directoryUrl, { allowAnyHost: true })
    if (!checked.ok) {
      throw new HistoricalSourceError(
        checked.reason === 'protocol' || checked.reason === 'host'
          ? 'HI_SOURCE_BLOCKED'
          : 'HI_INVALID_INPUT',
        `url_${checked.reason}`
      )
    }
    const host = normalizeHost(checked.hostname)
    const policy = this.policies.find((p) => normalizeHost(p.host) === host)
    if (!policy) throw new HistoricalSourceError('HI_SOURCE_BLOCKED', 'unreviewed_host')
    if (policy.reviewStatus !== 'approved') {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', `review_${policy.reviewStatus}`)
    }

    const pagePath = checked.url.pathname + checked.url.search
    const robots = await this.robotsFor(host, context.signal)
    if (robots && !isPathAllowedByRobots(pagePath, robots)) {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', 'robots_disallow')
    }

    let res
    try {
      res = await this.coordinator.run(
        host,
        () =>
          this.http(checked.url.toString(), {
            signal: context.signal,
            allowedHosts: [host],
            maxBytes: 2 * 1024 * 1024,
            headers: { Accept: 'text/html' }
          }),
        { signal: context.signal, minIntervalMs: this.minIntervalMs }
      )
    } catch (e) {
      throw mapError(e)
    }
    if (res.status === 429) {
      this.coordinator.noteRateLimited(host, parseRetryAfter(res.headers['retry-after'] ?? null))
      throw new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
    }
    if (res.status < 200 || res.status >= 300) {
      throw new HistoricalSourceError('HI_SOURCE_FAILED', `http_${res.status}`)
    }

    const canonicalUrls = extractInstagramPostUrlsFromHtml(res.text).slice(
      0,
      HISTORICAL_LIMITS.maxDirectoryLinks
    )
    const limit = Math.max(1, Math.min(context.limit || canonicalUrls.length, HISTORICAL_LIMITS.maxDirectoryLinks))
    const pageDigest = createHash('sha1').update(checked.url.toString()).digest('hex').slice(0, 16)

    return canonicalUrls.slice(0, limit).map((canonical) => {
      const post = normalizeInstagramPostUrl(canonical)!
      return {
        sourceId: this.id,
        sourceKind: this.kind,
        sourceRecordKey: `dir:${pageDigest}:${canonical}`,
        observedAt: this.now(),
        sourcePageUrl: checked.url.toString(),
        canonicalPostUrl: canonical,
        shortcode: post.shortcode,
        postType: post.postType,
        publishedAtConfidence: 'unknown',
        evidenceType: policy.siteKind === 'fan_archive' ? 'fan_archive' : 'directory_record',
        sourcePermission: 'allowed_public_metadata',
        rawEvidence: {
          siteHost: host,
          pageUrl: checked.url.toString().slice(0, 300),
          termsUrl: policy.termsUrl ?? null,
          reviewStatus: policy.reviewStatus,
          parserVersion: 1
        }
      } satisfies HistoricalDiscoveryRecord
    })
  }

  private async robotsFor(host: string, signal?: AbortSignal): Promise<RobotsRules | null> {
    if (this.robotsCache.has(host)) return this.robotsCache.get(host) ?? null
    const url = `https://${host}/robots.txt`
    let res
    try {
      res = await this.coordinator.run(
        host,
        () =>
          this.http(url, {
            signal,
            allowedHosts: [host],
            maxBytes: 128 * 1024,
            headers: { Accept: 'text/plain' }
          }),
        { signal, minIntervalMs: this.minIntervalMs }
      )
    } catch (e) {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', 'robots_unavailable')
    }
    if (res.status === 404) {
      this.robotsCache.set(host, null)
      return null
    }
    if (res.status === 429) {
      this.coordinator.noteRateLimited(host, parseRetryAfter(res.headers['retry-after'] ?? null))
      throw new HistoricalSourceError('HI_SOURCE_RATE_LIMITED', 'rate_limited')
    }
    if (res.status === 401 || res.status === 403) {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', 'robots_restricted')
    }
    if (res.status < 200 || res.status >= 300) {
      throw new HistoricalSourceError('HI_SOURCE_BLOCKED', `robots_http_${res.status}`)
    }
    const rules = parseRobotsTxt(res.text)
    this.robotsCache.set(host, rules)
    return rules
  }
}
