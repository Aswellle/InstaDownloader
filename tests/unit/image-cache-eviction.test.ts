import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { evictCacheDir } from '../../src/main/services/image-cache-eviction'

describe('evictCacheDir', () => {
  it('按 mtime 从旧到新淘汰，并保护 keepName', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-cache-evict-'))
    try {
      const a = join(dir, 'a.jpg')
      const b = join(dir, 'b.jpg')
      const c = join(dir, 'c.jpg')
      writeFileSync(a, Buffer.alloc(10, 1))
      writeFileSync(b, Buffer.alloc(10, 2))
      writeFileSync(c, Buffer.alloc(10, 3))
      const old = new Date(1000)
      const mid = new Date(2000)
      const now = new Date(3000)
      utimesSync(a, old, old)
      utimesSync(b, mid, mid)
      utimesSync(c, now, now)

      const removed = evictCacheDir(dir, { maxBytes: 20, maxFiles: 2, keepName: 'c.jpg' })
      expect(removed).toBe(1)
      expect(() => statSync(a)).toThrow()
      expect(statSync(b).size).toBe(10)
      expect(statSync(c).size).toBe(10)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('未超过上限时不删除', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-cache-evict-'))
    try {
      writeFileSync(join(dir, 'a.jpg'), Buffer.alloc(5, 1))
      expect(evictCacheDir(dir, { maxBytes: 10, maxFiles: 1 })).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
