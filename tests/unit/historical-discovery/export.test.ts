import { describe, expect, it } from 'vitest'
import { openDatabase } from '../../../src/main/db/database'
import { HistoricalRepos } from '../../../src/main/db/historical-repos'
import {
  buildRunExport,
  escapeCsvCell,
  toCsv
} from '../../../src/main/services/historical-discovery/export-service'
import { buildHistoricalTarget } from '../../../src/main/services/historical-discovery/url-normalizer'

/**
 * 导出：CSV 公式注入防护、JSON 结构完整、来源/资产关联不丢失。
 */

describe('导出', () => {
  it('CSV 单元格：公式前缀转义与引号规范', () => {
    expect(escapeCsvCell('=1+1')).toBe("'=1+1")
    expect(escapeCsvCell('+cmd')).toBe("'+cmd")
    expect(escapeCsvCell('@sum')).toBe("'@sum")
    expect(escapeCsvCell('-2')).toBe("'-2")
    expect(escapeCsvCell('a,b')).toBe('"a,b"')
    expect(escapeCsvCell('a"b')).toBe('"a""b"')
    expect(escapeCsvCell('plain')).toBe('plain')
    expect(escapeCsvCell(null)).toBe('')
  })

  it('运行报告包含候选、证据与资产', () => {
    const db = openDatabase(':memory:')
    const repos = new HistoricalRepos(db, { now: (() => {
      let t = 1
      return () => t++
    })() })
    const target = buildHistoricalTarget({ username: 'dlwlrma', displayName: 'IU' })!
    repos.ensureSource({
      sourceKey: 'manual-import',
      kind: 'manual_import',
      displayName: 'Manual import',
      permissionStatus: 'allowed_public_metadata',
      enabled: true
    })
    const run = repos.createRun({
      targetKey: target.targetKey,
      username: target.username,
      status: 'COMPLETED',
      queryOptions: { kind: 'manual_import', displayName: 'IU' }
    })
    const candidate = repos.insertCandidate({
      targetKey: target.targetKey,
      shortcode: 'AAA',
      canonicalPostUrl: 'https://www.instagram.com/p/AAA/',
      claimedAuthor: 'dlwlrma',
      postType: 'post'
    })
    const evidence = repos.addEvidence({
      candidateId: candidate.id,
      runId: run.id,
      sourceId: 'manual-import',
      sourceRecordKey: 'row:1',
      evidenceType: 'user_import',
      claimedAuthor: 'dlwlrma',
      sourcePageUrl: 'https://example.org/index',
      canonicalUrl: 'https://www.instagram.com/p/AAA/',
      observedAt: 10
    })
    repos.upsertAsset({
      candidateId: candidate.id,
      evidenceId: evidence.id,
      mediaIndex: 0,
      mediaType: 'image',
      publicAssetUrl: 'https://cdn.example/a.jpg',
      rightsStatus: 'explicit_license'
    })
    repos.setIdentityStatus(candidate.id, 'verified_official_post')
    repos.updateRunCandidateCount(run.id)

    const payload = buildRunExport(repos, run.id, 12345)!
    expect(payload.run.id).toBe(run.id)
    expect(payload.target).toMatchObject({ username: 'dlwlrma', displayName: 'IU' })
    expect(payload.candidates).toHaveLength(1)
    expect(payload.candidates[0]).toMatchObject({
      shortcode: 'AAA',
      identityStatus: 'verified_official_post',
      evidenceCount: 1,
      assetCount: 1
    })
    expect(payload.candidates[0].evidence[0]).toMatchObject({
      sourceDisplayName: 'Manual import',
      evidenceType: 'user_import',
      canonicalUrl: 'https://www.instagram.com/p/AAA/'
    })
    expect(payload.candidates[0].assets[0]).toMatchObject({
      publicAssetUrl: 'https://cdn.example/a.jpg',
      rightsStatus: 'explicit_license'
    })

    const csv = toCsv(payload)
    expect(csv.split('\r\n')[0]).toContain('shortcode')
    expect(csv).toContain('AAA,https://www.instagram.com/p/AAA/,post,verified_official_post')
    expect(JSON.stringify(payload)).not.toContain('token')
    db.close()
  })
})
