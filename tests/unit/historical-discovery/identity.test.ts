import { describe, expect, it } from 'vitest'
import type { HistoricalEvidenceType } from '@shared/historical'
import { verifyIdentity } from '../../../src/main/services/historical-discovery/identity-verifier'
import { buildHistoricalTarget } from '../../../src/main/services/historical-discovery/url-normalizer'

/**
 * 归属裁决：结构化 owner 证据、二手来源、粉丝档案与明确不符分别落到
 * 离散状态；snippet/caption 不参与判断（本函数只读结构化作者字段）。
 */

const target = buildHistoricalTarget({ username: 'dlwlrma', aliases: ['iu'] })!

function ev(
  sourceId: string,
  evidenceType: HistoricalEvidenceType,
  claimedAuthor?: string | null
) {
  return { sourceId, evidenceType, claimedAuthor }
}

describe('verifyIdentity', () => {
  it('官方索引/目录记录明确 owner → verified；人工导入只是 probable', () => {
    expect(verifyIdentity([ev('manual-import', 'user_import', 'dlwlrma')], target)).toBe(
      'probable_official_post'
    )
    expect(verifyIdentity([ev('dir', 'directory_record', '@IU')], target)).toBe(
      'verified_official_post'
    )
  })

  it('搜索/快照/粉丝档案的同名声明只是 probable', () => {
    expect(verifyIdentity([ev('brave-search', 'search_result', 'dlwlrma')], target)).toBe(
      'probable_official_post'
    )
    expect(verifyIdentity([ev('wayback', 'web_archive', 'dlwlrma')], target)).toBe(
      'probable_official_post'
    )
    expect(verifyIdentity([ev('fan', 'fan_archive', 'dlwlrma')], target)).toBe(
      'probable_official_post'
    )
  })

  it('多个独立来源但无作者字段 → probable；单一来源 → unverified', () => {
    const two = verifyIdentity(
      [ev('brave-search', 'search_result'), ev('wayback', 'web_archive')],
      target
    )
    expect(two).toBe('probable_official_post')
    expect(verifyIdentity([ev('brave-search', 'search_result')], target)).toBe('unverified_candidate')
  })

  it('粉丝档案线索单独分组，不升级为官方原帖', () => {
    expect(verifyIdentity([ev('fan', 'fan_archive')], target)).toBe('fan_archive_reference')
    expect(verifyIdentity([ev('fan', 'fan_archive', 'fan_account')], target)).toBe(
      'fan_archive_reference'
    )
  })

  it('明确指向其他作者 → rejected；无作者来源不能掩盖明确否定', () => {
    expect(verifyIdentity([ev('manual-import', 'user_import', 'someone_else')], target)).toBe(
      'rejected_mismatch'
    )
    expect(
      verifyIdentity(
        [ev('manual-import', 'user_import', 'someone_else'), ev('wayback', 'web_archive')],
        target
      )
    ).toBe('rejected_mismatch')
  })

  it('目标作者与其他作者同时出现 → conflicted，不能被来源数量或结构化证据掩盖', () => {
    expect(
      verifyIdentity(
        [ev('manual-import', 'user_import', 'dlwlrma'), ev('manual-import', 'user_import', 'other')],
        target
      )
    ).toBe('conflicted')
    expect(
      verifyIdentity(
        [
          ev('dir', 'directory_record', 'dlwlrma'),
          ev('wayback', 'web_archive'),
          ev('wayback2', 'web_archive'),
          ev('brave-search', 'search_result', 'someone_else')
        ],
        target
      )
    ).toBe('conflicted')
  })
})
