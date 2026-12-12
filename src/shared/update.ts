/**
 * 应用内更新：共享类型、版本比较与运行环境判定。
 *
 * 该模块同时被主进程、preload 与渲染进程引用，不能依赖 Node/Electron API。
 * 版本比较与支持判定在这里保持纯函数，便于单元测试与两端复用。
 */

import { GITHUB_REPO_URL } from './repo'

/** 手动下载页：自动更新不可用或安装失败时的兜底入口 */
export const UPDATE_MANUAL_URL = `${GITHUB_REPO_URL}/releases/latest`

/** 渲染层记住「已忽略的版本」的 localStorage 键 */
export const UPDATE_DISMISS_STORAGE_KEY = 'instadown.update.dismissedVersion'

/** 更新状态机阶段 */
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'
  | 'unsupported'

/** 状态来源：区分自动检查、手动检查、下载与安装 */
export type UpdateSource = 'auto' | 'manual' | 'download' | 'install'

/** 可本地化的错误类别；渲染层据此选择文案，不直接展示原始异常 */
export type UpdateErrorCode =
  | 'check-failed'
  | 'check-timeout'
  | 'download-failed'
  | 'install-failed'
  | 'invalid-version'

/** 自动更新不可用的原因 */
export type UpdateUnsupportedReason =
  | 'development'
  | 'unpacked'
  | 'portable'
  | 'not-appimage'
  | 'platform'
  | 'disabled'

/** 主进程运行时环境（由 Electron 适配层填充） */
export interface UpdateRuntime {
  /** 当前应用版本（打包后来自 app.getVersion()） */
  currentVersion: string
  /** app.isPackaged */
  isPackaged: boolean
  /** process.platform */
  platform: string
  /** Linux AppImage 运行时由 APPIMAGE 环境变量提供 */
  appImagePath: string | null
  /** process.execPath */
  execPath: string
  /** electron-builder portable 目标会设置该环境变量 */
  portableExecutable: string | null
  /** 显式禁用开关（开发/排障用） */
  disabledByEnv: boolean
}

/** 跨进程传输的完整更新状态（可 JSON 序列化） */
export interface UpdateState {
  phase: UpdatePhase
  currentVersion: string
  latestVersion: string | null
  releaseName: string | null
  releaseNotes: string | null
  releaseDate: string | null
  /** 0..1；仅在 downloading/downloaded 阶段有意义 */
  progress: number | null
  transferred: number | null
  total: number | null
  bytesPerSecond: number | null
  /** 已清洗的错误文案（可能来自底层网络异常） */
  error: string | null
  errorCode: UpdateErrorCode | null
  source: UpdateSource
  supported: boolean
  unsupportedReason: UpdateUnsupportedReason | null
  manualUrl: string
}

/** 固定 IPC 通道名，避免主进程/preload 字符串漂移 */
export const UPDATE_CHANNELS = {
  getState: 'update:getState',
  check: 'update:check',
  download: 'update:download',
  install: 'update:install',
  rendererReady: 'update:rendererReady',
  state: 'update:state'
} as const

interface ParsedVersion {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

/**
 * 解析 SemVer（允许前导 v/V，忽略 build metadata）。
 * 仅接受 major.minor.patch 三段数字；不合法返回 null。
 */
export function parseVersion(input: string): ParsedVersion | null {
  if (typeof input !== 'string') return null
  const raw = input.trim().replace(/^[vV]/, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw)
  if (!match) return null

  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null
  }

  const prerelease = match[4] ? match[4].split('.') : []
  if (prerelease.some((part) => part.length === 0)) return null

  return { major, minor, patch, prerelease }
}

