import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import {
  UpdateService,
  isRetryableUpdateDownloadError,
  type UpdaterAdapter,
  type UpdateServiceOptions
} from '../../src/main/services/update-service'
import type { UpdateRuntime, UpdateState } from '@shared/update'

async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const started = Date.now()
  while (!cond()) {
    if (Date.now() - started > ms) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function runtime(overrides: Partial<UpdateRuntime> = {}): UpdateRuntime {
  return {
    currentVersion: '0.6.0',
    isPackaged: true,
    platform: 'win32',
    appImagePath: null,
    execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\InstaDownloader\\InstaDownloader.exe',
    portableExecutable: null,
    disabledByEnv: false,
    ...overrides
  }
}

class FakeAdapter extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = true
  allowPrerelease = true
  allowDowngrade = true
  logger: unknown = null

  checkCalls = 0
  downloadCalls = 0
  quitCalls = 0

  checkImpl: (() => Promise<unknown>) | null = null
  downloadImpl: (() => Promise<unknown>) | null = null
  quitImpl: (() => void) | null = null

  checkForUpdates(): Promise<unknown> {
    this.checkCalls += 1
    return this.checkImpl ? this.checkImpl() : Promise.resolve(null)
  }

  downloadUpdate(): Promise<unknown> {
    this.downloadCalls += 1
    return this.downloadImpl ? this.downloadImpl() : Promise.resolve([])
  }

  quitAndInstall(): void {
    this.quitCalls += 1
    this.quitImpl?.()
  }
}

function setup(
  overrides: Partial<UpdateServiceOptions> = {},
  runtimeOverrides: Partial<UpdateRuntime> = {}
) {
  const adapter = new FakeAdapter()
  const states: UpdateState[] = []
  const service = new UpdateService({
    runtime: runtime(runtimeOverrides),
    adapter: adapter as unknown as UpdaterAdapter,
    onState: (state) => states.push(state),
    autoCheckDelayMs: 0,
    checkTimeoutMs: 200,
    downloadRetryDelaysMs: [],
    installWatchdogMs: 5000,
    ...overrides
  })
  return { adapter, service, states }
}

describe('UpdateService 配置', () => {
  it('关闭自动下载/静默安装/预发布/降级', () => {
    const { adapter, service } = setup()
    expect(adapter.autoDownload).toBe(false)
    expect(adapter.autoInstallOnAppQuit).toBe(false)
    expect(adapter.allowPrerelease).toBe(false)
    expect(adapter.allowDowngrade).toBe(false)
    expect(adapter.logger).not.toBeNull()
    expect(service.getState().phase).toBe('idle')
    service.dispose()
  })

  it('初始未支持状态携带原因', () => {
    const { service } = setup({}, { isPackaged: false })
    expect(service.getState().phase).toBe('unsupported')
    expect(service.getState().unsupportedReason).toBe('development')
    service.dispose()
  })
})

describe('UpdateService 自动检查', () => {
  it('每次启动只检查一次（重复 rendererReady 去重）', async () => {
    const { adapter, service } = setup()
    service.rendererReady()
    service.rendererReady()
    await waitFor(() => adapter.checkCalls === 1)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(adapter.checkCalls).toBe(1)
    service.dispose()
  })

  it('手动检查先开始时自动检查不再发请求', async () => {
    const pending: { resolve?: (value: unknown) => void } = {}
    const { adapter, service } = setup({ autoCheckDelayMs: 20 })
    adapter.checkImpl = () =>
      new Promise((resolve) => {
        pending.resolve = resolve
      })
    service.check('manual')
    service.rendererReady()
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(adapter.checkCalls).toBe(1)
    pending.resolve?.(null)
    await waitFor(() => service.getState().phase === 'up-to-date')
    service.dispose()
  })

  it('不支持的环境不发起请求', async () => {
    const { adapter, service } = setup({}, { isPackaged: false })
    service.rendererReady()
    service.check('manual')
    service.download()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(adapter.checkCalls).toBe(0)
    expect(adapter.downloadCalls).toBe(0)
    service.dispose()
  })
})

