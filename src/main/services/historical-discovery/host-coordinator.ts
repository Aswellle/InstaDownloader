/**
 * 历史发现共享的 host 级请求协调器。
 *
 * 目标：
 * - 同一 host 串行：等待间隔、预留请求槽和执行任务都在同一个队列里完成，
 *   并发 Run 不会各自读 lastRequestAt 后同时发请求。
 * - 不同 host 可并行，但全局并发有上限。
 * - AbortSignal 可取消排队任务，且取消不会留下永不释放的 host 锁。
 * - 429 后建立 cooldown，保留 Retry-After；不自动密集重试。
 *
 * 它只做调度，不做 URL 校验、不添加身份头、不重试。
 */

export interface HostRequestOptions {
  signal?: AbortSignal
  /** 该 host 两次请求开始之间的最小毫秒数 */
  minIntervalMs?: number
}

export interface HostCoordinatorOptions {
  maxConcurrent?: number
  /** 未指定时的默认 host 间隔 */
  minIntervalMs?: number
  /** 429 未提供 Retry-After 时的默认 cooldown */
  rateLimitCooldownMs?: number
  maxQueuePerHost?: number
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

type Job<T> = {
  host: string
  task: () => Promise<T>
  minIntervalMs: number
  signal?: AbortSignal
  resolve: (value: T) => void
  reject: (error: unknown) => void
  started: boolean
  onAbort?: () => void
}

interface HostState {
  running: boolean
  queue: Array<Job<unknown>>
  lastStartedAt: number
  cooldownUntil: number
}

interface Waiter {
  resolve: (release: () => void) => void
  reject: (error: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

const DEFAULT_MAX_CONCURRENT = 4
const DEFAULT_RATE_LIMIT_COOLDOWN = 60_000
const DEFAULT_MAX_QUEUE_PER_HOST = 64

export function abortError(): Error {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

export class HostRequestCoordinator {
  private readonly hosts = new Map<string, HostState>()
  private readonly waiters: Waiter[] = []
  private active = 0
  private readonly maxConcurrent: number
  private readonly defaultIntervalMs: number
  private readonly rateLimitCooldownMs: number
  private readonly maxQueuePerHost: number
  private readonly now: () => number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(opts: HostCoordinatorOptions = {}) {
    this.maxConcurrent = Math.max(1, Math.trunc(opts.maxConcurrent ?? DEFAULT_MAX_CONCURRENT))
    this.defaultIntervalMs = Math.max(0, opts.minIntervalMs ?? 0)
    this.rateLimitCooldownMs = Math.max(1000, opts.rateLimitCooldownMs ?? DEFAULT_RATE_LIMIT_COOLDOWN)
    this.maxQueuePerHost = Math.max(1, Math.trunc(opts.maxQueuePerHost ?? DEFAULT_MAX_QUEUE_PER_HOST))
    this.now = opts.now ?? Date.now
    this.sleep = opts.sleep ?? defaultSleep
  }

  run<T>(host: string, task: () => Promise<T>, opts: HostRequestOptions = {}): Promise<T> {
    const key = normalizeHost(host)
    if (!key) return Promise.reject(new Error('invalid host'))
    const signal = opts.signal
    if (signal?.aborted) return Promise.reject(abortError())

    const state = this.stateFor(key)
    if (state.queue.length >= this.maxQueuePerHost) {
      return Promise.reject(new Error('host request queue is full'))
    }

    return new Promise<T>((resolve, reject) => {
      const job: Job<T> = {
        host: key,
        task,
        minIntervalMs: Math.max(0, opts.minIntervalMs ?? this.defaultIntervalMs),
        signal,
        resolve,
        reject,
        started: false
      }
      if (signal) {
        job.onAbort = (): void => {
          if (job.started) return // 运行中的任务由 task 自己观察 signal
          const idx = state.queue.indexOf(job as Job<unknown>)
          if (idx >= 0) state.queue.splice(idx, 1)
          reject(abortError())
          this.drain(key)
        }
        signal.addEventListener('abort', job.onAbort, { once: true })
      }
      state.queue.push(job as Job<unknown>)
      this.drain(key)
    })
  }

  /** 429 后建立 host cooldown；Retry-After 优先，缺省用默认值。 */
  noteRateLimited(host: string, retryAfterMs?: number | null): void {
    const key = normalizeHost(host)
    if (!key) return
    const state = this.stateFor(key)
    const wait =
      retryAfterMs != null
        ? Math.min(300_000, Math.max(0, retryAfterMs))
        : this.rateLimitCooldownMs
    state.cooldownUntil = Math.max(state.cooldownUntil, this.now() + wait)
  }

  /** 测试/诊断用，不暴露请求内容。 */
  snapshot(): Array<{ host: string; running: boolean; queued: number; cooldownUntil: number }> {
    return [...this.hosts.entries()].map(([host, state]) => ({
      host,
      running: state.running,
      queued: state.queue.length,
      cooldownUntil: state.cooldownUntil
    }))
  }

  private stateFor(host: string): HostState {
    let state = this.hosts.get(host)
    if (!state) {
      state = { running: false, queue: [], lastStartedAt: Number.NEGATIVE_INFINITY, cooldownUntil: 0 }
      this.hosts.set(host, state)
    }
    return state
  }

  private drain(host: string): void {
    const state = this.stateFor(host)
    if (state.running) return
    const next = state.queue.shift()
    if (!next) return
    if (next.signal?.aborted) {
      this.cleanupJob(next)
      next.reject(abortError())
      this.drain(host)
      return
    }
    state.running = true
    void this.execute(host, state, next)
  }

  private async execute(host: string, state: HostState, job: Job<unknown>): Promise<void> {
    let release: (() => void) | null = null
    try {
      release = await this.acquireSlot(job.signal)
      const waitUntil = Math.max(
        state.lastStartedAt + job.minIntervalMs,
        state.cooldownUntil
      )
      const waitMs = waitUntil - this.now()
      if (waitMs > 0) await this.sleep(waitMs, job.signal)
      if (job.signal?.aborted) throw abortError()
      job.started = true
      state.lastStartedAt = this.now()
      const value = await job.task()
      job.resolve(value)
    } catch (e) {
      job.reject(e)
    } finally {
      release?.()
      this.cleanupJob(job)
      state.running = false
      this.drain(host)
    }
  }

  private cleanupJob(job: Job<unknown>): void {
    if (job.signal && job.onAbort) {
      job.signal.removeEventListener('abort', job.onAbort)
    }
  }

  private acquireSlot(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError())
    const makeRelease = (): (() => void) => {
      let released = false
      return () => {
        if (released) return
        released = true
        this.releaseSlot()
      }
    }
    if (this.active < this.maxConcurrent) {
      this.active++
      return Promise.resolve(makeRelease())
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal }
      if (signal) {
        waiter.onAbort = (): void => {
          const idx = this.waiters.indexOf(waiter)
          if (idx >= 0) this.waiters.splice(idx, 1)
          reject(abortError())
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.waiters.push(waiter)
    })
  }

  private releaseSlot(): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!
      if (waiter.signal?.aborted) {
        if (waiter.signal && waiter.onAbort) {
          waiter.signal.removeEventListener('abort', waiter.onAbort)
        }
        waiter.reject(abortError())
        continue
      }
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener('abort', waiter.onAbort)
      }
      // 槽位直接转交，不改变 active 计数。
      waiter.resolve(() => {
        this.releaseSlot()
      })
      return
    }
    this.active = Math.max(0, this.active - 1)
  }
}

function normalizeHost(host: string): string {
  return String(host ?? '').trim().toLowerCase().replace(/\.$/, '')
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
