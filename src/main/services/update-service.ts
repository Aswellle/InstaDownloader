/**
 * 应用内更新状态机。
 *
 * 该服务只依赖一个窄的 UpdaterAdapter 接口，便于在 Node 测试中注入假实现；
 * Electron 适配层负责把 electron-updater 的 autoUpdater 接进来。
 *
 * 安全边界：
 * - 渲染进程永远拿不到 GitHub token / autoUpdater 实例，只能通过固定 IPC 调用；
 * - 下载与安装都必须由用户显式触发（autoDownload=false）；
 * - 更新源由 electron-builder 生成的 app-update.yml 固定为 GitHub Releases。
 */

import { CancellationToken } from 'builder-util-runtime'
import {
  canDownloadUpdate,
  canInstallUpdate,
  getUpdateSupport,
  isNewerVersion,
  normalizeReleaseNotes,
  normalizeVersion,
  UPDATE_MANUAL_URL,
  type UpdateErrorCode,
  type UpdateRuntime,
  type UpdateSource,
  type UpdateState,
  type UpdateUnsupportedReason
} from '@shared/update'

/** electron-updater 的 Logger 兼容接口 */
export interface UpdateLogger {
  info(message?: unknown): void
  warn(message?: unknown): void
  error(message?: unknown): void
  debug?(message: string): void
}

interface UpdateInfoLike {
  version?: unknown
  releaseName?: unknown
  releaseDate?: unknown
  releaseNotes?: unknown
}

interface ProgressInfoLike {
  percent?: unknown
  transferred?: unknown
  total?: unknown
  bytesPerSecond?: unknown
}

interface CheckResultLike {
  isUpdateAvailable?: unknown
  updateInfo?: unknown
}

