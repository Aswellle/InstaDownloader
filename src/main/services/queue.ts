import { createWriteStream, existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { ensureDir } from './files'
import {
  backoffDelay,
  isUnsafeContentType,
  looksLikeHtmlDocument,
  maxBytesForType,
  type Transport
} from './downloader'
import type { Repos, TaskRow } from '../db/repos'
import type { TaskEvent } from '@shared/types'

/**
 * 任务队列 + 状态机（docs/06、07）：
 * WAITING → DOWNLOADING → SUCCESS / FAILED；支持 PAUSED（断点续传）与自动重试。
 * 默认并发 3；任务异步执行，不阻塞 UI。
 */

const MAX_ATTEMPTS = 3

/** 普通 Instagram 下载允许的 CDN 跳转后缀；原始 host 始终额外放行。 */
const INSTAGRAM_REDIRECT_HOSTS = ['*.cdninstagram.com', '*.fbcdn.net', '*.instagram.com'] as const

export interface EnqueueItem {
  mediaId: string
  url: string
  author: string
  type: 'image' | 'video'
  shortcode: string
  indexNo: number
  takenAt?: number | null
  destPath: string
  /**
   * 可选请求头覆盖。未提供时沿用原有 Instagram Referer（现有下载
   * 行为不变）；历史归档传入空对象以避免向第三方来源伪造 Referer。
   */
  headers?: Record<string, string>
  /** 可选重定向 host 白名单；仅历史归档传入 */
  redirectAllowlist?: readonly string[]
}

type AbortReason = 'pause' | 'cancel'

class TaskAbort extends Error {
  constructor(public reason: AbortReason) {
    super(reason)
  }
}

/** .part 与响应范围不一致/已越界：丢弃半成品并从 0 重下 */
class RangeRestart extends Error {
  constructor() {
    super('range restart required')
  }
}

export class TaskManager {
  private rows = new Map<string, TaskRow>()
  private waiting: string[] = []
  private active = new Set<string>()
  private controllers = new Map<string, { c: AbortController; reason: AbortReason }>()
  private byteMarks = new Map<string, { t: number; b: number }>()
  private speedEma = new Map<string, number>()
  /** 进度落库节流标记（任务 id → 上次落库时间） */
  private dbMarks = new Map<string, number>()
  /** 可选请求头/重定向白名单（历史归档），不落库；重启后由 lookup 恢复 */
  private headersByTask = new Map<string, Record<string, string>>()
  private redirectsByTask = new Map<string, readonly string[]>()
  private historicalTaskLookup: ((taskId: string) => boolean) | null = null
  private _concurrency = 3

  constructor(
    private repos: Repos,
    private transport: Transport,
    private emit: (ev: TaskEvent) => void = () => {},
    private now: () => number = () => Date.now(),
    private onDownloadComplete: (filename: string, destPath: string) => void = () => {}
  ) {}

  /** 替换事件出口（如接入节流后的 IPC 发送器） */
  setEmitter(fn: (ev: TaskEvent) => void): void {
    this.emit = fn
  }

  /**
   * 重启恢复用：判断任务是否属于历史归档。历史任务不再发送
   * Instagram Referer，并使用下载 URL 的 host 作为重定向白名单。
   */
  setHistoricalTaskLookup(fn: (taskId: string) => boolean): void {
    this.historicalTaskLookup = fn
  }

  get concurrency(): number {
    return this._concurrency
  }

  set concurrency(v: number) {
    this._concurrency = Math.min(6, Math.max(1, Math.round(v) || 3))
    this.pump()
  }

  /** 启动恢复：未完成任务装载进队列（WAITING 自动开始，PAUSED 保持）；
   *  最近的 FAILED/CANCELED 也装入内存（不自动开始），保证任务面板
   *  可见且可重试 —— 此前它们跨重启后从面板消失且 retry 静默无效。 */
  restore(): void {
    this.repos.resetDownloadingToWaiting()
    for (const row of this.repos.listResumable()) {
      this.rows.set(row.id, row)
      if (row.status === 'PAUSED') {
        this.emit({ kind: 'created', id: row.id, status: 'PAUSED', destPath: row.dest_path ?? undefined })
        continue
      }
      this.repos.updateTask(row.id, { status: 'WAITING', speed: 0, error: null })
      row.status = 'WAITING'
      this.waiting.push(row.id)
      this.emit({ kind: 'created', id: row.id, status: 'WAITING', destPath: row.dest_path ?? undefined })
    }
    for (const row of this.repos.listRecentFailed(20)) {
      if (!this.rows.has(row.id)) {
        this.rows.set(row.id, row)
        // 渲染层 tasks:list 可能在 restore 之前完成；补发 created 事件，
        // 避免 PAUSED/近期 FAILED 行在面板中永久不可见。
        this.emit({ kind: 'created', id: row.id, status: row.status, destPath: row.dest_path ?? undefined })
      }
    }
    this.pump()
  }

  snapshot(): TaskRow[] {
    return [...this.rows.values()].sort((a, b) => b.created_at - a.created_at)
  }

  get(id: string): TaskRow | null {
    return this.rows.get(id) ?? this.repos.getTask(id)
  }

  enqueue(items: EnqueueItem[]): TaskRow[] {
    const created: TaskRow[] = []
    for (const item of items) {
      // 同一目标路径已有活动任务时跳过，避免两个流写同一个 .part
      // （库内批量重下/双击/并发 IPC 都可能产生相同 destPath）。
      const destBusy = [...this.rows.values()].some(
        (r) =>
          r.dest_path === item.destPath &&
          (r.status === 'WAITING' || r.status === 'DOWNLOADING' || r.status === 'PAUSED')
      )
      if (destBusy) continue
      const now = this.now()
      const row: TaskRow = {
        id: `t${now}_${Math.random().toString(36).slice(2, 8)}`,
        media_id: item.mediaId,
        url: item.url,
        author: item.author,
        type: item.type,
        shortcode: item.shortcode,
        index_no: item.indexNo,
        status: 'WAITING',
        progress: 0,
        speed: 0,
        downloaded: 0,
        total: 0,
        dest_path: item.destPath,
        error: null,
        created_at: now,
        updated_at: now
      }
      if (item.headers !== undefined) this.headersByTask.set(row.id, { ...item.headers })
      if (item.redirectAllowlist !== undefined) {
        this.redirectsByTask.set(row.id, [...item.redirectAllowlist])
      }
      this.repos.insertTask(row)
      this.rows.set(row.id, row)
      this.waiting.push(row.id)
      created.push(row)
      this.emit({ kind: 'created', id: row.id, status: 'WAITING', destPath: row.dest_path ?? undefined })
    }
    this.pump()
    return created
  }

  pause(id: string): void {
    const row = this.rows.get(id)
    if (!row) return
    if (row.status === 'WAITING') {
      this.waiting = this.waiting.filter((x) => x !== id)
      row.status = 'PAUSED'
      this.repos.updateTask(id, { status: 'PAUSED', speed: 0 })
      this.emit({ kind: 'status', id, status: 'PAUSED' })
      return
    }
    if (row.status === 'DOWNLOADING') {
      const entry = this.controllers.get(id)
      if (entry) {
        entry.reason = 'pause'
        entry.c.abort()
      }
    }
  }

  resume(id: string): void {
    const row = this.rows.get(id)
    if (!row || row.status !== 'PAUSED') return
    row.status = 'WAITING'
    this.repos.updateTask(id, { status: 'WAITING', speed: 0, error: null })
    this.waiting.push(id)
    this.emit({ kind: 'status', id, status: 'WAITING' })
    this.pump()
  }

  cancel(id: string): void {
    const row = this.rows.get(id)
    if (!row) return
    // 已结束任务不允许再被取消改标（文件/历史可能已落盘）
    if (row.status !== 'WAITING' && row.status !== 'DOWNLOADING' && row.status !== 'PAUSED') {
      return
    }
    const wasDownloading = row.status === 'DOWNLOADING'
    this.waiting = this.waiting.filter((x) => x !== id)
    if (wasDownloading) {
      const entry = this.controllers.get(id)
      if (entry) {
        entry.reason = 'cancel'
        entry.c.abort()
      }
    }
    row.status = 'CANCELED'
    row.speed = 0
    this.repos.updateTask(id, { status: 'CANCELED', speed: 0 })
    this.emit({ kind: 'status', id, status: 'CANCELED' })
    // WAITING/PAUSED 没有活的传输，当前就清理半成品；DOWNLOADING 的
    // .part 由 begin() 的 cancel 分支在流关闭后清理。
    if (!wasDownloading && row.dest_path) {
      try {
        rmSync(`${row.dest_path}.part`, { force: true })
      } catch {
        /* 清理失败不影响状态 */
      }
    }
    this.pump()
  }

  retry(id: string): void {
    // DB-only 行也允许重试：restore 装载的失败任务之外，仍可能有更早的
    // 历史失败行（超过 listRecentFailed 条数）
    const row = this.rows.get(id) ?? this.repos.getTask(id)
    if (!row || !['FAILED', 'CANCELED', 'PAUSED'].includes(row.status)) return
    if (!this.rows.has(id)) this.rows.set(id, row)
    row.status = 'WAITING'
    row.error = null
    row.progress = 0
    this.repos.updateTask(id, { status: 'WAITING', error: null, progress: 0, speed: 0 })
    this.waiting.push(id)
    this.emit({ kind: 'status', id, status: 'WAITING' })
    this.pump()
  }

  remove(id: string): void {
    const row = this.rows.get(id)
    if (!row) return
    if (row.status === 'DOWNLOADING') {
      const entry = this.controllers.get(id)
      if (entry) {
        entry.reason = 'cancel'
        entry.c.abort()
      } else {
        // 控制器尚未安装：begin() 可能还没真正开始传输，直接清理残留
        // 半成品；随后 begin() 的 catch 身份检查也会兜底。
        this.cleanupPart(row, id)
      }
    } else {
      this.cleanupPart(row, id)
    }
    this.waiting = this.waiting.filter((x) => x !== id)
    this.rows.delete(id)
    this.headersByTask.delete(id)
    this.redirectsByTask.delete(id)
    this.repos.deleteTask(id)
    this.emit({ kind: 'removed', id })
  }

  /** 同一 destPath 是否已被另一任务占用；用于避免清理误删新任务文件。 */
  private destUsedByOther(row: TaskRow, id: string): boolean {
    if (!row.dest_path) return false
    return [...this.rows.values()].some((r) => r.id !== id && r.dest_path === row.dest_path)
  }

  /** 清理 .part；任务已被 remove 且 dest 被新任务复用时保留。 */
  private cleanupPart(row: TaskRow, id: string): void {
    if (!row.dest_path || this.destUsedByOther(row, id)) return
    try {
      rmSync(`${row.dest_path}.part`, { force: true })
    } catch {
      /* 清理失败不影响移除语义 */
    }
  }

  private pump(): void {
    while (this.active.size < this._concurrency && this.waiting.length > 0) {
      const id = this.waiting.shift()!
      const row = this.rows.get(id)
      if (!row || row.status !== 'WAITING') continue
      void this.begin(id)
    }
  }

  private async begin(id: string): Promise<void> {
    const row = this.rows.get(id)
    if (!row) return
    this.active.add(id)
    row.status = 'DOWNLOADING'
    row.error = null
    this.repos.updateTask(id, { status: 'DOWNLOADING', speed: 0, error: null })
    this.emit({ kind: 'status', id, status: 'DOWNLOADING' })
    try {
      const size = await this.runTransfer(row)
      // remove() 可能在传输期间把任务从 rows/DB 删除。此时 begin() 仍
      // 持有旧 row 引用；若继续走成功路径，会把已删除任务的文件留在
      // 磁盘并插入一条孤儿 history。传输已完成，清理刚落盘的最终文件。
      if (this.rows.get(id) !== row) {
        // 同一 destPath 可能已被用户重新入队；此时不能删除新任务的
        // 最终文件（旧传输的 rename 可能已覆盖它）。
        if (row.dest_path && !this.destUsedByOther(row, id)) {
          try {
            rmSync(row.dest_path, { force: true })
          } catch {
            /* 清理失败不影响移除语义 */
          }
        }
        return
      }
      row.status = 'SUCCESS'
      row.progress = 1
      row.downloaded = size
      row.total = size
      row.speed = 0
      this.repos.updateTask(id, {
        status: 'SUCCESS',
        progress: 1,
        downloaded: size,
        total: size,
        speed: 0
      })
      this.repos.insertHistory({
        task_id: id,
        media_id: row.media_id,
        author: row.author,
        path: row.dest_path ?? '',
        size,
        created_at: this.now()
      })
      this.emit({ kind: 'status', id, status: 'SUCCESS', destPath: row.dest_path ?? undefined })
      const filename = row.dest_path!.split(/[\\/]/).pop() ?? row.dest_path!
      this.onDownloadComplete(filename, row.dest_path!)
    } catch (e) {
      // 任务在传输失败/被中止期间已被 remove：不再写 DB、不再发事件；
      // 清理本次传输可能留下的 .part（dest 被新任务复用时保留）。
      if (this.rows.get(id) !== row) {
        this.cleanupPart(row, id)
        return
      }
      if (e instanceof TaskAbort) {
        // pause 之后又 cancel 时，捕获的 e.reason 仍可能是 pause；以
        // 控制器最新 reason / row.status 为准，避免把 CANCELED 覆盖回 PAUSED。
        const reason = this.controllers.get(id)?.reason ?? e.reason
        // row.status 会被 cancel() 从外部改写，TS 看不到；从 rows 再取一次
        const currentStatus = this.rows.get(id)?.status ?? row.status
        if (reason === 'cancel' || currentStatus === 'CANCELED') {
          if (row.dest_path) {
            // cancel（含 remove）：本次下载已放弃，清掉半成品 .part。
            try {
              rmSync(`${row.dest_path}.part`, { force: true })
            } catch {
              /* 清理失败不影响状态流转 */
            }
          }
        } else {
          row.status = 'PAUSED'
          row.speed = 0
          this.repos.updateTask(id, { status: 'PAUSED', speed: 0 })
          this.emit({ kind: 'status', id, status: 'PAUSED' })
        }
      } else {
        row.status = 'FAILED'
        row.speed = 0
        row.error = (e as Error)?.message ?? 'download failed'
        this.repos.updateTask(id, { status: 'FAILED', speed: 0, error: row.error })
        this.emit({ kind: 'status', id, status: 'FAILED', error: row.error })
      }
    } finally {
      this.active.delete(id)
      this.controllers.delete(id)
      this.speedEma.delete(id)
      this.byteMarks.delete(id)
      this.dbMarks.delete(id)
      this.pump()
    }
  }

  /** 单任务传输：Range 断点续传 + 自动重试（.part 临时文件，成功后原子 rename） */
  private async runTransfer(row: TaskRow): Promise<number> {
    const dest = row.dest_path!
    const partPath = `${dest}.part`
    const maxBytes = maxBytesForType(row.type)
    ensureDir(dirname(dest))
    const controller = new AbortController()
    this.controllers.set(row.id, { c: controller, reason: 'pause' })

    let attempts = 0
    for (;;) {
      let offset = existsSync(partPath) ? statSync(partPath).size : 0
      // 完整 .part（上次 rename 失败/退出）直接收尾；超过总大小的残留
      // 一律丢弃，避免续传请求永久撞 416。
      if (row.total > 0) {
        if (offset === row.total) {
          try {
            renameSync(partPath, dest)
            return statSync(dest).size
          } catch {
            /* 落到正常传输；范围/大小校验会重建 */
          }
        } else if (offset > row.total) {
          try {
            rmSync(partPath, { force: true })
          } catch {
            /* 清理失败仍会走 416 分支 */
          }
          offset = 0
        }
      }
      try {
        let knownTotal = 0
        let result = await this.transferOnce(row, partPath, offset, controller, (absolute, total) => {
          if (total != null) knownTotal = total
          this.report(row, absolute, knownTotal)
        })
        if (result.status === 416) throw new RangeRestart()
        if (result.status !== 200 && result.status !== 206) {
          throw new Error(`HTTP ${result.status}`)
        }
        if (result.status === 206 && offset > 0) {
          // 服务器必须从请求的 offset 开始返回；缺失或错位都不能拼接。
          if (result.rangeStart == null || result.rangeStart !== offset) {
            throw new RangeRestart()
          }
        }
        if (result.status === 200 && offset > 0) {
          // 服务器忽略 Range：重开写入（'w'）截断旧前缀，从头下载。
          knownTotal = 0
          result = await this.transferOnce(row, partPath, 0, controller, (absolute, total) => {
            if (total != null) knownTotal = total
            this.report(row, absolute, knownTotal)
          })
          if (result.status === 416) throw new RangeRestart()
          if (result.status !== 200 && result.status !== 206) {
            throw new Error(`HTTP ${result.status}`)
          }
          if (result.status === 206 && result.rangeStart != null && result.rangeStart !== 0) {
            throw new RangeRestart()
          }
          offset = 0
        }
        if (isUnsafeContentType(result.contentType)) {
          // 200 + HTML/JSON 常用于链接过期、登录墙或限流页面；丢弃半成品，
          // 避免把错误页面保存成 .jpg/.mp4。
          try {
            rmSync(partPath, { force: true })
          } catch {
            /* ignore */
          }
          throw new Error(`unsafe content type: ${result.contentType}`)
        }
        // 连接提前关闭时服务器可能只发了部分字节；不能用部分文件冒充成功。
        const expected = result.total ?? (knownTotal > 0 ? knownTotal : null)
        const finalSize = statSync(partPath).size
        if (finalSize === 0) throw new Error('empty download')
        if (finalSize > maxBytes) {
          try {
            rmSync(partPath, { force: true })
          } catch {
            /* ignore */
          }
          throw new Error(`download exceeds size limit: ${finalSize}`)
        }
        if (expected != null && finalSize !== expected) {
          throw new Error(`incomplete download: ${finalSize}/${expected}`)
        }
        renameSync(partPath, dest)
        return statSync(dest).size
      } catch (e) {
        if (e instanceof TaskAbort) throw e
        if (e instanceof RangeRestart) {
          try {
            rmSync(partPath, { force: true })
          } catch {
            /* ignore */
          }
        }
        attempts += 1
        if (attempts >= MAX_ATTEMPTS) throw e
        if (row.status === 'CANCELED') throw new TaskAbort('cancel')
        await new Promise((r) => setTimeout(r, backoffDelay(attempts - 1)))
        if (this.controllers.get(row.id)?.reason === 'cancel') throw new TaskAbort('cancel')
      }
    }
  }

  private transferOnce(
    row: TaskRow,
    partPath: string,
    offset: number,
    controller: AbortController,
    onProgress: (absolute: number, total: number | null) => void
  ): Promise<{
    status: number
    total: number | null
    rangeStart?: number | null
    contentType?: string | null
  }> {
    return new Promise((resolve, reject) => {
      const signal = controller.signal
      const abortReason = () => this.controllers.get(row.id)?.reason ?? 'pause'
      // 退避期间已 pause/cancel 时 signal 可能早已 abort；这里必须先检查，
      // 否则新加的 abort 监听不会再触发，请求会继续跑。
      if (signal.aborted) {
        reject(new TaskAbort(abortReason()))
        return
      }
      const stream = createWriteStream(partPath, { flags: offset > 0 ? 'a' : 'w' })
      let writeError: Error | null = null
      let finished = false
      let downloaded = 0
      stream.on('error', (e) => (writeError = e))
      const finish = (fn: () => void) => {
        if (finished) return
        finished = true
        stream.end(() => (stream.close(), fn()))
      }

      const onAbort = () => finish(() => reject(new TaskAbort(abortReason())))
      signal.addEventListener('abort', onAbort, { once: true })

      let firstChunk = true
      let responseStatus = 0
      this.transport({
        url: row.url,
        offset,
        signal,
        headers: this.headersFor(row),
        allowedRedirectHosts: this.redirectHostsFor(row),
        maxBytes: maxBytesForType(row.type),
        onData: (chunk) =>
          new Promise<void>((res, rej) => {
            if (writeError) return rej(writeError)
            if (firstChunk) {
              firstChunk = false
              // 仅在成功响应且从 0 开始时嗅探首个数据块；续传片段不是
              // 文件头，416/4xx 的错误正文也不应改变队列的 Range 处理。
              if (
                offset === 0 &&
                (responseStatus === 200 || responseStatus === 206) &&
                looksLikeHtmlDocument(chunk)
              ) {
                return rej(new Error('html response'))
              }
            }
            downloaded += chunk.length
            try {
              onProgress(offset + downloaded, null)
            } catch {
              /* progress 失败不中断下载 */
            }
            if (stream.write(chunk)) res()
            else stream.once('drain', () => res())
          }),
        onResponse: (info) => {
          responseStatus = info.status
          if (info.total != null) onProgress(offset + downloaded, info.total)
        }
      })
        .then((result) => {
          if (writeError) {
            finish(() => reject(writeError))
            return
          }
          if (signal.aborted) {
            finish(() => reject(new TaskAbort(abortReason())))
            return
          }
          finish(() => {
            signal.removeEventListener('abort', onAbort)
            resolve({
              status: result.status,
              total: result.total,
              rangeStart: result.rangeStart,
              contentType: result.contentType
            })
          })
        })
        .catch((e) => {
          finish(() => {
            if (signal.aborted) reject(new TaskAbort(abortReason()))
            else reject(e)
          })
        })
    })
  }

  /** 默认 Instagram 请求头保持不变；仅显式覆盖/历史任务才改变 */
  private headersFor(row: TaskRow): Record<string, string> {
    const explicit = this.headersByTask.get(row.id)
    if (explicit !== undefined) return explicit
    if (this.historicalTaskLookup?.(row.id)) return {}
    return { Referer: 'https://www.instagram.com/' }
  }

  /**
   * 重定向白名单：历史任务默认只允许下载 URL 的同一 host；普通
   * Instagram 任务允许原始 host 与已知 IG CDN 后缀，阻止跳到任意域
   * 或 IP 字面量。没有有效 URL 时返回空数组，由传输层拒绝所有跳转。
   */
  private redirectHostsFor(row: TaskRow): readonly string[] | undefined {
    const explicit = this.redirectsByTask.get(row.id)
    if (explicit !== undefined) return explicit
    try {
      const host = new URL(row.url).hostname.toLowerCase()
      if (this.historicalTaskLookup?.(row.id)) return [host]
      return [host, ...INSTAGRAM_REDIRECT_HOSTS]
    } catch {
      return []
    }
  }

  private report(row: TaskRow, absolute: number, total: number): void {
    const now = this.now()
    const mark = this.byteMarks.get(row.id)
    if (!mark || now - mark.t >= 250) {
      if (mark) {
        const dts = (now - mark.t) / 1000
        const instant = dts > 0 ? (absolute - mark.b) / dts : 0
        const prev = this.speedEma.get(row.id) ?? 0
        this.speedEma.set(row.id, prev === 0 ? instant : prev * 0.6 + instant * 0.4)
      }
      this.byteMarks.set(row.id, { t: now, b: absolute })
    }
    const speed = this.speedEma.get(row.id) ?? 0
    const progress = total > 0 ? Math.min(1, absolute / total) : 0
    row.downloaded = absolute
    row.progress = progress
    row.speed = speed
    if (total > 0) row.total = total
    // 进度落库按秒节流：断点续传以 .part 文件大小为准，DB 进度只服务
    // 面板展示，无需与事件流同频；终态仍由 begin() 全量写入。
    const nowDb = this.now()
    if (nowDb - (this.dbMarks.get(row.id) ?? 0) >= 1000) {
      this.dbMarks.set(row.id, nowDb)
      this.repos.updateTask(row.id, {
        progress,
        downloaded: absolute,
        speed,
        ...(total > 0 ? { total } : {})
      })
    }
    this.emit({
      kind: 'progress',
      id: row.id,
      progress,
      speed,
      downloaded: absolute,
      total
    })
  }
}
