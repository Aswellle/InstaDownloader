import { describe, expect, it } from 'vitest'
import { openDatabase } from '../../../src/main/db/database'
import { HistoricalRepos } from '../../../src/main/db/historical-repos'
import { buildHistoricalTarget } from '../../../src/main/services/historical-discovery/url-normalizer'
import {
  BraveSearchAdapter,
  type JsonRequestFn
} from '../../../src/main/services/historical-discovery/adapters/search-api.adapter'
import { WaybackAdapter } from '../../../src/main/services/historical-discovery/adapters/wayback.adapter'
import {
  PublicDirectoryAdapter,
  isPathAllowedByRobots,
  parseRobotsTxt,
  type DirectorySitePolicy
} from '../../../src/main/services/historical-discovery/adapters/public-directory.adapter'
import { HistoricalSourceRegistry } from '../../../src/main/services/historical-discovery/source-registry'
import { HttpStatusError, type HttpTextFn } from '../../../src/main/services/historical-discovery/http'

/**
 * 来源适配器：全部注入假 HTTP / 假搜索请求，不访问真实站点。
 * 重点覆盖“发现线索”边界：不因 snippet 升级归属、不读取目录页媒体、
 * robots 拒绝即停止、Wayback 快照时间不当作发布时间。
 */

const target = buildHistoricalTarget({ username: 'dlwlrma', displayName: 'IU' })!

describe('Brave Search 适配器', () => {
  const searchResults = {
    web: {
      results: [
        { title: 'A', url: 'https://www.instagram.com/p/AAA/', description: 'AAA snippet' },
        { title: 'B', url: 'https://www.instagram.com/reel/BBB/', description: 'BBB snippet' },
        { title: 'other', url: 'https://example.org/not-instagram' },
        { title: 'dup', url: 'https://www.instagram.com/p/AAA/?igsh=1' }
      ]
    }
  }

  it('未配置 Key：状态 not_configured，discover 明确报错', async () => {
    const adapter = new BraveSearchAdapter({
      apiKey: () => null,
      request: async () => searchResults,
      minIntervalMs: 0
    })
    expect(adapter.getStatus()).toMatchObject({ configured: false, status: 'not_configured' })
    await expect(adapter.discover({ target, limit: 20 })).rejects.toMatchObject({
      code: 'HI_SOURCE_NOT_CONFIGURED'
    })
  })

  it('只保留 IG 帖子链接并去重；结果不构成归属证明', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const request: JsonRequestFn = async (url, headers) => {
      calls.push({ url, headers })
      return searchResults
    }
    const adapter = new BraveSearchAdapter({
      apiKey: () => 'test-key',
      request,
      now: () => 1000,
      minIntervalMs: 0
    })
    const out = await adapter.discover({ target, limit: 50 })
    expect(out.map((r) => r.shortcode)).toEqual(['AAA', 'BBB'])
    expect(out[0]).toMatchObject({
      sourceId: 'brave-search',
      sourceKind: 'search_api',
      evidenceType: 'search_result',
      sourcePermission: 'allowed_public_metadata',
      observedAt: 1000,
      publishedAtConfidence: 'unknown'
    })
    expect(out[0].claimedAuthor).toBeUndefined()
    expect(out[0].rawEvidence).toMatchObject({ provider: 'brave', title: 'A' })
    expect(calls[0].headers['X-Subscription-Token']).toBe('test-key')
    expect(calls.length).toBeGreaterThan(1)
    expect(calls.length).toBeLessThanOrEqual(6)
  })

  it('HTTP 状态映射：401 未配置、429 限流、5xx 失败', async () => {
    const make = (err: unknown): BraveSearchAdapter =>
      new BraveSearchAdapter({
        apiKey: () => 'k',
        request: async () => {
          throw err
        },
        minIntervalMs: 0
      })
    await expect(make(new HttpStatusError(401)).discover({ target, limit: 5 })).rejects.toMatchObject({
      code: 'HI_SOURCE_NOT_CONFIGURED'
    })
    await expect(make(new HttpStatusError(429)).discover({ target, limit: 5 })).rejects.toMatchObject({
      code: 'HI_SOURCE_RATE_LIMITED'
    })
    await expect(make(new HttpStatusError(500)).discover({ target, limit: 5 })).rejects.toMatchObject({
      code: 'HI_SOURCE_FAILED'
    })
  })
})

