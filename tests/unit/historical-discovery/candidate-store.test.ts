import { describe, expect, it } from 'vitest'
import { openDatabase } from '../../../src/main/db/database'
import { HistoricalRepos } from '../../../src/main/db/historical-repos'
import { mergeDiscoveryRecords } from '../../../src/main/services/historical-discovery/candidate-store'
import { buildHistoricalTarget } from '../../../src/main/services/historical-discovery/url-normalizer'
import type { HistoricalDiscoveryRecord } from '@shared/historical'

/**
 * 合并规则：同 shortcode 合并候选但保留所有来源证据；重复导入幂等；
 * 媒体资产按 (候选, 证据, mediaIndex) 去重；归属基于全部证据重算。
 */

const target = buildHistoricalTarget({ username: 'dlwlrma' })!

function record(over: Partial<HistoricalDiscoveryRecord> & { sourceRecordKey: string }): HistoricalDiscoveryRecord {
  const shortcode = over.shortcode ?? 'AAA'
  return {
    sourceId: 'manual-import',
    sourceKind: 'manual_import',
    observedAt: 1000,
    sourcePageUrl: `https://www.instagram.com/p/${shortcode}/`,
    canonicalPostUrl: `https://www.instagram.com/p/${shortcode}/`,
    shortcode,
    publishedAtConfidence: 'unknown',
    evidenceType: 'user_import',
    sourcePermission: 'allowed_public_metadata',
    rawEvidence: {},
    ...over
  }
}

describe('mergeDiscoveryRecords', () => {
  it('合并候选、保留多来源证据、资产去重、重算归属', () => {
    const db = openDatabase(':memory:')
    const repos = new HistoricalRepos(db)
    const run = repos.createRun({ targetKey: target.targetKey, username: target.username })

    const records: HistoricalDiscoveryRecord[] = [
      record({
        sourceRecordKey: 'import:1',
        claimedAuthor: 'dlwlrma',
        mediaHints: [
          {
            mediaIndex: 0,
            mediaType: 'image',
            publicAssetUrl: 'https://cdn.example/a.jpg',
            sourcePageUrl: 'https://example.org/index',
            sourcePermission: 'allowed_public_metadata',
            rightsStatus: 'explicit_license',
            rightsBasisUrl: 'https://example.org/license'
          }
        ]
      }),
      record({
        sourceId: 'wayback',
        sourceKind: 'web_archive',
        evidenceType: 'web_archive',
        sourceRecordKey: 'cdx:1'
      }),
      record({
        shortcode: 'FAN1',
        sourceId: 'public-directory',
        sourceKind: 'public_directory',
        evidenceType: 'fan_archive',
        sourceRecordKey: 'dir:1'
      }),
      record({
        shortcode: 'BAD1',
        sourceRecordKey: 'import:2',
        claimedAuthor: 'someone_else'
      })
    ]

    const result = mergeDiscoveryRecords({ repos, target, runId: run.id }, records)
    expect(result.candidateIds).toHaveLength(3)
    expect(result.evidenceAdded).toBe(4)
    expect(result.assetsTouched).toBe(1)

    const aaa = repos.findCandidate(target.targetKey, 'AAA', null)!
    expect(repos.listEvidence(aaa.id)).toHaveLength(2)
    expect(aaa.identity_status).toBe('verified_official_post')
    expect(repos.getCandidate(aaa.id)!.claimed_author).toBe('dlwlrma')
    expect(repos.listAssets(aaa.id)).toHaveLength(1)
    expect(repos.listAssets(aaa.id)[0]).toMatchObject({
      asset_status: 'reference_only',
      rights_status: 'explicit_license',
      source_host: 'cdn.example'
    })

    const fan = repos.findCandidate(target.targetKey, 'FAN1', null)!
    expect(fan.identity_status).toBe('fan_archive_reference')
    const bad = repos.findCandidate(target.targetKey, 'BAD1', null)!
    expect(bad.identity_status).toBe('rejected_mismatch')

    // 同一来源记录重复合并：证据不重复
    mergeDiscoveryRecords({ repos, target, runId: run.id }, records)
    expect(repos.listEvidence(aaa.id)).toHaveLength(2)
    expect(repos.listAssets(aaa.id)).toHaveLength(1)

    expect(repos.updateRunCandidateCount(run.id)).toBe(3)
    db.close()
  })

  it('无 shortcode / URL 的记录被忽略，不产生空候选', () => {
    const db = openDatabase(':memory:')
    const repos = new HistoricalRepos(db)
    const run = repos.createRun({ targetKey: target.targetKey, username: target.username })
    const result = mergeDiscoveryRecords({ repos, target, runId: run.id }, [
      {
        ...record({ sourceRecordKey: 'x' }),
        shortcode: undefined,
        canonicalPostUrl: undefined
      }
    ])
    expect(result.candidateIds).toHaveLength(0)
    expect(repos.listCandidates({ targetKey: target.targetKey }).total).toBe(0)
    db.close()
  })
})
