import type { DownloadAddResult, MediaRow } from '@shared/types'
import { extFromUrl, planPath } from './files'
import type { EnqueueItem } from './queue'
import {
  MAX_REPORTED_REJECTIONS,
  filterPublicDownloadItemsDetailed,
  sanitizeDownloadItemsDetailed
} from './download-input'
import type { LookupFn } from './historical-discovery/source-policy'

/**
 * download:add 的核心逻辑（不依赖 Electron，便于单测）。
 *
 * 信任边界：渲染层传入的原始数组先做字段校验，再对公网 DNS 名称做解析
 * 校验；被拒条目连同原因返回渲染层，避免"点了下载却静默少了几项"。
 */
export interface DownloadAddDeps {
  downloadDir: string
  upsertMedia: (row: MediaRow) => void
  enqueue: (items: EnqueueItem[]) => Array<{ id: string }>
  /** 测试注入的 DNS 解析器；生产使用默认实现 */
  lookup?: LookupFn
}

export async function addDownloads(
  raw: unknown,
  deps: DownloadAddDeps
): Promise<DownloadAddResult> {
  const sanitized = sanitizeDownloadItemsDetailed(raw)
  const filtered = await filterPublicDownloadItemsDetailed(sanitized.items, deps.lookup)

  const rejected = [...sanitized.rejected, ...filtered.rejected]
    .sort((a, b) => a.index - b.index)
    .slice(0, MAX_REPORTED_REJECTIONS)
  const rejectedCount = sanitized.rejectedCount + filtered.rejected.length
  const items = filtered.items.map((entry) => entry.item)
  const result: DownloadAddResult = { taskIds: [], rejectedCount, rejected }
  if (items.length === 0) return result

  const enqueue: EnqueueItem[] = items.map((m) => {
    const index = m.indexNo > 1 ? `_${m.indexNo}` : ''
    const base = `${m.author}_${m.shortcode || m.id}${index}`
    const dest = planPath({
      root: deps.downloadDir,
      author: m.author,
      takenAt: m.takenAt,
      type: m.type,
      base,
      ext: extFromUrl(m.url, m.type)
    })
    deps.upsertMedia({
      id: m.id,
      platform: 'instagram',
      shortcode: m.shortcode,
      author: m.author,
      url: m.url,
      thumb_url: m.thumbUrl ?? null,
      type: m.type,
      width: m.width ?? null,
      height: m.height ?? null,
      duration: m.duration ?? null,
      caption: null,
      taken_at: m.takenAt ?? null,
      created_at: Date.now()
    })
    return {
      mediaId: m.id,
      url: m.url,
      author: m.author,
      type: m.type,
      shortcode: m.shortcode,
      indexNo: m.indexNo,
      takenAt: m.takenAt ?? null,
      destPath: dest
    }
  })

  result.taskIds = deps.enqueue(enqueue).map((task) => task.id)
  return result
}
