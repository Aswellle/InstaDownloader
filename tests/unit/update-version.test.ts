import { describe, expect, it } from 'vitest'
import {
  canCheckForUpdates,
  canDownloadUpdate,
  canInstallUpdate,
  compareVersions,
  getUpdateSupport,
  isNewerVersion,
  isUpdateBannerVisible,
  normalizeReleaseNotes,
  normalizeVersion,
  readDismissedVersion,
  writeDismissedVersion,
  type StorageLike,
  type UpdateRuntime,
  type UpdateState
} from '@shared/update'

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

function state(overrides: Partial<UpdateState> = {}): UpdateState {
  return {
    phase: 'idle',
    currentVersion: '0.6.0',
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
    supported: true,
    unsupportedReason: null,
    manualUrl: 'https://github.com/Aswellle/InstaDownloader/releases/latest',
    ...overrides
  }
}

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    }
  }
}

describe('版本比较', () => {
  it('识别普通版本升级', () => {
    expect(isNewerVersion('0.7.0', '0.6.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true)
    expect(isNewerVersion('0.6.0', '0.6.0')).toBe(false)
    expect(isNewerVersion('0.5.9', '0.6.0')).toBe(false)
  })

  it('允许 v/V 前缀与 build metadata', () => {
    expect(normalizeVersion('v1.2.3')).toBe('1.2.3')
    expect(normalizeVersion('V1.2.3+build.7')).toBe('1.2.3')
    expect(isNewerVersion('v1.2.4', 'v1.2.3')).toBe(true)
  })

  it('按 SemVer 处理预发布版本', () => {
    expect(isNewerVersion('1.0.0', '1.0.0-beta.9')).toBe(true)
    expect(isNewerVersion('1.0.0-beta.10', '1.0.0-beta.2')).toBe(true)
    expect(isNewerVersion('1.0.0-beta.2', '1.0.0-beta.10')).toBe(false)
    expect(isNewerVersion('1.0.0-alpha.1', '1.0.0-alpha.beta')).toBe(false)
    expect(isNewerVersion('1.0.0-alpha.beta', '1.0.0-alpha.1')).toBe(true)
    expect(isNewerVersion('1.0.0-alpha', '1.0.0-alpha.1')).toBe(false)
  })

  it('非法版本不视为更新', () => {
    expect(compareVersions('abc', '1.0.0')).toBeNull()
    expect(compareVersions('1.0', '1.0.0')).toBeNull()
    expect(compareVersions('1.0.0.0', '1.0.0')).toBeNull()
    expect(isNewerVersion('', '1.0.0')).toBe(false)
    expect(normalizeVersion('1.0.0-')).toBeNull()
  })

  it('数字标识符按数值而非字典序比较', () => {
    expect(compareVersions('1.0.0-2', '1.0.0-10')).toBe(-1)
    expect(compareVersions('1.0.0-010', '1.0.0-2')).toBe(1)
  })
})

describe('运行环境支持判定', () => {
  it('打包后的三平台支持自动更新', () => {
    expect(getUpdateSupport(runtime()).supported).toBe(true)
    expect(getUpdateSupport(runtime({ platform: 'darwin' })).supported).toBe(true)
    expect(
      getUpdateSupport(runtime({ platform: 'linux', appImagePath: '/tmp/App.AppImage' })).supported
    ).toBe(true)
  })

  it('开发模式 / 便携版 / 免安装目录不支持', () => {
    expect(getUpdateSupport(runtime({ isPackaged: false })).reason).toBe('development')
    expect(getUpdateSupport(runtime({ portableExecutable: 'C:\\App.exe' })).reason).toBe('portable')
    expect(
      getUpdateSupport(runtime({ execPath: 'D:\\repo\\release\\0.6.0\\win-unpacked\\App.exe' }))
        .reason
    ).toBe('unpacked')
    expect(
      getUpdateSupport(runtime({ platform: 'darwin', execPath: '/repo/release/0.6.0/mac-arm64/App.app/Contents/MacOS/App' }))
        .reason
    ).toBe('unpacked')
  })

  it('Linux 非 AppImage 与未知平台不支持', () => {
    expect(getUpdateSupport(runtime({ platform: 'linux' })).reason).toBe('not-appimage')
    expect(getUpdateSupport(runtime({ platform: 'freebsd' })).reason).toBe('platform')
    expect(getUpdateSupport(runtime({ disabledByEnv: true })).reason).toBe('disabled')
  })
})

describe('忽略版本与横幅可见性', () => {
  it('按版本号持久化忽略记录', () => {
    const storage = memoryStorage()
    expect(readDismissedVersion(storage)).toBeNull()
    writeDismissedVersion(storage, 'v0.7.0')
    expect(readDismissedVersion(storage)).toBe('0.7.0')
    writeDismissedVersion(storage, null)
    expect(readDismissedVersion(storage)).toBeNull()
  })

  it('存储异常时静默降级', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      }
    }
    expect(readDismissedVersion(broken)).toBeNull()
    expect(() => writeDismissedVersion(broken, '0.7.0')).not.toThrow()
  })

  it('同一版本被忽略后不显示，新版本重新显示', () => {
    const available = state({ phase: 'available', latestVersion: '0.7.0' })
    expect(isUpdateBannerVisible(available, null)).toBe(true)
    expect(isUpdateBannerVisible(available, '0.7.0')).toBe(false)
    expect(isUpdateBannerVisible(available, '0.6.9')).toBe(true)
    expect(isUpdateBannerVisible(available, '0.7.0', true)).toBe(false)
  })

  it('下载/安装阶段始终显示，自动检查失败不打扰', () => {
    expect(isUpdateBannerVisible(state({ phase: 'downloading' }), '0.7.0')).toBe(true)
    expect(isUpdateBannerVisible(state({ phase: 'downloaded' }), '0.7.0')).toBe(true)
    expect(isUpdateBannerVisible(state({ phase: 'installing' }), '0.7.0')).toBe(true)
    expect(
      isUpdateBannerVisible(
        state({ phase: 'error', errorCode: 'check-failed', source: 'auto' }),
        null
      )
    ).toBe(false)
    expect(
      isUpdateBannerVisible(
        state({ phase: 'error', errorCode: 'check-failed', source: 'manual' }),
        null
      )
    ).toBe(true)
  })

  it('动作可用性随阶段变化', () => {
    expect(canDownloadUpdate(state({ phase: 'available', latestVersion: '0.7.0' }))).toBe(true)
    expect(canDownloadUpdate(state({ phase: 'downloading' }))).toBe(false)
    expect(canInstallUpdate(state({ phase: 'downloaded' }))).toBe(true)
    expect(
      canInstallUpdate(state({ phase: 'error', errorCode: 'install-failed' }))
    ).toBe(true)
    expect(canCheckForUpdates(state({ phase: 'available' }))).toBe(true)
    expect(canCheckForUpdates(state({ phase: 'downloading' }))).toBe(false)
    expect(canCheckForUpdates(state({ phase: 'downloaded' }))).toBe(false)
  })
})

describe('更新说明清洗', () => {
  it('支持字符串与 release note 数组', () => {
    expect(normalizeReleaseNotes('  修复若干问题  ')).toBe('修复若干问题')
    expect(
      normalizeReleaseNotes([{ note: 'A' }, { note: 'B' }, { note: '' }])
    ).toBe('A\n\nB')
    expect(normalizeReleaseNotes([])).toBeNull()
    expect(normalizeReleaseNotes(null)).toBeNull()
  })

  it('去掉控制字符并限制长度', () => {
    expect(normalizeReleaseNotes('a\u0000b')).toBe('ab')
    const long = normalizeReleaseNotes('x'.repeat(5000))
    expect(long?.length).toBe(4001)
    expect(long?.endsWith('…')).toBe(true)
  })
})
