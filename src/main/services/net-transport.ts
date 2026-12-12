import { net, session } from 'electron'
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  IdleWatchdog,
  isAllowedRedirectUrl,
  isUnsafeContentType,
  type Transport
} from './downloader'

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 生产传输实现：Electron net 流式 + Range 断点续传 */
export const netTransport: Transport = (opts) =>
  new Promise((resolve, reject) => {
    let settled = false
    let idle: IdleWatchdog | null = null
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      idle?.stop()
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

    // 连接/首字节/流中途都可能永久挂起；没有看门狗时任务会一直占着
    // 并发槽，队列随之死锁。超时后 abort 请求并让本次传输失败，
    // 由队列的重试/退避路径接管。
    idle = new IdleWatchdog(opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS, () => {
      request.abort()
      done(() => reject(new Error('download idle timeout')))
    })
    idle.start()

    // 可选逐跳重定向校验（仅历史下载传入）。不传时保持原行为：Electron
    // 自动跟随重定向，现有 Instagram 下载路径完全不变。
    if (opts.allowedRedirectHosts) {
      const allowed = opts.allowedRedirectHosts
      request.on('redirect', (_status, _method, redirectUrl) => {
        idle?.touch()
        if (!isAllowedRedirectUrl(redirectUrl, allowed)) {
          request.abort()
          done(() => reject(new Error('redirect blocked by host allowlist')))
          return
        }
        request.followRedirect()
      })
    }

    request.on('response', (res) => {
      if (settled) return
      idle?.touch()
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

      const rawContentType = res.headers['content-type']
      const contentType = Array.isArray(rawContentType)
        ? rawContentType[0] ?? null
        : typeof rawContentType === 'string'
          ? rawContentType
          : null
      // 416/4xx 的响应体也可能标成 text/html；必须先让队列看到真实
      // 状态码（416 用于丢弃越界 .part），不能把错误页校验套在它上面。
      const isSuccess = status === 200 || status === 206
      if (isSuccess && isUnsafeContentType(contentType)) {
        request.abort()
        done(() => reject(new Error(`unsafe content type: ${contentType}`)))
        return
      }
      if (isSuccess && opts.maxBytes != null && total != null && total > opts.maxBytes) {
        request.abort()
        done(() => reject(new Error(`download exceeds size limit: ${total}`)))
        return
      }

      try {
        opts.onResponse?.({ status, total })
      } catch {
        /* 上报失败不影响下载 */
      }

      // Electron 的 IncomingMessage 类型未暴露 Readable 的 pause/resume，
      // 但运行时通常具备；可选调用，缺失时退化为不施加背压而不是崩溃。
      const responseStream = res as unknown as {
        pause?: () => void
        resume?: () => void
      }
      let received = 0
      res.on('data', (chunk: Buffer) => {
        if (settled || opts.signal.aborted) return
        idle?.touch()
        received += chunk.length
        if (opts.maxBytes != null && received > opts.maxBytes) {
          request.abort()
          done(() => reject(new Error(`download exceeds size limit: ${received}`)))
          return
        }
        // 队列的 onData 在写盘背压/失败时返回 Promise。暂停读取，
        // 等写入完成再恢复，避免慢盘时把整个响应堆进内存。
        responseStream.pause?.()
        let write: void | Promise<void>
        try {
          write = opts.onData(chunk)
        } catch (e) {
          request.abort()
          done(() => reject(e as Error))
          return
        }
        Promise.resolve(write)
          .then(() => {
            if (!settled && !opts.signal.aborted) responseStream.resume?.()
          })
          .catch((e: Error) => {
            request.abort()
            done(() => reject(e))
          })
      })
      res.on('end', () => {
        idle?.stop()
        done(() => resolve({ status, total, rangeStart, contentType }))
      })
      res.on('error', (e: Error) => done(() => reject(e)))
    })
    request.on('error', (e) => done(() => reject(e)))
    opts.signal.addEventListener(
      'abort',
      () => {
        idle?.stop()
        request.abort()
        // request.abort() 不保证一定有 error/close 事件；显式结束
        // Promise，避免暂停/取消后传输层悬挂。
        done(() => reject(new Error('aborted')))
      },
      { once: true }
    )
    if (opts.signal.aborted) {
      done(() => reject(new Error('aborted')))
      return
    }
    request.end()
  })