describe('UpdateService 检查状态', () => {
  it('发现新版本并规范化版本号', async () => {
    const { adapter, service } = setup()
    service.check('manual')
    adapter.emit('checking-for-update')
    adapter.emit('update-available', {
      version: 'v0.7.0',
      releaseName: '0.7.0',
      releaseNotes: [{ note: '修复若干问题' }],
      releaseDate: '2026-12-01T00:00:00.000Z'
    })
    await waitFor(() => service.getState().phase === 'available')
    const state = service.getState()
    expect(state.latestVersion).toBe('0.7.0')
    expect(state.releaseNotes).toBe('修复若干问题')
    expect(state.source).toBe('manual')
    service.dispose()
  })

  it('同版本 / 旧版本收敛为已是最新', async () => {
    const { adapter, service } = setup()
    service.check('manual')
    adapter.emit('update-available', { version: '0.6.0' })
    await waitFor(() => service.getState().phase === 'up-to-date')
    expect(service.getState().latestVersion).toBeNull()
    service.dispose()
  })

  it('非法版本进入错误态', async () => {
    const { adapter, service } = setup()
    service.check('manual')
    adapter.emit('update-available', { version: 'not-a-version' })
    await waitFor(() => service.getState().errorCode === 'invalid-version')
    expect(service.getState().phase).toBe('error')
    service.dispose()
  })

  it('检查事件先到后，超时不会再覆盖 available', async () => {
    const { adapter, service } = setup({ checkTimeoutMs: 30 })
    adapter.checkImpl = () => new Promise(() => {})
    service.check('manual')
    adapter.emit('update-available', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'available')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(service.getState().phase).toBe('available')
    expect(service.getState().latestVersion).toBe('0.7.0')
    service.dispose()
  })

  it('错误事件只保留消息，不把堆栈写进状态', async () => {
    const { adapter, service } = setup()
    service.check('manual')
    adapter.emit(
      'error',
      new Error('offline\n    at hidden (C:\\private\\builder.js:1:1)')
    )
    await waitFor(() => service.getState().errorCode === 'check-failed')
    expect(service.getState().error).toBe('offline')
    service.dispose()
  })

  it('检查失败进入 error 且可重试', async () => {
    const { adapter, service } = setup()
    adapter.checkImpl = () => Promise.reject(new Error('offline'))
    service.check('manual')
    await waitFor(() => service.getState().errorCode === 'check-failed')
    expect(service.getState().phase).toBe('error')
    expect(service.getState().error).toContain('offline')
    service.dispose()
  })

  it('检查超时从 checking 恢复', async () => {
    const { adapter, service } = setup({ checkTimeoutMs: 25 })
    adapter.checkImpl = () => new Promise(() => {})
    service.check('manual')
    await waitFor(() => service.getState().errorCode === 'check-timeout')
    expect(service.getState().phase).toBe('error')
    service.dispose()
  })

  it('并发检查只发一次请求', async () => {
    const pending: { resolve?: (value: unknown) => void } = {}
    const { adapter, service } = setup()
    adapter.checkImpl = () =>
      new Promise((resolve) => {
        pending.resolve = resolve
      })
    service.check('manual')
    service.check('manual')
    expect(adapter.checkCalls).toBe(1)
    pending.resolve?.(null)
    await waitFor(() => service.getState().phase === 'up-to-date')
    service.dispose()
  })
})

