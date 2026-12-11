import { createWriteStream, existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { ensureDir } from './files'
import { backoffDelay, type Transport } from './downloader'
import type { Repos, TaskRow } from '../db/repos'
import type { TaskEvent } from '@shared/types'

/**
 * 任务队列 + 状态机（docs/06、07）：
 * WAITING → DOWNLOADING → SUCCESS / FAILED；支持 PAUSED（断点续传）与自动重试。
 * 默认并发 3；任务异步执行，不阻塞 UI。
 */

const MAX_ATTEMPTS = 3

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
      if (row.status === 'PAUSED') continue
      this.repos.updateTask(row.id, { status: 'WAITING', speed: 0, error: null })
      row.status = 'WAITING'
      this.waiting.push(row.id)
      this.emit({ kind: 'created', id: row.id, status: 'WAITING', destPath: row.dest_path ?? undefined })
    }
    for (const row of this.repos.listRecentFailed(20)) {
      if (!this.rows.has(row.id)) this.rows.set(row.id, row)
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
    this.waiting = this.waiting.filter((x) => x !== id)
    if (row.status === 'DOWNLOADING') {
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
      }
    }
    this.waiting = this.waiting.filter((x) => x !== id)
    this.rows.delete(id)
    this.headersByTask.delete(id)
    this.redirectsByTask.delete(id)
    this.repos.deleteTask(id)
    this.emit({ kind: 'removed', id })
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
      if (e instanceof TaskAbort) {
        if (e.reason === 'pause') {
          row.status = 'PAUSED'
          row.speed = 0
          this.repos.updateTask(id, { status: 'PAUSED', speed: 0 })
          this.emit({ kind: 'status', id, status: 'PAUSED' })
        } else if (row.dest_path) {
          // cancel（含 remove）：本次下载已放弃，清掉半成品 .part，
          // 不然磁盘上会积累永不复用的残留。pause 保留供续传、
          // FAILED 保留供重试续传，不在清理之列。
          try {
            rmSync(`${row.dest_path}.part`, { force: true })
          } catch {
            /* 清理失败不影响状态流转 */
          }
        }
        // cancel 的状态更新已在 cancel()/remove() 中完成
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
    ensureDir(dirname(dest))
    const controller = new AbortController()
    this.controllers.set(row.id, { c: controller, reason: 'pause' })

    let attempts = 0
    for (;;) {
      let offset = existsSync(partPath) ? statSync(partPath).size : 0
      try {
        let knownTotal = 0
        const result = await this.transferOnce(row, partPath, offset, controller, (absolute, total) => {
          if (total != null) knownTotal = total
          this.report(row, absolute, knownTotal)
        })
        if (result.status !== 200 && result.status !== 206) {
          throw new Error(`HTTP ${result.status}`)
        }
        if (result.status === 200 && offset > 0) {
          // 服务器忽略 Range：截断 .part 从头下载
          knownTotal = 0
          const retry = await this.transferOnce(row, partPath, 0, controller, (absolute, total) => {
            if (total != null) knownTotal = total
            this.report(row, absolute, knownTotal)
          })
          if (retry.status !== 200 && retry.status !== 206) {
            throw new Error(`HTTP ${retry.status}`)
          }
          offset = 0
          void retry
        }
        renameSync(partPath, dest)
        // 以磁盘上的最终文件大小为权威值：断点续传时 createWriteStream 以 'a'
        // 追加写入，文件已包含 offset，再叠加 offset 会重复计数。
        return statSync(dest).size
      } catch (e) {
        if (e instanceof TaskAbort) throw e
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
  ): Promise<{ status: number; total: number | null }> {
    return new Promise((resolve, reject) => {
      const signal = controller.signal
      const stream = createWriteStream(partPath, { flags: offset > 0 ? 'a' : 'w' })
      let writeError: Error | null = null
      let finished = false
      let downloaded = 0
      stream.on('error', (e) => (writeError = e))

      const abortReason = () => this.controllers.get(row.id)?.reason ?? 'pause'
      const finish = (fn: () => void) => {
        if (finished) return
        finished = true
        stream.end(() => (stream.close(), fn()))
      }

      const onAbort = () => finish(() => reject(new TaskAbort(abortReason())))
      signal.addEventListener('abort', onAbort, { once: true })

      this.transport({
        url: row.url,
        offset,
        signal,
        headers: this.headersFor(row),
        allowedRedirectHosts: this.redirectHostsFor(row),
        onData: (chunk) =>
          new Promise<void>((res, rej) => {
            if (writeError) return rej(writeError)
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
            resolve({ status: result.status, total: result.total })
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
   * Instagram 任务返回 undefined（沿用原有自动跟随行为）。
   */
  private redirectHostsFor(row: TaskRow): readonly string[] | undefined {
    const explicit = this.redirectsByTask.get(row.id)
    if (explicit !== undefined) return explicit
    if (this.historicalTaskLookup?.(row.id)) {
      try {
        return [new URL(row.url).hostname.toLowerCase()]
      } catch {
        return []
      }
    }
    return undefined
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
