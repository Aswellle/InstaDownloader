import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProvenanceService } from '../../../src/main/services/historical-discovery/provenance-service'

/**
 * 归档 manifest：按 assetId 幂等 upsert，写入原子替换，字段与来源关联完整。
 */

describe('ProvenanceService', () => {
  it('manifest 按 assetId 更新而非重复追加', async () => {
    const root = mkdtempSync(join(tmpdir(), 'instadown-provenance-'))
    try {
      const svc = new ProvenanceService({ getDownloadDir: () => root, now: () => 1000 })
      const base = {
        assetId: 'a1',
        candidateId: 'c1',
        shortcode: 'AAA',
        taskId: 't1',
        filePath: join(root, 'alice', 'historical', '2020', 'images', 'a.jpg'),
        fileSize: 10,
        sha256: 'abc',
        mimeType: 'image/jpeg',
        rightsStatus: 'explicit_license',
        rightsBasisUrl: 'https://example.org/license',
        sourceIds: ['manual-import'],
        evidenceIds: ['e1']
      }
      const path = await svc.record('alice', base)
      expect(existsSync(path)).toBe(true)
      await svc.record('alice', { ...base, sha256: 'def', fileSize: 20 })

      const manifest = JSON.parse(readFileSync(path, 'utf8'))
      expect(manifest.schemaVersion).toBe(1)
      expect(manifest.entries).toHaveLength(1)
      expect(manifest.entries[0]).toMatchObject({
        assetId: 'a1',
        sha256: 'def',
        fileSize: 20,
        sourceIds: ['manual-import'],
        evidenceIds: ['e1'],
        completedAt: 1000
      })
      expect(path).toBe(join(root, 'alice', 'historical', 'manifests', 'archive-manifest.json'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('并发 record 不会互相覆盖 manifest 条目', async () => {
    const root = mkdtempSync(join(tmpdir(), 'instadown-provenance-'))
    try {
      let data: string | null = null
      const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
      const svc = new ProvenanceService({
        getDownloadDir: () => root,
        now: () => 1000,
        fs: {
          readFile: async () => {
            await delay(10)
            return data
          },
          writeFile: async (_path, next) => {
            await delay(10)
            data = next
          },
          rename: async () => {},
          mkdir: async () => {}
        }
      })
      const base = {
        candidateId: 'c1',
        shortcode: 'AAA',
        taskId: 't1',
        filePath: join(root, 'alice', 'historical', '2020', 'images', 'a.jpg'),
        fileSize: 10,
        sha256: 'abc',
        mimeType: 'image/jpeg',
        rightsStatus: 'explicit_license',
        rightsBasisUrl: 'https://example.org/license',
        sourceIds: ['manual-import'],
        evidenceIds: ['e1']
      }
      await Promise.all([
        svc.record('alice', { ...base, assetId: 'a1' }),
        svc.record('alice', { ...base, assetId: 'a2' })
      ])
      const manifest = JSON.parse(data!) as { entries: Array<{ assetId: string }> }
      expect(manifest.entries.map((e) => e.assetId).sort()).toEqual(['a1', 'a2'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
