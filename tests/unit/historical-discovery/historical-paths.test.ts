import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { planHistoricalPath } from '../../../src/main/services/historical-discovery/historical-paths'

/**
 * 历史归档路径：日期未知不猜测，caption 不进路径，重名自动追加序号。
 */

describe('planHistoricalPath', () => {
  it('按 用户名/historical/年份/类型 归档，并使用可信日期与 MIME 扩展名', () => {
    const root = mkdtempSync(join(tmpdir(), 'instadown-hist-path-'))
    try {
      const ms = Date.UTC(2020, 4, 1, 12)
      const path = planHistoricalPath({
        root,
        username: 'Test User',
        shortcode: 'AbC_12',
        publishedAt: ms,
        mediaIndex: 0,
        type: 'image',
        url: 'https://cdn.example/no-extension',
        mimeType: 'image/jpeg'
      })
      expect(path).toContain(join('Test User', 'historical', '2020', 'images'))
      expect(path.endsWith('2020-05-01_AbC_12_1.jpg')).toBe(true)
      expect(existsSync(join(root, 'Test User', 'historical', '2020', 'images'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('日期未知使用 unknown-date；video 进入 videos', () => {
    const root = mkdtempSync(join(tmpdir(), 'instadown-hist-path-'))
    try {
      const path = planHistoricalPath({
        root,
        username: 'alice',
        shortcode: null,
        publishedAt: null,
        mediaIndex: 2,
        type: 'video',
        url: 'https://cdn.example/v.mp4'
      })
      expect(path).toContain(join('alice', 'historical', 'unknown-date', 'videos'))
      expect(path.endsWith('unknown-date_historical_3.mp4')).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('同名文件追加 -2、-3 后缀', () => {
    const root = mkdtempSync(join(tmpdir(), 'instadown-hist-path-'))
    try {
      const opts = {
        root,
        username: 'alice',
        shortcode: 'SAME',
        publishedAt: Date.UTC(2021, 0, 1),
        mediaIndex: 0,
        type: 'image' as const,
        url: 'https://cdn.example/a.png'
      }
      const first = planHistoricalPath(opts)
      expect(first.endsWith('SAME_1.png')).toBe(true)
      // 模拟第一个任务已落盘
      writeFileSync(first, '')
      const second = planHistoricalPath(opts)
      expect(second.endsWith('SAME_1-2.png')).toBe(true)
      writeFileSync(second, '')
      const third = planHistoricalPath(opts)
      expect(third.endsWith('SAME_1-3.png')).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
