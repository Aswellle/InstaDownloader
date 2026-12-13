import type {
  DownloadRejection,
  DownloadRejectionReason,
  MediaRow
} from '@shared/types'
import {
  checkHostResolution,
  checkPublicUrl,
  defaultLookup,
  type LookupFn
} from './historical-discovery/source-policy'

/**
 * download:add 通道的入参校验（信任边界：渲染层 → 主进程）。
 *
 * 路径与扩展名已由 planPath/extFromUrl 消毒；这里校验字段的存在性、
 * 类型与量级，防止被攻破的渲染层塞入越界值（超长字符串、负数下标、
 * 非法枚举）进入任务与媒体表。
 */

export interface DownloadItemInput {
  id: string
  type: 'image' | 'video'
  url: string
  thumbUrl?: string | null
  author: string
  shortcode: string
  indexNo: number
  takenAt?: number | null
  width?: number | null
  height?: number | null
  duration?: number | null
}

const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const isOptStr = (v: unknown, max: number): v is string | null | undefined =>
  v == null || (typeof v === 'string' && v.length <= max)
const isOptNum = (v: unknown, min: number, max: number): v is number | null | undefined =>
  v == null || (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max)

/** 明确指向本机/内网解析域的 hostname；公网 DNS 名称另由 filterPublicDownloadItems 解析校验。 */
function isLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '')
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h === 'instance-data'
  )
}

/** 单次 IPC 最多接受的下载条目；避免渲染层用超大数组拖垮主进程。 */
export const MAX_DOWNLOAD_BATCH = 1000
/** 回传渲染层的被拒明细上限；超出只保留计数，避免错误响应本身过大。 */
export const MAX_REPORTED_REJECTIONS = 100
/** 入队前 DNS 校验的并发上限，避免一次批量触发过多解析请求。 */
const MAX_DNS_CONCURRENCY = 8

export interface IndexedDownloadItem {
  item: DownloadItemInput
  /** 原始入参数组下标（被拒明细与接受项都用它定位） */
  index: number
}

export interface SanitizedDownloadItems {
  items: IndexedDownloadItem[]
  rejected: DownloadRejection[]
  rejectedCount: number
}

/** 逐项校验并归一，同时记录被拒下标与原因（单条失败不拖垮整批）。 */
export function sanitizeDownloadItemsDetailed(items: unknown): SanitizedDownloadItems {
  const result: SanitizedDownloadItems = { items: [], rejected: [], rejectedCount: 0 }
  if (!Array.isArray(items)) return result

  const reject = (index: number, reason: DownloadRejectionReason): void => {
    result.rejectedCount++
    if (result.rejected.length < MAX_REPORTED_REJECTIONS) {
      result.rejected.push({ index, reason })
    }
  }

  // 超出批次的条目不再逐项校验，只计数并回传前 100 个下标。
  if (items.length > MAX_DOWNLOAD_BATCH) {
    const last = Math.min(items.length, MAX_DOWNLOAD_BATCH + MAX_REPORTED_REJECTIONS)
    for (let i = MAX_DOWNLOAD_BATCH; i < last; i++) reject(i, 'batch_limit')
    result.rejectedCount += items.length - last
  }

  const limit = Math.min(items.length, MAX_DOWNLOAD_BATCH)
  for (let i = 0; i < limit; i++) {
    const raw = items[i]
    if (typeof raw !== 'object' || raw == null) {
      reject(i, 'invalid')
      continue
    }
    const it = raw as Record<string, unknown>
    if (!isStr(it.id, 128)) {
      reject(i, 'invalid')
      continue
    }
    if (it.type !== 'image' && it.type !== 'video') {
      reject(i, 'invalid')
      continue
    }
    if (!isStr(it.url, 2048)) {
      reject(i, 'invalid')
      continue
    }
    // 只接受公网 HTTPS URL：拒绝 IP 字面量、userinfo、非标准端口与
    // localhost/.local 等本机名称。公网 DNS 名称在 filterPublicDownloadItems
    // 中解析校验；解析后到真正连接之间仍有 DNS 重绑定窗口，3xx 跳转也未
    // 被本层覆盖，二者属于 download:add 的残余风险。
    const checkedUrl = checkPublicUrl(it.url, { allowAnyHost: true })
    if (!checkedUrl.ok || isLocalHostname(checkedUrl.hostname)) {
      reject(i, 'unsafe_url')
      continue
    }
    if (!isStr(it.author, 64)) {
      reject(i, 'invalid')
      continue
    }
    if (!isOptStr(it.shortcode, 64) || !isOptStr(it.thumbUrl, 2048)) {
      reject(i, 'invalid')
      continue
    }
    const indexNo = it.indexNo == null ? 1 : it.indexNo
    if (typeof indexNo !== 'number' || !Number.isInteger(indexNo) || indexNo < 1 || indexNo > 999) {
      reject(i, 'invalid')
      continue
    }
    if (!isOptNum(it.takenAt, 0, Number.MAX_SAFE_INTEGER)) {
      reject(i, 'invalid')
      continue
    }
    if (!isOptNum(it.width, 0, 100000) || !isOptNum(it.height, 0, 100000)) {
      reject(i, 'invalid')
      continue
    }
    if (!isOptNum(it.duration, 0, 86400)) {
      reject(i, 'invalid')
      continue
    }
    result.items.push({
      index: i,
      item: {
        id: it.id,
        type: it.type,
        url: it.url,
        thumbUrl: (it.thumbUrl as string | null | undefined) ?? null,
        author: it.author,
        shortcode: (it.shortcode as string | null | undefined) ?? '',
        indexNo,
        takenAt: (it.takenAt as number | null | undefined) ?? null,
        width: (it.width as number | null | undefined) ?? null,
        height: (it.height as number | null | undefined) ?? null,
        duration: (it.duration as number | null | undefined) ?? null
      }
    })
  }
  return result
}

