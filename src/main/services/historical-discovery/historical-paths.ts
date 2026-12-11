import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { dateFolder, ensureDir, extFromUrl, sanitizeFilename } from '../files'

/**
 * 历史归档的独立目录规划：
 *   {root}/{username}/historical/{year|unknown-date}/{images|videos}/
 * 文件名包含（可信的）日期、shortcode 与媒体序号；日期未知时使用
 * unknown-date，绝不猜测。caption 不进入路径。
 */
export function planHistoricalPath(opts: {
  root: string
  username: string
  shortcode?: string | null
  publishedAt?: number | null
  mediaIndex: number
  type: 'image' | 'video'
  url: string
  mimeType?: string | null
  exists?: (path: string) => boolean
}): string {
  const exists = opts.exists ?? existsSync
  const hasDate = opts.publishedAt != null && opts.publishedAt > 0
  const year = hasDate ? String(new Date(opts.publishedAt!).getFullYear()) : 'unknown-date'
  const kindDir = opts.type === 'video' ? 'videos' : 'images'
  const dir = join(
    opts.root,
    sanitizeFilename(opts.username) || 'unknown',
    'historical',
    year,
    kindDir
  )
  ensureDir(dir)

  const datePart = hasDate ? dateFolder(opts.publishedAt!) : 'unknown-date'
  const codePart = opts.shortcode ? sanitizeFilename(opts.shortcode) : 'historical'
  const indexPart = String(Math.max(0, Math.trunc(opts.mediaIndex)) + 1)
  const ext = extFor(opts.mimeType, opts.url, opts.type)
  const base = sanitizeFilename(`${datePart}_${codePart}_${indexPart}`)

  let candidate = `${base}.${ext}`
  let n = 1
  while (exists(join(dir, candidate))) {
    n += 1
    candidate = `${base}-${n}.${ext}`
  }
  return join(dir, candidate)
}

function extFor(
  mimeType: string | null | undefined,
  url: string,
  type: 'image' | 'video'
): string {
  const mime = (mimeType ?? '').toLowerCase()
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/avif') return 'avif'
  if (mime === 'video/mp4') return 'mp4'
  if (mime === 'video/quicktime') return 'mov'
  if (mime === 'video/webm') return 'webm'
  return extFromUrl(url, type)
}