/** 规范化为 x.y.z[-pre]；非法版本返回 null */
export function normalizeVersion(input: string): string | null {
  const parsed = parseVersion(input)
  if (!parsed) return null
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`
  return parsed.prerelease.length > 0 ? `${core}-${parsed.prerelease.join('.')}` : core
}

function compareNumericIdentifier(a: string, b: string): number {
  const left = a.replace(/^0+/, '') || '0'
  const right = b.replace(/^0+/, '') || '0'
  if (left.length !== right.length) return left.length > right.length ? 1 : -1
  if (left === right) return 0
  return left > right ? 1 : -1
}

function comparePrerelease(a: string[], b: string[]): number {
  // SemVer：无预发布标识的版本高于任何预发布版本
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1

  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i += 1) {
    const left = a[i]
    const right = b[i]
    const leftNumeric = /^\d+$/.test(left)
    const rightNumeric = /^\d+$/.test(right)

    if (leftNumeric && rightNumeric) {
      const cmp = compareNumericIdentifier(left, right)
      if (cmp !== 0) return cmp
      continue
    }
    // 数字标识符优先级低于字母标识符
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
    if (left !== right) return left > right ? 1 : -1
  }

  if (a.length === b.length) return 0
  return a.length > b.length ? 1 : -1
}

/**
 * 比较两个版本。
 * 返回 1（a 更新）、-1（a 更旧）、0（相同）；任一版本非法返回 null。
 */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return null

  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  return comparePrerelease(left.prerelease, right.prerelease)
}

/** latest 是否严格新于 current；非法版本一律视为「不是更新」 */
export function isNewerVersion(latest: string, current: string): boolean {
  const cmp = compareVersions(latest, current)
  return cmp !== null && cmp > 0
}

/** 是否满足自动更新的运行环境 */
export function getUpdateSupport(runtime: UpdateRuntime): {
  supported: boolean
  reason: UpdateUnsupportedReason | null
} {
  if (runtime.disabledByEnv) return { supported: false, reason: 'disabled' }
  if (!runtime.isPackaged) return { supported: false, reason: 'development' }
  if (runtime.portableExecutable) return { supported: false, reason: 'portable' }
  if (isUnpackedBuildPath(runtime.execPath)) return { supported: false, reason: 'unpacked' }

  if (runtime.platform !== 'win32' && runtime.platform !== 'darwin' && runtime.platform !== 'linux') {
    return { supported: false, reason: 'platform' }
  }
  // electron-updater 的 AppImage 更新依赖 APPIMAGE 运行时路径
  if (runtime.platform === 'linux' && !runtime.appImagePath) {
    return { supported: false, reason: 'not-appimage' }
  }
  return { supported: true, reason: null }
}

/**
 * `npm run dist:dir` / 解包目录不能走真实更新（缺少安装器与 app-update.yml）。
 * 只匹配 electron-builder 的 release/<version>/<target> 目录，避免误伤正常安装路径。
 */
function isUnpackedBuildPath(execPath: string): boolean {
  return /[\\/]release[\\/][^\\/]+[\\/](?:win-unpacked|linux-unpacked|mac(?:-arm64|-x64)?)[\\/]/i.test(
    execPath
  )
}

/** 下载按钮是否可用 */
export function canDownloadUpdate(state: UpdateState): boolean {
  return state.supported && (state.phase === 'available' || state.phase === 'error') && !!state.latestVersion
}

/** 安装按钮是否可用（安装器启动失败后允许重试） */
export function canInstallUpdate(state: UpdateState): boolean {
  return (
    state.supported &&
    (state.phase === 'downloaded' ||
      (state.phase === 'error' && state.errorCode === 'install-failed'))
  )
}

/** 检查按钮是否可用（下载/安装期间禁止并发检查） */
export function canCheckForUpdates(state: UpdateState): boolean {
  return (
    state.supported &&
    state.phase !== 'checking' &&
    state.phase !== 'downloading' &&
    state.phase !== 'downloaded' &&
    state.phase !== 'installing'
  )
}

/** 渲染层 localStorage 的最小接口（测试可注入内存实现） */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 读取「已忽略版本」；存储不可用或值非法时返回 null */
export function readDismissedVersion(storage: StorageLike | null | undefined): string | null {
  try {
    const raw = storage?.getItem(UPDATE_DISMISS_STORAGE_KEY) ?? null
    return raw ? normalizeVersion(raw) : null
  } catch {
    return null
  }
}

/** 记住「已忽略版本」；仅保存规范化版本号 */
export function writeDismissedVersion(
  storage: StorageLike | null | undefined,
  version: string | null
): void {
  try {
    if (!storage) return
    if (version === null) storage.removeItem(UPDATE_DISMISS_STORAGE_KEY)
    else storage.setItem(UPDATE_DISMISS_STORAGE_KEY, normalizeVersion(version) ?? version)
  } catch {
    /* 隐私模式/配额异常时静默降级为「不记住」 */
  }
}

/**
 * 横幅可见性：
 * - available 仅在未被忽略时显示；下一版本号不同会重新显示；
 * - 用户已开始下载/已下载/安装中，始终显示（避免把进度藏掉）；
 * - 自动检查失败不打扰用户（设置页仍可看到）；用户主动触发的失败才显示。
 */
export function isUpdateBannerVisible(
  state: UpdateState,
  dismissedVersion: string | null,
  hiddenForSession = false
): boolean {
  if (hiddenForSession) return false
  switch (state.phase) {
    case 'available':
      return !!state.latestVersion && state.latestVersion !== dismissedVersion
    case 'downloading':
    case 'downloaded':
    case 'installing':
      return true
    case 'error':
      return state.source !== 'auto'
    default:
      return false
  }
}

/** 把 electron-updater 的 releaseNotes（string | ReleaseNoteInfo[]）转为纯文本 */
export function normalizeReleaseNotes(notes: unknown): string | null {
  let text: string | null = null

  if (typeof notes === 'string') {
    text = notes
  } else if (Array.isArray(notes)) {
    const parts = notes
      .map((entry) => {
        if (typeof entry === 'string') return entry
        if (entry && typeof entry === 'object' && 'note' in entry) {
          const note = (entry as { note?: unknown }).note
          return typeof note === 'string' ? note : null
        }
        return null
      })
      .filter((part): part is string => !!part && part.trim().length > 0)
    text = parts.length > 0 ? parts.join('\n\n') : null
  }

  if (!text) return null
  // 更新说明只做纯文本展示；去掉控制字符并限制长度，避免异常元数据撑爆 IPC/UI
  const cleaned = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
  if (!cleaned) return null
  return cleaned.length > 4000 ? `${cleaned.slice(0, 4000)}…` : cleaned
}