/** 逐项校验并归一；不合法的项静默丢弃（保留给只需接受列表的调用方）。 */
export function sanitizeDownloadItems(items: unknown): DownloadItemInput[] {
  return sanitizeDownloadItemsDetailed(items).items.map((entry) => entry.item)
}

/**
 * 解析每个条目的 hostname，丢弃解析到私网地址或解析失败的条目。
 *
 * 这是 sanitizeDownloadItems 之后的第二道校验：后者只能看到 URL 字面量，
 * 无法阻止 localtest.me 之类解析到 127.0.0.1 的公网名称。校验发生在
 * 入队前，连接时 DNS 仍可能被重新绑定，因此不能替代传输层的连接约束。
 */
export interface FilteredDownloadItems {
  items: IndexedDownloadItem[]
  rejected: DownloadRejection[]
}

export async function filterPublicDownloadItemsDetailed(
  items: IndexedDownloadItem[],
  lookup: LookupFn = defaultLookup
): Promise<FilteredDownloadItems> {
  const checked: Array<IndexedDownloadItem | null> = new Array(items.length).fill(null)
  const rejected: Array<DownloadRejection | null> = new Array(items.length).fill(null)
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const slot = cursor
      cursor += 1
      if (slot >= items.length) return
      const entry = items[slot]!
      try {
        // allowBenchmark：Clash 等 TUN 代理会把 IG CDN 解析到 198.18/15
        // fake-IP；该段不是本机/内网地址，放行后由代理转发到真实主机。
        const host = await checkHostResolution(new URL(entry.item.url).hostname, lookup, {
          allowBenchmark: true
        })
        if (host.ok) checked[slot] = entry
        else rejected[slot] = { index: entry.index, reason: 'unsafe_url' }
      } catch {
        rejected[slot] = { index: entry.index, reason: 'unsafe_url' }
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MAX_DNS_CONCURRENCY, items.length) }, () => worker())
  )
  return {
    items: checked.filter((entry): entry is IndexedDownloadItem => entry !== null),
    // 并发完成顺序不稳定：按原始下标排序，保证 IPC 返回值可预测。
    rejected: rejected
      .filter((entry): entry is DownloadRejection => entry !== null)
      .sort((a, b) => a.index - b.index)
  }
}

/** 兼容包装：只返回通过 DNS 校验的条目。 */
export async function filterPublicDownloadItems(
  items: DownloadItemInput[],
  lookup: LookupFn = defaultLookup
): Promise<DownloadItemInput[]> {
  const filtered = await filterPublicDownloadItemsDetailed(
    items.map((item, index) => ({ item, index })),
    lookup
  )
  return filtered.items.map((entry) => entry.item)
}

/** 供 media 表 upsert 的行构造沿用既有语义（共享字段形态）。 */
export type { MediaRow }
