import { describe, expect, it } from 'vitest'
import {
  MAX_DOWNLOAD_BATCH,
  MAX_REPORTED_REJECTIONS,
  filterPublicDownloadItems,
  filterPublicDownloadItemsDetailed,
  sanitizeDownloadItems,
  sanitizeDownloadItemsDetailed
} from '../../src/main/services/download-input'

/**
 * download:add 通道的信任边界校验：不合法的项静默丢弃、合法项原样
 * 保留（含可选字段归一为 null）。
 */

const valid = {
  id: '3987286740156171133',
  type: 'image',
  url: 'https://scontent.example/v/t51.82787-15/a.jpg?oe=123',
  author: 'example_author',
  shortcode: 'AbCdEfG',
  indexNo: 1
}

describe('sanitizeDownloadItems', () => {
  it('合法项完整保留并归一可选字段为 null', () => {
    const [row] = sanitizeDownloadItems([valid])
    expect(row).toMatchObject({
      id: valid.id,
      type: 'image',
      url: valid.url,
      author: valid.author,
      shortcode: 'AbCdEfG',
      indexNo: 1,
      thumbUrl: null,
      takenAt: null,
      width: null,
      height: null,
      duration: null
    })
  })

  it('非数组与垃圾项返回空', () => {
    expect(sanitizeDownloadItems(null)).toEqual([])
    expect(sanitizeDownloadItems('x')).toEqual([])
    expect(sanitizeDownloadItems([null, 42, 'x', {}])).toEqual([])
  })

  it.each([
    ['缺 id', { ...valid, id: '' }],
    ['id 超长', { ...valid, id: 'a'.repeat(129) }],
    ['非法 type', { ...valid, type: 'movie' }],
    ['非 https url', { ...valid, url: 'http://scontent.example/a.jpg' }],
    ['回环 IP 字面量', { ...valid, url: 'https://127.0.0.1/a.jpg' }],
    ['云元数据 IP', { ...valid, url: 'https://169.254.169.254/latest/meta-data/' }],
    ['localhost', { ...valid, url: 'https://localhost/a.jpg' }],
    ['userinfo', { ...valid, url: 'https://user:pass@scontent.example/a.jpg' }],
    ['非标准端口', { ...valid, url: 'https://scontent.example:8443/a.jpg' }],
    ['url 超长', { ...valid, url: 'https://x.example/' + 'a'.repeat(2100) }],
    ['author 缺失', { ...valid, author: '' }],
    ['author 超长', { ...valid, author: 'a'.repeat(65) }],
    ['indexNo 为 0', { ...valid, indexNo: 0 }],
    ['indexNo 非整数', { ...valid, indexNo: 1.5 }],
    ['indexNo 越界', { ...valid, indexNo: 1000 }],
    ['duration 为负', { ...valid, duration: -1 }],
    ['width 非数字', { ...valid, width: 'wide' }]
  ])('丢弃：%s', (_name, bad) => {
    expect(sanitizeDownloadItems([bad])).toEqual([])
  })

  it('合法批中夹带非法项：只丢非法、其余保留', () => {
    const rows = sanitizeDownloadItems([valid, { ...valid, id: '' }, { ...valid, indexNo: 2 }])
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.indexNo)).toEqual([1, 2])
  })

  it('超过批次上限时只保留前 MAX_DOWNLOAD_BATCH 条', () => {
    const batch = Array.from({ length: MAX_DOWNLOAD_BATCH + 1 }, (_, i) => ({
      ...valid,
      id: `id-${i}`
    }))
    expect(sanitizeDownloadItems(batch)).toHaveLength(MAX_DOWNLOAD_BATCH)
  })
})

