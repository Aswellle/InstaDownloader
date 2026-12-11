import { describe, expect, it } from 'vitest'
import {
  sanitizeAssetIds,
  sanitizeCandidateQuery,
  sanitizeImportTextInput,
  sanitizeSearchKey,
  sanitizeStartInput,
  sanitizeTargetInput
} from '../../src/main/services/historical-discovery/validate'

/**
 * IPC 信任边界：长度、枚举、数组大小与密钥格式都在主进程收紧。
 */

describe('historical 入参校验', () => {
  it('目标与启动参数', () => {
    expect(sanitizeTargetInput({ username: '@dlwlrma' })).toMatchObject({ username: '@dlwlrma' })
    expect(() => sanitizeTargetInput({ username: 'not a user' })).toThrow()

    const start = sanitizeStartInput({
      username: 'dlwlrma',
      sources: ['wayback', 'wayback', 'brave-search', 42],
      limit: 9999,
      aliases: Array.from({ length: 20 }, (_, i) => `a${i}`)
    })
    expect(start.sources).toEqual(['wayback', 'brave-search'])
    expect(start.limit).toBe(200)
    expect(start.aliases).toHaveLength(10)
    expect(() => sanitizeStartInput({ username: 'u', sources: [] })).toThrow()
    expect(() =>
      sanitizeStartInput({ username: 'u', sources: ['wayback'], directoryUrl: 'x'.repeat(3000) })
    ).toThrow()
  })

  it('文本导入：空内容与超限拒绝', () => {
    expect(() => sanitizeImportTextInput({ username: 'u', text: '   ' })).toThrow()
    expect(() =>
      sanitizeImportTextInput({ username: 'u', text: 'x'.repeat(300 * 1024) })
    ).toThrow()
    const ok = sanitizeImportTextInput({
      username: 'dlwlrma',
      text: 'https://www.instagram.com/p/AAA/'
    })
    expect(ok).toMatchObject({ username: 'dlwlrma' })
  })

  it('资产 ID 去重限量；查询过滤未知归属状态', () => {
    expect(sanitizeAssetIds(['a', 'a', 'b', 1])).toEqual(['a', 'b'])
    expect(() => sanitizeAssetIds('a')).toThrow()
    const query = sanitizeCandidateQuery({
      targetKey: 'ig:dlwlrma',
      identityStatus: ['verified_official_post', 'bogus'],
      limit: 9999,
      offset: -5
    })
    expect(query.identityStatus).toEqual(['verified_official_post'])
    expect(query.limit).toBe(200)
    expect(query.offset).toBe(0)
  })

  it('搜索 Key：空白/控制字符拒绝，空值表示清除', () => {
    expect(sanitizeSearchKey(null)).toBeNull()
    expect(sanitizeSearchKey('   ')).toBeNull()
    expect(sanitizeSearchKey('BSA-valid-key-123')).toBe('BSA-valid-key-123')
    expect(() => sanitizeSearchKey('key with space')).toThrow()
    expect(() => sanitizeSearchKey('short')).toThrow()
    expect(() => sanitizeSearchKey('bad\nkey-123456')).toThrow()
  })
})
