import { describe, expect, it } from 'vitest'
import {
  buildHistoricalTarget,
  normalizeInstagramPostUrl,
  normalizeUsername,
  parsePublishedAt
} from '../../../src/main/services/historical-discovery/url-normalizer'
import {
  detectImportFormat,
  parseCsv,
  parseManualImport
} from '../../../src/main/services/historical-discovery/manual-import'

/**
 * 人工导入与 URL 规范化：只接受官方帖子链接形态，拒绝任意域名/http/
 * userinfo；CSV 处理 BOM、引号、换行与中文；所有错误按行返回。
 */

const ctx = { fileName: 'fixture.csv', sha256: 'abc123', observedAt: 1_700_000_000_000 }

describe('URL / 用户名规范化', () => {
  it('接受 p / reel / tv 的官方 HTTPS 链接并规范化', () => {
    expect(normalizeInstagramPostUrl('https://www.instagram.com/p/AbC_12/')).toEqual({
      canonicalUrl: 'https://www.instagram.com/p/AbC_12/',
      shortcode: 'AbC_12',
      postType: 'post'
    })
    expect(normalizeInstagramPostUrl('https://instagram.com/reel/XyZ-9/?igsh=1')!.postType).toBe('reel')
    expect(normalizeInstagramPostUrl('https://m.instagram.com/tv/Tv123/')!.canonicalUrl).toBe(
      'https://www.instagram.com/tv/Tv123/'
    )
  })

  it('拒绝 http、任意域名、额外路径、userinfo、非标准端口', () => {
    for (const bad of [
      'http://www.instagram.com/p/ABC/',
      'https://evil.example/p/ABC/',
      'https://www.instagram.com.evil.example/p/ABC/',
      'https://www.instagram.com/p/ABC/embed/',
      'https://www.instagram.com/p/ABC/extra',
      'https://user:not-a-real-secret@www.instagram.com/p/ABC/',
      'https://www.instagram.com:8443/p/ABC/',
      'https://www.instagram.com/p/%2e%2e/',
      'javascript:alert(1)',
      ''
    ]) {
      expect(normalizeInstagramPostUrl(bad), bad).toBeNull()
    }
  })

  it('用户名归一与目标配置（别名去重、排除主名）', () => {
    expect(normalizeUsername('@IU_Official')).toBe('iu_official')
    expect(normalizeUsername('.bad')).toBeNull()
    expect(normalizeUsername('a..b')).toBeNull()
    const t = buildHistoricalTarget({
      username: '@dlwlrma',
      displayName: 'IU',
      aliases: ['DLWLRMA', 'iu', 'iu']
    })!
    expect(t.targetKey).toBe('ig:dlwlrma')
    expect(t.aliases).toEqual(['iu'])
    expect(t.profileUrl).toBe('https://www.instagram.com/dlwlrma/')
  })

  it('时间：秒/毫秒/ISO/年月，未知不猜具体日', () => {
    expect(parsePublishedAt(1_700_000_000)).toEqual({ ms: 1_700_000_000_000, confidence: 'exact' })
    expect(parsePublishedAt(1_700_000_000_000)).toEqual({ ms: 1_700_000_000_000, confidence: 'exact' })
    expect(parsePublishedAt('2020-05')!.confidence).toBe('approximate')
    expect(parsePublishedAt('2020-05-01T00:00:00Z')).toEqual({
      ms: Date.UTC(2020, 4, 1),
      confidence: 'exact'
    })
    expect(parsePublishedAt('not a date')).toBeNull()
    expect(parsePublishedAt('1999')).toBeNull()
  })
})

