import { describe, expect, it } from 'vitest'
import {
  MAX_SESSION_LENGTH,
  sanitizeSessionValue,
  sanitizeSettingsPatch
} from '../../src/main/services/settings-validate'

describe('sanitizeSettingsPatch', () => {
  it('合法 patch 完整保留', () => {
    const patch = {
      downloadDir: 'D:\\Pictures\\InstaVault',
      concurrency: 4,
      autoClipboard: true,
      warnAccountUse: false,
      autoCacheImages: true,
      theme: 'dark'
    }
    expect(sanitizeSettingsPatch(patch)).toEqual(patch)
  })

  it('非对象与空对象归一为空', () => {
    expect(sanitizeSettingsPatch(null)).toEqual({})
    expect(sanitizeSettingsPatch('x')).toEqual({})
    expect(sanitizeSettingsPatch({})).toEqual({})
  })

  it('丢弃非白名单键', () => {
    expect(sanitizeSettingsPatch({ evil: true, autoClipboard: false })).toEqual({ autoClipboard: false })
  })

  it.each([
    ['concurrency 越界', { concurrency: 99 }],
    ['concurrency 非整数', { concurrency: 2.5 }],
    ['theme 非法值', { theme: 123 }],
    ['downloadDir 空串', { downloadDir: '' }],
    ['downloadDir 超长', { downloadDir: 'D:' + String.fromCharCode(92) + 'a'.repeat(600) }],
    ['downloadDir 相对路径', { downloadDir: 'Pictures/InstaVault' }],
    ['downloadDir UNC', { downloadDir: '\\\\server\\share' }],
    ['布尔字段为字符串', { autoClipboard: 'true' }]
  ])('丢弃：%s', (_name, patch) => {
    expect(sanitizeSettingsPatch(patch)).toEqual({})
  })
})

describe('sanitizeSessionValue', () => {
  it('接受正常 Cookie 与 null', () => {
    expect(sanitizeSessionValue('sessionid=abc')).toBe('sessionid=abc')
    expect(sanitizeSessionValue(null)).toBeNull()
  })

  it('拒绝空串、非字符串与超长值', () => {
    expect(sanitizeSessionValue('')).toBeUndefined()
    expect(sanitizeSessionValue(123)).toBeUndefined()
    expect(sanitizeSessionValue('a'.repeat(MAX_SESSION_LENGTH + 1))).toBeUndefined()
  })
})
