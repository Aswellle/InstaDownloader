import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { dirname, join } from 'node:path'
import { ensureDir, sanitizeFilename } from '../files'

/**
 * 下载后证据回填：文件 SHA-256、大小与来源 manifest。
 * manifest 只写本地归档目录，按 assetId 幂等 upsert；写入采用
 * 临时文件 + rename，避免半截 JSON 破坏后续导出。
 */

export async function sha256File(path: string): Promise<{ sha256: string; size: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    let size = 0
    const stream = createReadStream(path)
    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buf.length
      hash.update(buf)
    })
    stream.on('error', reject)
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), size }))
  })
}

export interface ManifestEntry {
  assetId: string
  candidateId: string
  shortcode: string | null
  taskId: string
  filePath: string
  fileSize: number
  sha256: string
  mimeType: string | null
  rightsStatus: string
  rightsBasisUrl: string | null
  sourceIds: string[]
  evidenceIds: string[]
  completedAt: number
}

export interface ManifestFs {
  readFile(path: string): Promise<string | null>
  writeFile(path: string, data: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  mkdir(path: string): Promise<void>
}

const defaultFs: ManifestFs = {
  readFile: async (path) => {
    try {
      return await fsp.readFile(path, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null
      throw e
    }
  },
  writeFile: (path, data) => fsp.writeFile(path, data, 'utf8'),
  rename: (from, to) => fsp.rename(from, to),
  mkdir: (path) => fsp.mkdir(path, { recursive: true }).then(() => undefined)
}

interface ManifestFile {
  schemaVersion: 1
  updatedAt: number
  entries: ManifestEntry[]
}

export class ProvenanceService {
  private readonly fs: ManifestFs
  private readonly now: () => number
  /** 串行化 manifest 的读-改-写，避免并发完成时后写覆盖先写 */
  private writeChain: Promise<void> = Promise.resolve()

  constructor(
    private readonly opts: {
      getDownloadDir: () => string
      fs?: ManifestFs
      now?: () => number
    }
  ) {
    this.fs = opts.fs ?? defaultFs
    this.now = opts.now ?? Date.now
  }

  manifestPath(username: string): string {
    return join(
      this.opts.getDownloadDir(),
      sanitizeFilename(username) || 'unknown',
      'historical',
      'manifests',
      'archive-manifest.json'
    )
  }

  record(
    username: string,
    entry: Omit<ManifestEntry, 'completedAt'> & { completedAt?: number }
  ): Promise<string> {
    // 同一进程内并发下载完成时，record() 的 read-modify-write 会互相
    // 覆盖（两个调用都读到旧清单，后写者丢掉先写者的条目）。串行化
    // 整条链；单条失败不阻断后续写入。
    const run = this.writeChain.then(
      () => this.recordNow(username, entry),
      () => this.recordNow(username, entry)
    )
    this.writeChain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async recordNow(
    username: string,
    entry: Omit<ManifestEntry, 'completedAt'> & { completedAt?: number }
  ): Promise<string> {
    const path = this.manifestPath(username)
    await ensureDir(dirname(path))
    const existing = await this.fs.readFile(path)
    let manifest: ManifestFile = { schemaVersion: 1, updatedAt: this.now(), entries: [] }
    if (existing) {
      try {
        const parsed = JSON.parse(existing) as Partial<ManifestFile>
        if (Array.isArray(parsed.entries)) {
          manifest = {
            schemaVersion: 1,
            updatedAt: this.now(),
            entries: parsed.entries.filter((e) => e && typeof e.assetId === 'string')
          }
        }
      } catch {
        // 损坏的 manifest 不阻断下载完成；以新清单重建（旧内容不可恢复）
        manifest = { schemaVersion: 1, updatedAt: this.now(), entries: [] }
      }
    }

    const full: ManifestEntry = { ...entry, completedAt: entry.completedAt ?? this.now() }
    manifest.entries = manifest.entries.filter((e) => e.assetId !== full.assetId)
    manifest.entries.push(full)
    manifest.updatedAt = this.now()

    const tmp = `${path}.tmp`
    await this.fs.writeFile(tmp, JSON.stringify(manifest, null, 2))
    await this.fs.rename(tmp, path)
    return path
  }
}
