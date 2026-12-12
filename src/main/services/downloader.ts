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
  onData: (chunk: Buffer) => void
  /** 响应头到达时回调（status / 完整资源大小），用于进度百分比 */
  onResponse?: (info: { status: number; total: number | null }) => void
}

export interface TransferResult {
  status: number
  /** 服务器声明的完整资源大小；未知为 null */
  total: number | null
  /** 206 响应 Content-Range 的起始字节；200 或无法解析时为 null */
  rangeStart?: number | null
}

export type Transport = (opts: TransferStart) => Promise<TransferResult>

/** 指数退避：1s / 4s / 16s（封顶） */
export function backoffDelay(attempt: number): number {
  return Math.round(1000 * 4 ** Math.min(attempt, 2))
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
  return allowedHosts.some((h) => h.toLowerCase().replace(/\.$/, '') === host)
}