describe('UpdateService 下载与安装', () => {
  async function available(adapter: FakeAdapter, service: UpdateService): Promise<void> {
    service.check('manual')
    adapter.emit('update-available', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'available')
  }

  it('下载进度来自适配器事件', async () => {
    const { adapter, service } = setup()
    await available(adapter, service)
    service.download()
    expect(service.getState().phase).toBe('downloading')
    adapter.emit('download-progress', {
      percent: 42.5,
      transferred: 425,
      total: 1000,
      bytesPerSecond: 2048
    })
    await waitFor(() => service.getState().progress === 0.425)
    expect(service.getState().bytesPerSecond).toBe(2048)
    adapter.emit('update-downloaded', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'downloaded')
    expect(service.getState().progress).toBe(1)
    service.dispose()
  })

  it('下载失败保留可重试版本', async () => {
    const { adapter, service } = setup()
    await available(adapter, service)
    adapter.downloadImpl = () => Promise.reject(new Error('disk full'))
    service.download()
    await waitFor(() => service.getState().errorCode === 'download-failed')
    expect(service.getState().latestVersion).toBe('0.7.0')
    expect(service.getState().error).toContain('disk full')
    service.dispose()
  })

  it('网络错误自动重试并成功', async () => {
    const { adapter, service } = setup({ downloadRetryDelaysMs: [10, 10] })
    await available(adapter, service)
    let attempts = 0
    adapter.downloadImpl = () => {
      attempts += 1
      if (attempts === 1) {
        return Promise.reject(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))
      }
      return Promise.resolve([])
    }
    service.download()
    await waitFor(() => adapter.downloadCalls === 2)
    await waitFor(() => service.getState().phase === 'downloaded')
    expect(service.getState().error).toBeNull()
    service.dispose()
  })

  it('网络错误重试耗尽后进入错误态', async () => {
    const { adapter, service } = setup({ downloadRetryDelaysMs: [10, 10] })
    await available(adapter, service)
    adapter.downloadImpl = () =>
      Promise.reject(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))
    service.download()
    await waitFor(() => service.getState().errorCode === 'download-failed')
    expect(adapter.downloadCalls).toBe(3)
    service.dispose()
  })

  it('校验失败不自动重试', async () => {
    const { adapter, service } = setup({ downloadRetryDelaysMs: [10, 10] })
    await available(adapter, service)
    adapter.downloadImpl = () => Promise.reject(new Error('sha512 checksum mismatch'))
    service.download()
    await waitFor(() => service.getState().errorCode === 'download-failed')
    expect(adapter.downloadCalls).toBe(1)
    service.dispose()
  })

  it('断流也会自动重试，重试耗尽后报错', async () => {
    const { adapter, service } = setup({
      downloadIdleTimeoutMs: 20,
      downloadRetryDelaysMs: [10]
    })
    await available(adapter, service)
    adapter.downloadImpl = () => new Promise(() => {})
    service.download()
    await waitFor(() => adapter.downloadCalls === 2)
    await waitFor(() => service.getState().errorCode === 'download-failed')
    expect(service.getState().error).toContain('stalled')
    service.dispose()
  })

  it('并发下载只发一次请求', async () => {
    const { adapter, service } = setup()
    await available(adapter, service)
    service.download()
    service.download()
    expect(adapter.downloadCalls).toBe(1)
    service.dispose()
  })

  it('下载长时间无进度时取消并恢复可重试状态', async () => {
    const { adapter, service } = setup({ downloadIdleTimeoutMs: 25 })
    await available(adapter, service)
    adapter.downloadImpl = () => new Promise(() => {})
    service.download()
    await waitFor(() => service.getState().errorCode === 'download-failed')
    expect(service.getState().phase).toBe('error')
    expect(service.getState().error).toContain('stalled')
    expect(service.getState().latestVersion).toBe('0.7.0')
    service.dispose()
  })

  it('取消下载回到可下载状态', async () => {
    const { adapter, service } = setup()
    await available(adapter, service)
    service.download()
    adapter.emit('update-cancelled', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'available')
    service.dispose()
  })

  it('安装调用 quitAndInstall 并进入 installing', async () => {
    const { adapter, service } = setup()
    await available(adapter, service)
    service.download()
    adapter.emit('update-downloaded', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'downloaded')

    service.install()
    await waitFor(() => adapter.quitCalls === 1)
    expect(service.getState().phase).toBe('installing')
    service.dispose()
  })

  it('安装器启动失败后可重试', async () => {
    const { adapter, service } = setup()
    await available(adapter, service)
    service.download()
    adapter.emit('update-downloaded', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'downloaded')

    adapter.quitImpl = () => {
      throw new Error('installer missing')
    }
    service.install()
    await waitFor(() => service.getState().errorCode === 'install-failed')
    expect(service.getState().phase).toBe('error')

    adapter.quitImpl = null
    service.install()
    await waitFor(() => adapter.quitCalls === 2)
    service.dispose()
  })

  it('没有可用版本时安装是空操作', async () => {
    const { adapter, service } = setup()
    service.install()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(adapter.quitCalls).toBe(0)
    service.dispose()
  })
})

