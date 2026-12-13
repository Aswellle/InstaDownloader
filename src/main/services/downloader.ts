/**
 * 下载传输层契约（docs/06）。纯类型 + 纯函数，无 Electron 依赖。
 * netTransport（依赖 Electron net）见 net-transport.ts，由主进程装配注入。
 */

export interface TransferStart {
  url: string
  offset: number
  signal: AbortSignal
  headers?: Record<string, string>
  /**
   * 可选重定向 host 白名单：仅历史归档等新路径传入。未传时行为与
   * 原实现完全一致（Electron 默认跟随重定向）。
   */
  allowedRedirectHosts?: readonly string[]
  /**
   * 数据块写入回调。返回 Promise 时传输层暂停读取，等写入完成
   * （含磁盘背压）后再恢复，避免慢盘时响应数据堆满内存。
   */
  onData: (chunk: Buffer) => void | Promise<void>
  /** 响应头到达时回调（status / 完整资源大小），用于进度百分比 */
  onResponse?: (info: { status: number; total: number | null }) => void
  /** 单次传输最大字节数；超出立即中止，防止异常响应写满磁盘 */
  maxBytes?: number
  /** 空闲超时（毫秒）：连接、首字节或流中途停顿超过该值时中止 */
  idleTimeoutMs?: number
}

export interface TransferResult {
  status: number
  /** 服务器声明的完整资源大小；未知为 null */
  total: number | null
  /** 206 响应 Content-Range 的起始字节；200 或无法解析时为 null */
  rangeStart?: number | null
  /** 响应 Content-Type，用于拒绝伪装成媒体的错误页面 */
  contentType?: string | null
}

export type Transport = (opts: TransferStart) => Promise<TransferResult>

export const DEFAULT_IDLE_TIMEOUT_MS = 30_000
export const MAX_IMAGE_BYTES = 512 * 1024 * 1024
export const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024

/** 指数退避：1s / 4s / 16s（封顶） */
export function backoffDelay(attempt: number): number {
  return Math.round(1000 * 4 ** Math.min(attempt, 2))
}

/** 按媒体类型限制单文件体积，避免异常响应或错误链接写满磁盘 */
export function maxBytesForType(type: string | null | undefined): number {
  return type === 'image' ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES
}

/**
 * HTML/JSON/XML 不是可保存的媒体。部分 CDN 在链接过期或需要登录时
 * 返回 200 + 错误页面，若直接写盘会得到扩展名为 .jpg/.mp4 的网页。
 * 仅拒绝明确的文本类型；application/octet-stream 等仍允许（部分 CDN
 * 不返回准确类型），由扩展名与后续校验兜底。
 */
export function isUnsafeContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return false
  const mime = contentType.split(';', 1)[0].trim().toLowerCase()
  return (
    mime === 'text/html' ||
    mime === 'application/xhtml+xml' ||
    mime === 'application/json' ||
    mime === 'text/xml' ||
    mime === 'application/xml'
  )
}

/**
 * 少数 CDN/网关不返回 Content-Type，错误页会以 application/octet-stream
 * 或空类型返回。支持的媒体格式都不会以 HTML 标签开头，因此首个数据块
 * 可直接识别常见错误页；只在从 0 开始时检查，避免续传片段误判。
 */
export function looksLikeHtmlDocument(chunk: Buffer): boolean {
  if (!chunk || chunk.length === 0) return false
  const head = chunk.subarray(0, 512).toString('utf8').trimStart().toLowerCase()
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<body') ||
    head.startsWith('<script')
  )
}

/**
 * 空闲看门狗：start 后每次 touch 重置计时，超时只回调一次。
 * 传输层用它覆盖“连接建立 / 首字节 / 流中途停顿”三类卡死，确保
 * 任务槽位不会因为一个永不结束的请求永久占用。
 */
export class IdleWatchdog {
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = true

  constructor(
    private readonly timeoutMs: number,
    private readonly onTimeout: () => void
  ) {}

  start(): void {
    this.stopped = false
    this.touch()
  }

  touch(): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.stopped = true
      this.onTimeout()
    }, this.timeoutMs)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}

/**
 * 重定向目标校验（纯函数）：仅 HTTPS、无 userinfo、标准端口、hostname
 * 与白名单精确匹配。用于非 Instagram 来源的历史下载，防止公开页面
 * 跳转到内网或任意域。
 */
export function isAllowedRedirectUrl(
  raw: string,
  allowedHosts: readonly string[]
): boolean {
  if (!raw || typeof raw !== 'string') return false
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  const authority = u.href.slice(u.protocol.length + 2).split(/[/?#]/, 1)[0] ?? ''
  if (authority.includes('@')) return false
  if (u.port !== '' && u.port !== '443') return false
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return false
  return allowedHosts.some((entry) => {
    const h = entry.toLowerCase().replace(/\.$/, '')
    if (h === host) return true
    // `*.example.com` 只匹配 example.com 本身及其子域，不接受
    // `example.com.evil.test` 这类后缀仿冒。
    if (!h.startsWith('*.')) return false
    const base = h.slice(2)
    return base.length > 0 && (host === base || host.endsWith(`.${base}`))
  })
}
