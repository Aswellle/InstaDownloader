import { describe, expect, it } from 'vitest'
import {
  checkHostResolution,
  checkPublicUrl,
  isPrivateIp,
  type LookupFn
} from '../../../src/main/services/historical-discovery/source-policy'
import {
  canEnqueueAsset,
  enqueueBlockReason,
  rightsAreDownloadable
} from '../../../src/main/services/historical-discovery/rights-policy'

/**
 * 来源策略：hostname 精确匹配、协议/端口/userinfo 拒绝、私网地址识别，
 * 以及保存许可与可访问性分离。
 */

describe('checkPublicUrl', () => {
  const allowed = ['cdn.example', 'www.instagram.com']

  it('接受 allowlist 内的 HTTPS URL', () => {
    const r = checkPublicUrl('https://cdn.example/a.jpg', { allowedHosts: allowed })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.hostname).toBe('cdn.example')
  })

  it('拒绝后缀仿冒、任意域名与非 HTTPS', () => {
    for (const [url, reason] of [
      ['https://cdn.example.evil.test/a.jpg', 'host'],
      ['https://evil.test/a.jpg', 'host'],
      ['http://cdn.example/a.jpg', 'protocol'],
      ['https://cdn.example:8443/a.jpg', 'port'],
      ['https://user:not-a-real-secret@cdn.example/a.jpg', 'userinfo'],
      ['https://127.0.0.1/a.jpg', 'ip_literal'],
      ['not a url', 'invalid']
    ] as const) {
      expect(checkPublicUrl(url, { allowedHosts: allowed }), url).toEqual({ ok: false, reason })
    }
  })

  it('allowAnyHost 仍拒绝 IP 字面量与 userinfo', () => {
    expect(checkPublicUrl('https://cdn.example/a.jpg', { allowAnyHost: true }).ok).toBe(true)
    expect(checkPublicUrl('https://10.0.0.1/a.jpg', { allowAnyHost: true })).toEqual({
      ok: false,
      reason: 'ip_literal'
    })
  })
})

describe('isPrivateIp', () => {
  it('私网 / 回环 / link-local / 保留 / 多播', () => {
    for (const ip of [
      '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254',
      '172.16.0.1', '172.31.255.255', '192.168.1.1', '192.0.2.10', '198.18.0.1',
      '198.51.100.2', '203.0.113.5', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1',
      '::ffff:127.0.0.1', '2001:db8::1', 'not-an-ip',
      '0:0:0:0:0:0:0:1', '0:0:0:0:0:0:0:0', '::ffff:7f00:1',
      '64:ff9b::7f00:1'
    ]) {
      expect(isPrivateIp(ip), ip).toBe(true)
    }
  })

  it('公网地址', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808']) {
      expect(isPrivateIp(ip), ip).toBe(false)
    }
  })
})

describe('checkHostResolution', () => {
  const lookup = (rows: Array<{ address: string; family: number }> | Error): LookupFn =>
    async () => {
      if (rows instanceof Error) throw rows
      return rows
    }

  it('allowBenchmark 放行 198.18/15 fake-IP，默认仍按私网拒绝', async () => {
    const rows = [{ address: '198.18.0.109', family: 4 }]
    expect(await checkHostResolution('cdn.example', lookup(rows))).toEqual({
      ok: false,
      reason: 'private_address'
    })
    expect(
      await checkHostResolution('cdn.example', lookup(rows), { allowBenchmark: true })
    ).toEqual({ ok: true, addresses: ['198.18.0.109'] })
  })

  it('公网解析通过；任一私网地址即拒绝；解析失败拒绝', async () => {
    expect(await checkHostResolution('cdn.example', lookup([{ address: '93.184.216.34', family: 4 }]))).toEqual({
      ok: true,
      addresses: ['93.184.216.34']
    })
    expect(
      await checkHostResolution('cdn.example', lookup([
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 }
      ]))
    ).toEqual({ ok: false, reason: 'private_address' })
    expect(await checkHostResolution('cdn.example', lookup(new Error('dns')))).toEqual({
      ok: false,
      reason: 'dns'
    })
    expect(await checkHostResolution('cdn.example', lookup([]))).toEqual({ ok: false, reason: 'dns' })
  })
})

describe('权利策略', () => {
  const base = {
    asset_status: 'public_copy_available' as const,
    rights_status: 'owner_authorized' as const,
    rights_basis_url: null,
    rights_checked_at: null
  }

  it('只允许明确的许可状态入队', () => {
    expect(rightsAreDownloadable('owner_authorized')).toBe(true)
    expect(rightsAreDownloadable('explicit_license')).toBe(true)
    expect(rightsAreDownloadable('source_terms_allow_personal_download')).toBe(true)
    expect(rightsAreDownloadable('unknown')).toBe(false)
    expect(rightsAreDownloadable('personal_reference_unverified')).toBe(false)
    expect(rightsAreDownloadable('prohibited')).toBe(false)
    expect(canEnqueueAsset(base)).toBe(true)
  })

  it('未核验可访问性 / 权利不明 / 条款缺依据都不入队', () => {
    expect(enqueueBlockReason({ ...base, asset_status: 'reference_only' })).toBe('status')
    expect(enqueueBlockReason({ ...base, rights_status: 'unknown' })).toBe('rights')
    expect(
      enqueueBlockReason({ ...base, rights_status: 'source_terms_allow_personal_download' })
    ).toBe('rights_basis')
    expect(
      canEnqueueAsset({
        ...base,
        rights_status: 'source_terms_allow_personal_download',
        rights_basis_url: 'https://example.org/terms',
        rights_checked_at: 1
      })
    ).toBe(true)
    expect(canEnqueueAsset({ ...base, asset_status: 'download_failed' })).toBe(true)
  })
})
