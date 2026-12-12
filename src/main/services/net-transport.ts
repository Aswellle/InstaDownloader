import { net, session } from 'electron'
import { isAllowedRedirectUrl, type Transport } from './downloader'

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 生产传输实现：Electron net 流式 + Range 断点续传 */
export const netTransport: Transport = (opts) =>
  new Promise((resolve, reject) => {
    let settled = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      fn()
    }
    const request = net.request({
      url: opts.url,
      method: 'GET',
      session: session.defaultSession,
      useSessionCookies: false
    })
    request.setHeader('User-Agent', DEFAULT_UA)
    request.setHeader('Accept', '*/*')
    if (opts.offset > 0) request.setHeader('Range', `bytes=${opts.offset}-`)
    for (const [k, v] of Object.entries(opts.headers ?? {})) request.setHeader(k, v)

    // 可选逐跳重定向校验（仅历史下载传入）。不传时保持原行为：Electron
    // 自动跟随重定向，现有 Instagram 下载路径完全不变。
    if (opts.allowedRedirectHosts) {
      const allowed = opts.allowedRedirectHosts
      request.on('redirect', (_status, _method, redirectUrl) => {
        if (!isAllowedRedirectUrl(redirectUrl, allowed)) {
          request.abort()
          done(() => reject(new Error('redirect blocked by host allowlist')))
          return
        }
        request.followRedirect()
      })
    }

    request.on('response', (res) => {
      const status = res.statusCode ?? 0
      let total: number | null = null
      let rangeStart: number | null = null
      const rangeHeader = res.headers['content-range']
      if (typeof rangeHeader === 'string') {
        // Content-Range: bytes <start>-<end>/<total|*>；start 用于验证
        // 续传响应确实从请求的 offset 开始，不能只取总大小。
        const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(rangeHeader.trim())
        if (m) {
          rangeStart = Number(m[1])
          total = m[3] === '*' ? null : Number(m[3])
        }
      } else {
        const len = res.headers['content-length']
        const t = parseInt(String(len ?? ''), 10)
        if (Number.isFinite(t)) total = t
      }
      try {
        opts.onResponse?.({ status, total })
      } catch {
        /* 上报失败不影响下载 */
      }
      res.on('data', (chunk: Buffer) => {
        if (opts.signal.aborted) return
        try {
          opts.onData(chunk)
        } catch (e) {
          request.abort()
          done(() => reject(e as Error))
        }
      })
      res.on('end', () => done(() => resolve({ status, total, rangeStart })))
      res.on('error', (e: Error) => done(() => reject(e)))
    })
    request.on('error', (e) => done(() => reject(e)))
    opts.signal.addEventListener('abort', () => request.abort(), { once: true })
    request.end()
  })
