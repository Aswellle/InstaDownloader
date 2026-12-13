import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MediaRow } from '@shared/types'
import type { EnqueueItem } from '../../src/main/services/queue'
import {
  addDownloads,
  type DownloadAddDeps
} from '../../src/main/services/download-add'
import type { LookupFn } from '../../src/main/services/historical-discovery/source-policy'

const valid = {
  id: '3987286740156171133',
  type: 'image' as const,
  url: 'https://scontent.example/v/t51.82787-15/a.jpg?oe=123',
  author: 'example_author',
  shortcode: 'AbCdEfG',
  indexNo: 1,
  takenAt: new Date(2026, 0, 2, 12).getTime()
}

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }]

function makeDeps(
  downloadDir: string,
  lookup: LookupFn = publicLookup
): DownloadAddDeps & { media: MediaRow[]; queued: EnqueueItem[] } {
  const media: MediaRow[] = []
  const queued: EnqueueItem[] = []
  return {
    downloadDir,
    lookup,
    media,
    queued,
    upsertMedia: (row) => media.push(row),
    enqueue: (items) => {
      queued.push(...items)
      return items.map((_, i) => ({ id: `t${i}` }))
    }
  }
}

function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'instadown-add-'))
  return fn(dir).finally(() => rmSync(dir, { recursive: true, force: true }))
}

describe('addDownloads（download:add 核心）', () => {
  it('合法项全部入队，并写入媒体表与规划路径', async () => {
    await withTempDir(async (dir) => {
      const deps = makeDeps(dir)
      const result = await addDownloads(
        [valid, { ...valid, id: 'second', indexNo: 2 }],
        deps
      )

      expect(result).toEqual({ taskIds: ['t0', 't1'], rejectedCount: 0, rejected: [] })
      expect(deps.media).toHaveLength(2)
      expect(deps.media[0]).toMatchObject({
        id: valid.id,
        platform: 'instagram',
        shortcode: valid.shortcode,
        author: valid.author,
        thumb_url: null,
        caption: null
      })
      expect(deps.queued.map((item) => item.indexNo)).toEqual([1, 2])
      expect(deps.queued[0]?.destPath).toContain('example_author')
      expect(deps.queued[0]?.destPath.endsWith('.jpg')).toBe(true)
      expect(deps.queued[1]?.destPath).not.toBe(deps.queued[0]?.destPath)
    })
  })

  it('无效项与私网 URL 被拒并回传原因，合法项照常入队', async () => {
    await withTempDir(async (dir) => {
      const deps = makeDeps(dir, async (hostname) =>
        hostname === 'private.example'
          ? [{ address: '10.0.0.5', family: 4 }]
          : [{ address: '93.184.216.34', family: 4 }]
      )
      const result = await addDownloads(
        [valid, { ...valid, id: '' }, { ...valid, id: 'private', url: 'https://private.example/a.jpg' }],
        deps
      )

      expect(result.taskIds).toEqual(['t0'])
      expect(result.rejectedCount).toBe(2)
      expect(result.rejected).toEqual([
        { index: 1, reason: 'invalid' },
        { index: 2, reason: 'unsafe_url' }
      ])
      expect(deps.media).toHaveLength(1)
      expect(deps.queued).toHaveLength(1)
    })
  })

  it('全部被拒时不入队、不写媒体表', async () => {
    await withTempDir(async (dir) => {
      const deps = makeDeps(dir)
      let enqueueCalls = 0
      const result = await addDownloads([{ ...valid, id: '' }], {
        ...deps,
        enqueue: (items) => {
          enqueueCalls++
          return items.map((_, i) => ({ id: `t${i}` }))
        }
      })

      expect(result).toEqual({ taskIds: [], rejectedCount: 1, rejected: [{ index: 0, reason: 'invalid' }] })
      expect(enqueueCalls).toBe(0)
      expect(deps.media).toHaveLength(0)
    })
  })

  it('非数组入参返回空结果而不是抛错', async () => {
    await withTempDir(async (dir) => {
      const deps = makeDeps(dir)
      await expect(addDownloads(null, deps)).resolves.toEqual({
        taskIds: [],
        rejectedCount: 0,
        rejected: []
      })
    })
  })
})