describe('Wayback 适配器', () => {
  it('从 CDX 与主页快照发现候选，不把快照时间当发布时间', async () => {
    const cdx = [
      ['timestamp', 'original', 'mimetype', 'statuscode'],
      ['20200101000000', 'https://www.instagram.com/dlwlrma/', 'text/html', '200'],
      ['20210101000000', 'https://www.instagram.com/dlwlrma/', 'text/html', '200'],
      ['20220101000000', 'https://www.instagram.com/tv/CCC/', 'text/html', '200']
    ]
    const fetched: string[] = []
    const http: HttpTextFn = async (url) => {
      fetched.push(url)
      if (url.includes('/cdx/')) {
        return { status: 200, headers: {}, text: JSON.stringify(cdx) }
      }
      if (url.includes('20210101000000id_')) {
        return {
          status: 200,
          headers: {},
          text: [
            '<a href="/p/AAA/">A</a>',
            '<a href="https://www.instagram.com/reel/BBB/">B</a>',
            '<a href="https://evil.example/p/ZZZ/">external</a>'
          ].join('\n')
        }
      }
      return { status: 200, headers: {}, text: '<html>no posts</html>' }
    }
    const adapter = new WaybackAdapter({ http, now: () => 2000, minIntervalMs: 0 })
    const out = await adapter.discover({ target, limit: 20 })
    expect(out.map((r) => r.shortcode).sort()).toEqual(['AAA', 'BBB', 'CCC'])
    expect(out.every((r) => r.publishedAt === undefined)).toBe(true)
    expect(out.every((r) => r.claimedAuthor === undefined)).toBe(true)
    expect(out.every((r) => r.evidenceType === 'web_archive')).toBe(true)
    expect(out.find((r) => r.shortcode === 'AAA')!.rawEvidence).toMatchObject({
      via: 'profile_snapshot',
      snapshotTimestamp: '20210101000000'
    })
    expect(out.find((r) => r.shortcode === 'CCC')!.rawEvidence).toMatchObject({ via: 'cdx' })
    expect(out.every((r) => r.sourcePageUrl.startsWith('https://web.archive.org/web/'))).toBe(true)
    expect(fetched.filter((u) => u.includes('id_')).length).toBe(2)
  })

  it('CDX 返回非 JSON 时给出 parse_changed，不猜测结构', async () => {
    const http: HttpTextFn = async () => ({ status: 200, headers: {}, text: '<html>' })
    const adapter = new WaybackAdapter({ http, minIntervalMs: 0 })
    await expect(adapter.discover({ target, limit: 5 })).rejects.toMatchObject({
      code: 'HI_SOURCE_PARSE_CHANGED'
    })
  })
})

