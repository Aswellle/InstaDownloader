import { isAbsolute, posix, win32 } from 'node:path'
import type { AppSettings } from '@shared/types'

/**
 * settings:set 通道的入参校验（信任边界：渲染层 → 主进程）。
 *
 * 白名单键 + 逐字段类型/量级校验：设置会持久化进 SQLite 并影响运行
 * 行为（并发数、目录、主题），被攻破的渲染层塞入越界值不应落库。
 */

/** 会话 Cookie 上限：正常 IG Cookie 远小于此值，防止 IPC/DB 被超大字符串拖垮。 */
export const MAX_SESSION_LENGTH = 16 * 1024

/** 下载目录必须是绝对本地路径；拒绝相对路径、UNC/设备路径与 NUL。 */
export function isSafeDownloadDir(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return false
  if (value.includes('\0')) return false
  if (/^[\\/]{2}/.test(value)) return false
  return isAbsolute(value) || win32.isAbsolute(value) || posix.isAbsolute(value)
}

/** 校验会话值；undefined 表示非法，null 表示退出登录。 */
export function sanitizeSessionValue(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SESSION_LENGTH) {
    return undefined
  }
  return value
}

/** 校验并归一 patch；非白名单键与类型不符的字段直接丢弃。 */
export function sanitizeSettingsPatch(patch: unknown): Partial<AppSettings> {
  if (typeof patch !== 'object' || patch == null) return {}
  const src = patch as Record<string, unknown>
  const out: Partial<AppSettings> = {}

  if (src.downloadDir !== undefined) {
    if (isSafeDownloadDir(src.downloadDir)) out.downloadDir = src.downloadDir
  }
  if (src.concurrency !== undefined) {
    if (typeof src.concurrency === 'number' && Number.isInteger(src.concurrency) && src.concurrency >= 1 && src.concurrency <= 6) {
      out.concurrency = src.concurrency
    }
  }
  for (const key of ['autoClipboard', 'warnAccountUse', 'autoCacheImages'] as const) {
    if (src[key] !== undefined) {
      if (typeof src[key] === 'boolean') out[key] = src[key]
    }
  }
  if (src.theme !== undefined) {
    if (src.theme === 'light' || src.theme === 'dark' || src.theme === 'system') {
      out.theme = src.theme
    }
  }
  return out
}