describe('下载错误重试分类', () => {
  it('网络抖动/5xx/超时/断流可重试', () => {
    expect(isRetryableUpdateDownloadError(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true)
    expect(isRetryableUpdateDownloadError(Object.assign(new Error('x'), { statusCode: 503 }))).toBe(true)
    expect(isRetryableUpdateDownloadError(Object.assign(new Error('x'), { statusCode: 408 }))).toBe(true)
    expect(isRetryableUpdateDownloadError(new Error('socket hang up'))).toBe(true)
    expect(isRetryableUpdateDownloadError(new Error('download stalled'))).toBe(true)
    expect(isRetryableUpdateDownloadError(new Error('net::ERR_CONTENT_LENGTH_MISMATCH'))).toBe(true)
    expect(isRetryableUpdateDownloadError(new Error('net::ERR_INCOMPLETE_CHUNKED_ENCODING'))).toBe(
      true
    )
  })

  it('明确拒绝/校验失败/磁盘错误不重试', () => {
    expect(isRetryableUpdateDownloadError(Object.assign(new Error('not found'), { statusCode: 404 }))).toBe(false)
    expect(
      isRetryableUpdateDownloadError(
        Object.assign(new Error('rate limited'), { statusCode: 429, code: 'HTTP_ERROR_429' })
      )
    ).toBe(false)
    expect(isRetryableUpdateDownloadError(new Error('sha512 checksum mismatch'))).toBe(false)
    expect(
      isRetryableUpdateDownloadError(
        Object.assign(new Error('invalid signature'), { code: 'ERR_UPDATER_INVALID_SIGNATURE' })
      )
    ).toBe(false)
    expect(isRetryableUpdateDownloadError(Object.assign(new Error('disk'), { code: 'ENOSPC' }))).toBe(
      false
    )
    expect(isRetryableUpdateDownloadError(new Error('unknown error'))).toBe(false)
  })

  it('主动取消不重试', () => {
    const cancelled = new Error('cancelled')
    cancelled.name = 'CancellationError'
    expect(isRetryableUpdateDownloadError(cancelled)).toBe(false)
  })
})

describe('UpdateService 生命周期', () => {
  it('dispose 后不再接收适配器事件', async () => {
    const { adapter, service } = setup()
    service.check('manual')
    service.dispose()
    adapter.emit('update-available', { version: '0.7.0' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(service.getState().phase).toBe('checking')
  })

  it('状态回调异常不影响状态机', async () => {
    const adapter = new FakeAdapter()
    const service = new UpdateService({
      runtime: runtime(),
      adapter: adapter as unknown as UpdaterAdapter,
      onState: () => {
        throw new Error('renderer gone')
      },
      autoCheckDelayMs: 0
    })
    service.check('manual')
    adapter.emit('update-available', { version: '0.7.0' })
    await waitFor(() => service.getState().phase === 'available')
    service.dispose()
  })
})