describe('公开目录适配器', () => {
  const policy: DirectorySitePolicy = {
    host: 'fan.example',
    siteKind: 'fan_archive',
    reviewStatus: 'approved',
    termsUrl: 'https://fan.example/terms',
    mediaDownloadApproved: false
  }

  const robots = 'User-agent: *\nDisallow: /private\nAllow: /private/public\n'

  function makeHttp(overrides?: { robots?: string; page?: string; onPage?: () => void }): HttpTextFn {
    return async (url) => {
      if (url.endsWith('/robots.txt')) {
        return { status: 200, headers: {}, text: overrides?.robots ?? robots }
      }
      overrides?.onPage?.()
      return {
        status: 200,
        headers: {},
        text:
          overrides?.page ??
          '<a href="https://www.instagram.com/p/AAA/">A</a><a href="/reel/BBB/">B</a>'
      }
    }
  }

  it('审核通过的粉丝档案页只产出元数据记录', async () => {
    const adapter = new PublicDirectoryAdapter({
      policies: [policy],
      http: makeHttp(),
      now: () => 3000,
      minIntervalMs: 0
    })
    expect(adapter.getStatus()).toMatchObject({ enabled: true, status: 'ready' })
    const out = await adapter.discover({
      target,
      directoryUrl: 'https://fan.example/archive/dlwlrma',
      limit: 10
    })
    expect(out.map((r) => r.shortcode)).toEqual(['AAA', 'BBB'])
    expect(out[0]).toMatchObject({
      sourceId: 'public-directory',
      evidenceType: 'fan_archive',
      sourcePermission: 'allowed_public_metadata'
    })
    expect(out[0].claimedAuthor).toBeUndefined()
    expect(out[0].mediaHints).toBeUndefined()
  })

  it('robots 禁止的路径不发起页面请求；待审核站点直接拒绝', async () => {
    let pageFetched = false
    const adapter = new PublicDirectoryAdapter({
      policies: [policy],
      http: makeHttp({ onPage: () => (pageFetched = true) }),
      minIntervalMs: 0
    })
    await expect(
      adapter.discover({
        target,
        directoryUrl: 'https://fan.example/private/archive',
        limit: 10
      })
    ).rejects.toMatchObject({ code: 'HI_SOURCE_BLOCKED' })
    expect(pageFetched).toBe(false)

    const pending = new PublicDirectoryAdapter({
      policies: [{ ...policy, reviewStatus: 'pending' }],
      http: makeHttp(),
      minIntervalMs: 0
    })
    expect(pending.getStatus()).toMatchObject({ enabled: false, status: 'review_required' })
    await expect(
      pending.discover({
        target,
        directoryUrl: 'https://fan.example/archive/dlwlrma',
        limit: 10
      })
    ).rejects.toMatchObject({ code: 'HI_SOURCE_BLOCKED' })
  })

  it('未审核域名与 http 页面都拒绝', async () => {
    const adapter = new PublicDirectoryAdapter({
      policies: [policy],
      http: makeHttp(),
      minIntervalMs: 0
    })
    await expect(
      adapter.discover({ target, directoryUrl: 'https://other.example/a', limit: 10 })
    ).rejects.toMatchObject({ code: 'HI_SOURCE_BLOCKED' })
    await expect(
      adapter.discover({ target, directoryUrl: 'http://fan.example/a', limit: 10 })
    ).rejects.toMatchObject({ code: 'HI_SOURCE_BLOCKED' })
  })

  it('robots 解析：最长匹配、Allow 优先', () => {
    const rules = parseRobotsTxt(robots, 'InstaDownloader-HistoricalDiscovery/1.0')
    expect(isPathAllowedByRobots('/private/x', rules)).toBe(false)
    expect(isPathAllowedByRobots('/private/public/x', rules)).toBe(true)
    expect(isPathAllowedByRobots('/other', rules)).toBe(true)
  })
})

describe('来源注册表', () => {
  it('状态随 Key 配置变化，seed 幂等写入来源行', () => {
    const db = openDatabase(':memory:')
    const repos = new HistoricalRepos(db)
    const registry = new HistoricalSourceRegistry({ searchApiKey: () => null, minIntervalMs: 0 })
    const views = registry.list()
    expect(views.map((v) => v.id)).toEqual([
      'manual-import',
      'brave-search',
      'public-directory',
      'wayback'
    ])
    expect(views.find((v) => v.id === 'brave-search')).toMatchObject({
      status: 'not_configured',
      configured: false
    })
    expect(views.find((v) => v.id === 'public-directory')).toMatchObject({
      status: 'review_required',
      enabled: false
    })
    expect(views.find((v) => v.id === 'wayback')).toMatchObject({ status: 'ready' })

    registry.seed(repos)
    registry.seed(repos)
    expect(repos.listSources()).toHaveLength(4)
    expect(repos.getSourceByKey('manual-import')).toMatchObject({ enabled: 1 })
    db.close()

    const withKey = new HistoricalSourceRegistry({ searchApiKey: () => 'k', minIntervalMs: 0 })
    expect(withKey.list().find((v) => v.id === 'brave-search')).toMatchObject({
      status: 'ready',
      configured: true
    })
  })
})