describe('CSV 解析与导入', () => {
  it('RFC4180：BOM、引号内逗号/换行、双引号转义', () => {
    const text = '﻿url,caption\r\n"https://www.instagram.com/p/A/","one, two"\r\n,,"line1\nline2"'
    const rows = parseCsv(text)
    expect(rows[0]).toEqual(['url', 'caption'])
    expect(rows[1]).toEqual(['https://www.instagram.com/p/A/', 'one, two'])
    expect(rows[2][2]).toBe('line1\nline2')
  })

  it('表头同义词映射、中文 caption、时间与权利声明', () => {
    const text = [
      'permalink,owner,caption,published_at,media_url,rights,license_url',
      'https://www.instagram.com/p/AAA/,@dlwlrma,"演唱会, 第一张",1700000000,https://cdn.example/a.jpg,explicit_license,https://example.org/license'
    ].join('\n')
    const out = parseManualImport({ text, ...ctx, format: 'csv' })
    expect(out.invalid).toBe(0)
    expect(out.records).toHaveLength(1)
    const r = out.records[0]
    expect(r.shortcode).toBe('AAA')
    expect(r.claimedAuthor).toBe('dlwlrma')
    expect(r.caption).toBe('演唱会, 第一张')
    expect(r.publishedAt).toBe(1_700_000_000_000)
    expect(r.publishedAtConfidence).toBe('exact')
    expect(r.mediaHints).toHaveLength(1)
    expect(r.mediaHints![0].publicAssetUrl).toBe('https://cdn.example/a.jpg')
    expect(r.mediaHints![0].rightsStatus).toBe('explicit_license')
    expect(r.sourceRecordKey).toBe('abc123:2')
  })

  it('无效 URL 按行报错，不阻断其他行；重复候选计数但证据保留', () => {
    const text = [
      'url,username',
      'https://evil.example/p/A/,x',
      'https://www.instagram.com/p/AAA/,dlwlrma',
      'https://www.instagram.com/reel/AAA/,dlwlrma'
    ].join('\n')
    const out = parseManualImport({ text, ...ctx, format: 'csv' })
    expect(out.total).toBe(3)
    expect(out.invalid).toBe(1)
    expect(out.errors[0]).toMatchObject({ line: 2, code: 'invalid_url' })
    // 不同帖子类型、相同 shortcode：候选键仍是 shortcode
    expect(out.records).toHaveLength(2)
    expect(out.duplicates).toBe(1)
  })

  it('多列 CSV 缺少可识别表头时明确报错', () => {
    const out = parseManualImport({
      text: 'https://www.instagram.com/p/A/,x,y\nhttps://www.instagram.com/p/B/,z,w',
      ...ctx,
      format: 'csv'
    })
    expect(out.errors[0]).toMatchObject({ line: 1, code: 'invalid_field' })
  })

  it('caption 截断且不安全媒体 URL 拒绝整行', () => {
    const text = [
      'url,caption,media_url',
      `https://www.instagram.com/p/AAA/,"${'x'.repeat(3000)}",javascript:alert(1)`
    ].join('\n')
    const out = parseManualImport({ text, ...ctx, format: 'csv' })
    expect(out.records).toHaveLength(0)
    expect(out.errors[0]).toMatchObject({ line: 2, code: 'invalid_field' })
  })
})

describe('TXT / JSON / 粘贴', () => {
  it('TXT 每行 URL 或裸 shortcode；坏行报错', () => {
    const text = [
      '# comment',
      'https://www.instagram.com/p/AAA/',
      'BBB_12',
      'https://evil.example/p/C/',
      ''
    ].join('\n')
    const out = parseManualImport({ text, ...ctx, format: 'txt' })
    expect(out.total).toBe(3)
    expect(out.records.map((r) => r.shortcode)).toEqual(['AAA', 'BBB_12'])
    expect(out.errors[0]).toMatchObject({ line: 4, code: 'invalid_url' })
  })

  it('JSON 规范格式：source、media、fan_archive', () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      records: [
        {
          shortcode: 'JSON1',
          postUrl: 'https://www.instagram.com/p/JSON1/',
          claimedAuthor: 'dlwlrma',
          caption: 'hi',
          publishedAt: null,
          publishedAtConfidence: 'unknown',
          rightsStatus: 'owner_authorized',
          source: {
            kind: 'fan_archive',
            name: 'Fixture archive',
            pageUrl: 'https://fan.example/archive/1',
            observedAt: '2026-12-11T00:00:00Z'
          },
          media: [
            {
              publicAssetUrl: 'https://cdn.example/1.jpg',
              previewUrl: 'https://cdn.example/1-thumb.jpg',
              mediaType: 'image',
              rightsStatus: 'explicit_license',
              rightsBasisUrl: 'https://fan.example/license'
            }
          ]
        }
      ]
    })
    const out = parseManualImport({ text, ...ctx, format: 'json' })
    expect(out.invalid).toBe(0)
    const r = out.records[0]
    expect(r.evidenceType).toBe('fan_archive')
    expect(r.sourcePageUrl).toBe('https://fan.example/archive/1')
    expect(r.mediaHints).toHaveLength(1)
    expect(r.mediaHints![0].rightsStatus).toBe('explicit_license')
    expect(r.mediaHints![0].rightsBasisUrl).toBe('https://fan.example/license')
  })

  it('非法 JSON 返回稳定错误码', () => {
    const out = parseManualImport({ text: '{oops', ...ctx, format: 'json' })
    expect(out.errors[0]).toMatchObject({ line: 1, code: 'invalid_json' })
    expect(out.records).toHaveLength(0)
  })

  it('粘贴格式自适应：JSON / CSV / TXT', () => {
    expect(detectImportFormat(' [ {"url":"x"} ] ')).toBe('json')
    expect(detectImportFormat('url,username\nhttps://www.instagram.com/p/A/,x')).toBe('csv')
    expect(detectImportFormat('https://www.instagram.com/p/A/\nBBB')).toBe('txt')
  })
})
