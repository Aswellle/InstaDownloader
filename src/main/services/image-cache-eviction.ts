import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 图片缓存目录的容量淘汰（纯函数，便于单测）。
 *
 * 目录内只有平铺的 sha1.ext 文件。按 mtime 从旧到新删除，直到文件数
 * 与总字节数都回到上限内；keepName 保护刚写入的文件不被本轮删除。
 */
export interface CacheEvictionOptions {
  maxBytes: number
  maxFiles: number
  keepName?: string
}

export function evictCacheDir(dir: string, opts: CacheEvictionOptions): number {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return 0
  }

  const entries: Array<{ name: string; size: number; mtimeMs: number }> = []
  for (const name of names) {
    try {
      const s = statSync(join(dir, name))
      if (s.isFile()) entries.push({ name, size: s.size, mtimeMs: s.mtimeMs })
    } catch {
      /* 单个文件不可读时忽略 */
    }
  }

  let files = entries.length
  let bytes = entries.reduce((sum, e) => sum + e.size, 0)
  if (files <= opts.maxFiles && bytes <= opts.maxBytes) return 0

  entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
  let removed = 0
  for (const entry of entries) {
    if (files <= opts.maxFiles && bytes <= opts.maxBytes) break
    if (opts.keepName && entry.name === opts.keepName) continue
    try {
      rmSync(join(dir, entry.name), { force: true })
      files -= 1
      bytes -= entry.size
      removed += 1
    } catch {
      /* 删除失败保留，下一轮再试 */
    }
  }
  return removed
}