/** autoUpdater 的最小依赖面（electron-updater 实例可直接适配） */
export interface UpdaterAdapter {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  logger: UpdateLogger | null
  on(event: string, listener: (...args: never[]) => void): unknown
  off?(event: string, listener: (...args: never[]) => void): unknown
  removeListener?(event: string, listener: (...args: never[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(cancellationToken?: CancellationToken): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface UpdateServiceOptions {
  runtime: UpdateRuntime
  adapter: UpdaterAdapter
  onState?: (state: UpdateState) => void
  logger?: UpdateLogger
  /** 首屏就绪后延迟多久自动检查 */
  autoCheckDelayMs?: number
  /** 检查请求超时（网络挂起时避免永远停在 checking） */
  checkTimeoutMs?: number
  /** 下载无进度超时（连接被静默中断时恢复可重试状态） */
  downloadIdleTimeoutMs?: number
  /** 网络类下载失败后的自动重试间隔；显式拒绝/校验失败不重试 */
  downloadRetryDelaysMs?: number[]
  /** 调用 quitAndInstall 后若进程仍未退出，多久判定安装启动失败 */
  installWatchdogMs?: number
}

const DEFAULT_LOGGER: UpdateLogger = {
  info: (message) => console.info('[update]', message),
  warn: (message) => console.warn('[update]', message),
  error: (message) => console.error('[update]', message),
  debug: (message) => console.debug('[update]', message)
}

function toFiniteNumber(value: unknown): number | null {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : null
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function errorText(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message ?? '')
          : ''
  const text = raw
    .split(/\r?\n/)
    .filter((line) => !/^\s*at\s/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > 500 ? `${text.slice(0, 500)}…` : text || 'unknown error'
}

const RETRYABLE_NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ERR_NETWORK',
  'ERR_NETWORK_CHANGED',
  'ERR_NETWORK_IO_SUSPENDED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_REFUSED',
  'ERR_CONNECTION_TIMED_OUT',
  'ERR_CONNECTION_CLOSED',
  'ERR_CONNECTION_ABORTED',
  'ERR_CONTENT_LENGTH_MISMATCH',
  'ERR_INCOMPLETE_CHUNKED_ENCODING',
  'ERR_EMPTY_RESPONSE',
  'ERR_TIMED_OUT',
  'ERR_INTERNET_DISCONNECTED',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_ADDRESS_UNREACHABLE'
])

const NON_RETRYABLE_UPDATER_CODES = new Set([
  'ERR_CHECKSUM_MISMATCH',
  'ERR_UPDATER_INVALID_SIGNATURE',
  'ERR_UPDATER_INVALID_VERSION',
  'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
  'ERR_UPDATER_ZIP_FILE_NOT_FOUND',
  'ERR_UPDATER_WEB_INSTALLER_DISABLED',
  'ERR_UPDATER_OLD_FILE_NOT_FOUND',
  'ERR_UPDATER_INVALID_RELEASE_FEED',
  'ERR_UPDATER_NO_PUBLISHED_VERSIONS',
  'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
  'ERR_UPDATER_ASSET_NOT_FOUND'
])

/**
 * 是否值得自动重试。
 *
 * 只重试网络抖动/5xx/超时/断流；以下情况绝不重试：
 * - SHA-512/签名校验失败（包损坏或发布元数据错误）；
 * - HTTP 4xx（含 429 限流，重试只会加重拒绝）；
 * - 磁盘满/权限/只读；
 * - electron-updater 的配置/版本/资源不存在类错误；
 * - CancellationError（用户/流程主动取消）。
 */
export function isRetryableUpdateDownloadError(error: unknown): boolean {
  const err = error as { code?: unknown; statusCode?: unknown; name?: unknown } | null
  const code = typeof err?.code === 'string' ? err.code : ''
  const statusCode = typeof err?.statusCode === 'number' ? err.statusCode : null
  const text = errorText(error).toLowerCase()

  if (err?.name === 'CancellationError' || code === 'ERR_CANCELLED') return false
  if (NON_RETRYABLE_UPDATER_CODES.has(code)) return false
  if (/sha512|checksum mismatch|invalid signature|not signed|err_updater_invalid_signature/.test(text)) {
    return false
  }
  if (/enospc|no space left|eacces|eperm|read-only file system|disk full/.test(text)) {
    return false
  }
  if (statusCode !== null) {
    // 4xx 是更新源的明确拒绝；408 是请求超时，可以重试
    return statusCode === 408 || (statusCode >= 500 && statusCode <= 599)
  }
  if (RETRYABLE_NETWORK_CODES.has(code)) return true
  if (/^E(?:AI_|NET|CONN|HOST|PIPE|TIMEDOUT|NOTFOUND)/.test(code)) return true
  if (/err_(?:connection|network|internet|name_not_resolved|address_unreachable|content_length_mismatch|incomplete_chunked_encoding|empty_response|timed_out)/.test(code)) {
    return true
  }
  return /net::err_(?:connection|network|internet|content_length_mismatch|incomplete_chunked_encoding|empty_response|timed_out)|socket hang up|connection reset|connection refused|timed out|timeout|temporarily unavailable|service unavailable|bad gateway|gateway timeout|download stalled|network (?:error|failure)/.test(
    text
  )
}

function extractCheckResult(result: unknown): {
  available: boolean
  info: UpdateInfoLike | null
} | null {
  if (!result || typeof result !== 'object') return null
  const typed = result as CheckResultLike
  const info =
    typed.updateInfo && typeof typed.updateInfo === 'object'
      ? (typed.updateInfo as UpdateInfoLike)
      : null
  if (typeof typed.isUpdateAvailable === 'boolean') {
    return { available: typed.isUpdateAvailable, info }
  }
  return info ? { available: true, info } : null
}

export class UpdateService {
  private readonly runtime: UpdateRuntime
  private readonly adapter: UpdaterAdapter
  private readonly onState?: (state: UpdateState) => void
  private readonly logger: UpdateLogger
  private readonly autoCheckDelayMs: number
  private readonly checkTimeoutMs: number
  private readonly downloadIdleTimeoutMs: number
  private readonly downloadRetryDelaysMs: number[]
  private readonly installWatchdogMs: number
  private readonly support: { supported: boolean; reason: UpdateUnsupportedReason | null }

  private state: UpdateState
  private initialized = false
  private disposed = false

  private checkInFlight = false
  private checkTimedOut = false
  private checkSource: Exclude<UpdateSource, 'download' | 'install'> = 'auto'
  private checkToken = 0
  private checkTimer: ReturnType<typeof setTimeout> | null = null

  private autoCheckScheduled = false
  private autoCheckDone = false
  private autoCheckTimer: ReturnType<typeof setTimeout> | null = null

  private downloadInFlight = false
  private downloadAborted = false
  private downloadToken: CancellationToken | null = null
  private downloadIdleTimer: ReturnType<typeof setTimeout> | null = null
  private downloadRetryAttempt = 0
  private downloadRetryTimer: ReturnType<typeof setTimeout> | null = null
  private downloadRetryPending = false
  private downloadErrorHandled = false

  private installStarted = false
  private installTimer: ReturnType<typeof setTimeout> | null = null

  private readonly listeners: Array<{ event: string; handler: (...args: never[]) => void }> = []

  constructor(options: UpdateServiceOptions) {
    this.runtime = options.runtime
    this.adapter = options.adapter
    this.onState = options.onState
    this.logger = options.logger ?? DEFAULT_LOGGER
    this.autoCheckDelayMs = options.autoCheckDelayMs ?? 1500
    this.checkTimeoutMs = options.checkTimeoutMs ?? 20_000
    this.downloadIdleTimeoutMs = options.downloadIdleTimeoutMs ?? 90_000
    this.downloadRetryDelaysMs = options.downloadRetryDelaysMs ?? [2000, 5000]
    this.installWatchdogMs = options.installWatchdogMs ?? 30_000

    this.support = getUpdateSupport(this.runtime)
    const currentVersion = normalizeVersion(this.runtime.currentVersion) ?? this.runtime.currentVersion
    this.state = {
      phase: this.support.supported ? 'idle' : 'unsupported',
      currentVersion,
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      releaseDate: null,
      progress: null,
      transferred: null,
      total: null,
      bytesPerSecond: null,
      error: null,
      errorCode: null,
      source: 'auto',
      supported: this.support.supported,
      unsupportedReason: this.support.reason,
      manualUrl: UPDATE_MANUAL_URL
    }

    this.attachAdapter()
  }

  /** 当前状态快照（跨 IPC 传输，必须可序列化） */
  getState(): UpdateState {
    return { ...this.state }
  }

  /**
   * 渲染层首屏就绪后调用；每次启动最多自动检查一次。
   * 重复调用（StrictMode、页面刷新）不会重复请求。
   */
  rendererReady(): UpdateState {
    if (this.disposed || this.autoCheckScheduled) return this.getState()
    this.autoCheckScheduled = true
    if (!this.support.supported) return this.getState()

    this.autoCheckTimer = setTimeout(() => {
      this.autoCheckTimer = null
      // 走 check() 的并发守卫：用户若已在自动检查前手动检查，不再发第二个请求
      if (!this.disposed) this.check('auto')
    }, this.autoCheckDelayMs)
    return this.getState()
  }

  /** 手动检查（设置页/错误重试） */
  check(source: UpdateSource = 'manual'): UpdateState {
    if (source === 'auto' && this.autoCheckDone) return this.getState()
    if (source === 'auto') this.autoCheckDone = true
    if (!this.support.supported || this.disposed) return this.getState()
    if (this.checkInFlight) return this.getState()
    if (
      this.state.phase === 'downloading' ||
      this.state.phase === 'downloaded' ||
      this.state.phase === 'installing'
    ) {
      return this.getState()
    }

    void this.checkInternal(source === 'auto' ? 'auto' : 'manual')
    return this.getState()
  }

  /** 用户确认后下载；下载完成后停在 downloaded，等待显式安装 */
  download(): UpdateState {
    if (this.disposed || !this.support.supported) return this.getState()
    if (this.downloadInFlight) return this.getState()
    if (!canDownloadUpdate(this.state)) return this.getState()

    this.downloadInFlight = true
    this.downloadAborted = false
    this.checkTimedOut = false
    this.downloadRetryAttempt = 0
    this.downloadErrorHandled = false
    this.downloadRetryPending = false
    this.clearDownloadRetryTimer()
    this.startDownloadAttempt()
    return this.getState()
  }

  /** 开始一次下载尝试；失败后由 handleDownloadFailure 决定是否延时重试 */
  private startDownloadAttempt(): void {
    if (this.disposed || !this.downloadInFlight) return

    this.downloadAborted = false
    this.downloadErrorHandled = false
    this.downloadRetryPending = false
    const token = new CancellationToken()
    this.downloadToken = token
    this.patch({
      phase: 'downloading',
      source: 'download',
      progress: 0,
      transferred: 0,
      total: null,
      bytesPerSecond: null,
      error: null,
      errorCode: null
    })
    this.armDownloadIdleTimer(token)

    void this.adapter
      .downloadUpdate(token)
      .then(() => {
        if (this.disposed || this.downloadAborted) return
        // 事件通常会先到；若适配器只返回文件列表，则在此收敛状态
        if (this.state.phase === 'downloading') {
          this.downloadInFlight = false
          this.downloadRetryPending = false
          this.clearDownloadIdleTimer()
          this.patch({ phase: 'downloaded', progress: 1 })
        }
      })
      .catch((error) => {
        if (this.disposed || this.downloadAborted) return
        if (this.state.phase === 'downloading') this.handleDownloadFailure(error, token)
      })
      .finally(() => {
        if (this.downloadToken === token) this.downloadToken = null
        // 重试等待期间保持 downloadInFlight，阻止重复下载；失败/成功路径会自行清理计时器
        if (!this.downloadInFlight) this.clearDownloadIdleTimer()
      })
  }

  /**
   * 下载失败处理：网络抖动自动重试（默认 2s/5s），显式拒绝/校验失败/磁盘错误直接报错。
   * error 事件与 Promise catch 可能先后到达，用 downloadErrorHandled 保证只处理一次。
   */
  private handleDownloadFailure(error: unknown, token: CancellationToken | null): void {
    if (this.disposed || this.downloadAborted) return
    if (token && this.downloadToken && token !== this.downloadToken) return
    if (this.downloadErrorHandled) return
    this.downloadErrorHandled = true
    this.clearDownloadIdleTimer()

    const retryable = isRetryableUpdateDownloadError(error)
    const delay = this.downloadRetryDelaysMs[this.downloadRetryAttempt]
    if (retryable && delay !== undefined) {
      this.downloadRetryAttempt += 1
      this.downloadRetryPending = true
      this.logger.warn(
        `download failed; retry ${this.downloadRetryAttempt}/${this.downloadRetryDelaysMs.length} in ${delay}ms: ${errorText(error)}`
      )
      // 保持 downloading，重置进度让用户看到新一次尝试；重试耗尽后才进入 error
      this.patch({
        phase: 'downloading',
        source: 'download',
        progress: 0,
        transferred: 0,
        total: null,
        bytesPerSecond: null,
        error: null,
        errorCode: null
      })
      this.downloadRetryTimer = setTimeout(() => {
        this.downloadRetryTimer = null
        if (this.disposed || !this.downloadInFlight || this.state.phase !== 'downloading') return
        this.startDownloadAttempt()
      }, delay)
      return
    }

    this.downloadInFlight = false
    this.downloadRetryPending = false
    this.fail('download-failed', error, 'download')
  }

  /** 用户确认后退出并安装；安装器启动失败会回落到 error 状态 */
  install(): UpdateState {
    if (this.disposed || !this.support.supported) return this.getState()
    if (!canInstallUpdate(this.state) || this.installStarted) return this.getState()

    this.installStarted = true
    this.patch({ phase: 'installing', source: 'install', error: null, errorCode: null })

    // 让 IPC 响应先回到渲染层，再触发窗口关闭
    setImmediate(() => {
      if (this.disposed) return
      try {
        this.adapter.quitAndInstall(false, true)
      } catch (error) {
        this.installStarted = false
        this.fail('install-failed', error, 'install')
        return
      }

      this.installTimer = setTimeout(() => {
        this.installTimer = null
        if (this.disposed) return
        // 进程还在说明安装器没有正常接管；恢复可重试状态
        this.installStarted = false
        this.fail('install-failed', 'installer did not start', 'install')
      }, this.installWatchdogMs)
    })

    return this.getState()
  }

  /** 应用退出或测试结束时释放监听与计时器 */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.autoCheckTimer) clearTimeout(this.autoCheckTimer)
    if (this.checkTimer) clearTimeout(this.checkTimer)
    if (this.downloadIdleTimer) clearTimeout(this.downloadIdleTimer)
    if (this.downloadRetryTimer) clearTimeout(this.downloadRetryTimer)
    if (this.installTimer) clearTimeout(this.installTimer)
    this.autoCheckTimer = null
    this.checkTimer = null
    this.downloadIdleTimer = null
    this.downloadRetryTimer = null
    this.installTimer = null
    this.downloadToken?.cancel()

    for (const { event, handler } of this.listeners) {
      if (this.adapter.off) this.adapter.off(event, handler)
      else this.adapter.removeListener?.(event, handler)
    }
    this.listeners.length = 0
  }

  private async checkInternal(source: Exclude<UpdateSource, 'download' | 'install'>): Promise<void> {
    if (this.disposed || !this.support.supported) return

    this.checkInFlight = true
    this.checkTimedOut = false
    this.checkSource = source
    const token = ++this.checkToken
    this.patch({ phase: 'checking', source, error: null, errorCode: null })

    const timeout = new Promise<never>((_resolve, reject) => {
      this.checkTimer = setTimeout(() => {
        this.checkTimer = null
        if (token !== this.checkToken) return
        // 事件已经推进状态（available/up-to-date）时，不再用超时覆盖结果
        if (!this.checkInFlight || this.state.phase !== 'checking') return
        this.checkTimedOut = true
        this.checkInFlight = false
        this.patch({
          phase: 'error',
          source,
          error: 'update check timed out',
          errorCode: 'check-timeout'
        })
        reject(new Error('update check timed out'))
      }, this.checkTimeoutMs)
    })

    try {
      const result = await Promise.race([this.adapter.checkForUpdates(), timeout])
      if (this.disposed || token !== this.checkToken) return
      this.clearCheckTimer()
      this.checkInFlight = false
      if (this.checkTimedOut) return

      // 正常情况下事件已推进状态；没有事件时用 checkForUpdates 的返回值兜底
      if (this.state.phase === 'checking') {
        const extracted = extractCheckResult(result)
        if (extracted) {
          if (extracted.available && extracted.info) this.applyAvailable(extracted.info, source)
          else this.applyUpToDate(source)
        } else {
          this.applyUpToDate(source)
        }
      }
    } catch (error) {
      this.clearCheckTimer()
      if (this.disposed || token !== this.checkToken) return
      if (this.checkTimedOut) return
      // 事件已先行写入 error/available 时避免重复覆盖
      if (!this.checkInFlight || this.state.phase !== 'checking') return
      this.checkInFlight = false
      this.fail('check-failed', error, source)
    }
  }

  private attachAdapter(): void {
    if (this.initialized) return
    this.initialized = true

    this.adapter.autoDownload = false
    this.adapter.autoInstallOnAppQuit = false
    this.adapter.allowPrerelease = false
    this.adapter.allowDowngrade = false
    this.adapter.logger = this.logger

    this.addListener('checking-for-update', () => {
      if (this.checkTimedOut || this.disposed) return
      this.patch({
        phase: 'checking',
        source: this.checkSource,
        error: null,
        errorCode: null
      })
    })
    this.addListener('update-available', (info: UpdateInfoLike) => {
      if (this.checkTimedOut || this.disposed) return
      this.clearCheckTimer()
      this.checkInFlight = false
      this.applyAvailable(info, this.checkSource)
    })
    this.addListener('update-not-available', () => {
      if (this.checkTimedOut || this.disposed) return
      this.clearCheckTimer()
      this.checkInFlight = false
      this.applyUpToDate(this.checkSource)
    })
    this.addListener('download-progress', (info: ProgressInfoLike) => {
      if (
        this.disposed ||
        this.downloadAborted ||
        this.downloadRetryPending ||
        this.state.phase !== 'downloading'
      ) {
        return
      }
      const percent = toFiniteNumber(info?.percent)
      if (percent === null) return
      const progress = Math.max(0, Math.min(1, percent / 100))
      if (this.downloadToken) this.armDownloadIdleTimer(this.downloadToken)
      this.patch({
        progress,
        transferred: toFiniteNumber(info?.transferred),
        total: toFiniteNumber(info?.total),
        bytesPerSecond: toFiniteNumber(info?.bytesPerSecond)
      })
    })
    this.addListener('update-downloaded', (info: UpdateInfoLike) => {
      if (this.disposed || this.downloadAborted) return
      this.downloadInFlight = false
      this.clearDownloadIdleTimer()
      this.applyDownloaded(info)
    })
    this.addListener('update-cancelled', () => {
      if (
        this.disposed ||
        this.downloadAborted ||
        this.downloadRetryPending ||
        this.state.phase !== 'downloading'
      ) {
        return
      }
      this.downloadInFlight = false
      this.clearDownloadIdleTimer()
      this.clearDownloadRetryTimer()
      this.patch({
        phase: 'available',
        progress: null,
        transferred: null,
        total: null,
        bytesPerSecond: null,
        source: 'download',
        error: null,
        errorCode: null
      })
    })
    this.addListener('error', (error: unknown) => {
      if (this.disposed || this.checkTimedOut) return
      if (this.state.phase === 'downloading') {
        if (this.downloadAborted || this.downloadRetryPending) return
        this.handleDownloadFailure(error, this.downloadToken)
      } else if (this.state.phase === 'installing') {
        this.installStarted = false
        this.fail('install-failed', error, 'install')
      } else if (this.state.phase === 'checking') {
        this.clearCheckTimer()
        this.checkInFlight = false
        this.fail('check-failed', error, this.checkSource)
      }
    })
  }

  private addListener(event: string, handler: (...args: never[]) => void): void {
    this.adapter.on(event, handler)
    this.listeners.push({ event, handler })
  }

  private applyAvailable(info: UpdateInfoLike, source: Exclude<UpdateSource, 'download' | 'install'>): void {
    const latest = normalizeVersion(String(info?.version ?? ''))
    if (!latest) {
      this.fail('invalid-version', 'update metadata contains an invalid version', source)
      return
    }
    if (!isNewerVersion(latest, this.state.currentVersion)) {
      // GitHub 上存在同版本/旧版本 release 时不应提示升级
      this.applyUpToDate(source)
      return
    }

    this.patch({
      phase: 'available',
      latestVersion: latest,
      releaseName: toStringOrNull(info?.releaseName) ?? latest,
      releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
      releaseDate: toStringOrNull(info?.releaseDate),
      progress: null,
      transferred: null,
      total: null,
      bytesPerSecond: null,
      error: null,
      errorCode: null,
      source
    })
  }

  private applyUpToDate(source: Exclude<UpdateSource, 'download' | 'install'>): void {
    this.patch({
      phase: 'up-to-date',
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      releaseDate: null,
      progress: null,
      transferred: null,
      total: null,
      bytesPerSecond: null,
      error: null,
      errorCode: null,
      source
    })
  }

  private applyDownloaded(info: UpdateInfoLike): void {
    if (
      this.state.phase !== 'downloading' &&
      this.state.phase !== 'downloaded'
    ) {
      return
    }
    const latest = normalizeVersion(String(info?.version ?? ''))
    this.patch({
      phase: 'downloaded',
      progress: 1,
      transferred: this.state.total ?? this.state.transferred,
      bytesPerSecond: null,
      latestVersion: latest ?? this.state.latestVersion,
      releaseName: toStringOrNull(info?.releaseName) ?? this.state.releaseName,
      releaseNotes: normalizeReleaseNotes(info?.releaseNotes) ?? this.state.releaseNotes,
      releaseDate: toStringOrNull(info?.releaseDate) ?? this.state.releaseDate,
      error: null,
      errorCode: null,
      source: 'download'
    })
  }

  private fail(code: UpdateErrorCode, error: unknown, source: UpdateSource): void {
    this.logger.warn(`${code}: ${errorText(error)}`)
    this.patch({
      phase: 'error',
      source,
      error: errorText(error),
      errorCode: code
    })
  }

  private patch(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch }
    try {
      this.onState?.(this.getState())
    } catch (error) {
      this.logger.error(`state listener failed: ${errorText(error)}`)
    }
  }

  private clearCheckTimer(): void {
    if (this.checkTimer) {
      clearTimeout(this.checkTimer)
      this.checkTimer = null
    }
  }

  /** 下载期间任何进度都会重置；长时间无进度视为连接中断，取消并恢复可重试状态 */
  private armDownloadIdleTimer(token: CancellationToken): void {
    this.clearDownloadIdleTimer()
    this.downloadIdleTimer = setTimeout(() => {
      this.downloadIdleTimer = null
      if (this.disposed || this.downloadToken !== token || this.state.phase !== 'downloading') {
        return
      }
      // 断流也按网络错误处理：能重试则重试，重试耗尽才报错
      this.handleDownloadFailure(new Error('download stalled'), token)
      try {
        token.cancel()
      } catch {
        /* 取消失败不阻塞状态恢复 */
      }
    }, this.downloadIdleTimeoutMs)
  }

  private clearDownloadIdleTimer(): void {
    if (this.downloadIdleTimer) {
      clearTimeout(this.downloadIdleTimer)
      this.downloadIdleTimer = null
    }
  }

  private clearDownloadRetryTimer(): void {
    if (this.downloadRetryTimer) {
      clearTimeout(this.downloadRetryTimer)
      this.downloadRetryTimer = null
    }
  }
}