describe('sanitizeDownloadItemsDetailed', () => {
  it('记录被拒项的下标与稳定原因码', () => {
    const detailed = sanitizeDownloadItemsDetailed([
      valid,
      { ...valid, id: '' },
      { ...valid, url: 'http://scontent.example/a.jpg' },
      { ...valid, url: 'https://127.0.0.1/a.jpg' }
    ])
    expect(detailed.items.map((entry) => entry.index)).toEqual([0])
    expect(detailed.rejected).toEqual([
      { index: 1, reason: 'invalid' },
      { index: 2, reason: 'unsafe_url' },
      { index: 3, reason: 'unsafe_url' }
    ])
    expect(detailed.rejectedCount).toBe(3)
  })

  it('超批次：计数完整，明细最多回传 100 条', () => {
    const batch = Array.from({ length: MAX_DOWNLOAD_BATCH + 150 }, (_, i) => ({
      ...valid,
      id: `id-${i}`
    }))
    const detailed = sanitizeDownloadItemsDetailed(batch)
    expect(detailed.items).toHaveLength(MAX_DOWNLOAD_BATCH)
    expect(detailed.rejectedCount).toBe(150)
    expect(detailed.rejected).toHaveLength(MAX_REPORTED_REJECTIONS)
    expect(detailed.rejected[0]).toEqual({
      index: MAX_DOWNLOAD_BATCH,
      reason: 'batch_limit'
    })
  })
})

describe('filterPublicDownloadItems', () => {
  const items = sanitizeDownloadItems([valid])

  it('保留解析到公网的条目', async () => {
    const rows = await filterPublicDownloadItems(items, async () => [
      { address: '93.184.216.34', family: 4 }
    ])
    expect(rows).toEqual(items)
  })

  it('放行 Clash 等 TUN 代理的 198.18/15 fake-IP', async () => {
    const rows = await filterPublicDownloadItems(items, async () => [
      { address: '198.18.0.109', family: 4 }
    ])
    expect(rows).toEqual(items)
  })

  it('丢弃解析到回环地址的条目', async () => {
    const rows = await filterPublicDownloadItems(items, async () => [
      { address: '127.0.0.1', family: 4 }
    ])
    expect(rows).toEqual([])
  })

  it('丢弃公私混合解析结果', async () => {
    const rows = await filterPublicDownloadItems(items, async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 }
    ])
    expect(rows).toEqual([])
  })

  it('丢弃 DNS 解析失败的条目', async () => {
    const rows = await filterPublicDownloadItems(items, async () => {
      throw new Error('dns failure')
    })
    expect(rows).toEqual([])
  })

  it('批量中只保留解析到公网的条目', async () => {
    const batch = sanitizeDownloadItems([
      valid,
      { ...valid, id: 'private', url: 'https://private.example/a.jpg' }
    ])
    const rows = await filterPublicDownloadItems(batch, async (hostname) =>
      hostname === 'private.example'
        ? [{ address: '192.168.1.10', family: 4 }]
        : [{ address: '93.184.216.34', family: 4 }]
    )
    expect(rows.map((r) => r.id)).toEqual([valid.id])
  })

  it('DNS 校验并发不超过 8，且保持原顺序', async () => {
    const batch = sanitizeDownloadItems(
      Array.from({ length: 20 }, (_, i) => ({ ...valid, id: `id-${i}` }))
    )
    let active = 0
    let maxActive = 0
    const rows = await filterPublicDownloadItems(batch, async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((r) => setTimeout(r, 5))
      active -= 1
      return [{ address: '93.184.216.34', family: 4 }]
    })
    expect(maxActive).toBeLessThanOrEqual(8)
    expect(rows.map((r) => r.id)).toEqual(batch.map((r) => r.id))
  })
})

describe('filterPublicDownloadItemsDetailed', () => {
  it('记录私网与解析失败项的原始下标，接受项保持原顺序', async () => {
    const detailed = sanitizeDownloadItemsDetailed([
      { ...valid, id: 'public-a' },
      { ...valid, id: 'private', url: 'https://private.example/a.jpg' },
      { ...valid, id: 'dns-fail', url: 'https://fail.example/a.jpg' },
      { ...valid, id: 'public-b' }
    ])
    const filtered = await filterPublicDownloadItemsDetailed(detailed.items, async (hostname) => {
      if (hostname === 'private.example') return [{ address: '10.0.0.5', family: 4 }]
      if (hostname === 'fail.example') throw new Error('dns failure')
      return [{ address: '93.184.216.34', family: 4 }]
    })
    expect(filtered.items.map((entry) => entry.item.id)).toEqual(['public-a', 'public-b'])
    expect(filtered.rejected).toEqual([
      { index: 1, reason: 'unsafe_url' },
      { index: 2, reason: 'unsafe_url' }
    ])
  })
})
