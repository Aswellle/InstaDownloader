import { existsSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'

/**
 * 本地文件访问策略（IPC file:open / file:reveal 与 instadown-file 协议共用）。
 *
 * 渲染层是较低信任方：不能仅凭字符串前缀判断路径在下载目录内。
 * `downloadDir/../outside.exe` 通过 startsWith 检查，但 shell.openPath 会
 * 解析 `..` 并以系统默认程序打开（Windows 下 .exe 直接执行）。
 * 因此先 realpath 规范化（同时解析符号链接），再用 path.relative 判断
 * 真实包含关系；打开动作另外限制为媒体扩展名与普通文件。
 */

const MEDIA_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.heic',
  '.bmp',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm'
])

export function hasAllowedMediaExtension(path: string): boolean {
  return MEDIA_EXTENSIONS.has(extname(path).toLowerCase())
}

export function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** target 的真实路径是否位于 root 的真实路径内（含 root 自身） */
export function isPathInside(root: string, target: string): boolean {
  if (!root || !target) return false
  try {
    const realRoot = realpathSync.native(resolve(root))
    const realTarget = realpathSync.native(resolve(target))
    const rel = relative(realRoot, realTarget)
    if (rel === '') return true
    const normalized = process.platform === 'win32' ? rel.toLowerCase() : rel
    return normalized !== '..' && !normalized.startsWith(`..${sep}`) && !isAbsolute(rel)
  } catch {
    return false
  }
}

/**
 * 允许访问的下载路径：真实位于当前下载目录内，或精确命中历史记录。
 * 历史路径由应用自身写入数据库，渲染层无法新增，因此作为可信来源。
 */
export function isAllowedDownloadPath(
  path: string,
  downloadDir: string | null | undefined,
  isHistoryPath: (path: string) => boolean
): boolean {
  if (typeof path !== 'string' || path.length === 0 || path.length > 4096) return false
  try {
    if (!existsSync(path)) return false
  } catch {
    return false
  }
  if (isHistoryPath(path)) return true
  return !!downloadDir && isPathInside(downloadDir, path)
}

/** 允许 shell.openPath 的路径：已知下载路径 + 普通文件 + 媒体扩展名 */
export function isOpenableMediaPath(
  path: string,
  downloadDir: string | null | undefined,
  isHistoryPath: (path: string) => boolean
): boolean {
  return (
    isAllowedDownloadPath(path, downloadDir, isHistoryPath) &&
    isRegularFile(path) &&
    hasAllowedMediaExtension(path)
  )
}
