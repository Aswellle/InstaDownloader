import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  hasAllowedMediaExtension,
  isAllowedDownloadPath,
  isOpenableMediaPath,
  isPathInside,
  resolveAllowedDownloadPath,
  resolveOpenableMediaPath
} from '../../src/main/services/file-access'

/**
 * 渲染层 → 主进程的文件路径信任边界：
 * 字符串前缀不是包含关系；必须解析 .. 与真实路径。
 */
describe('file access policy', () => {
  const root = mkdtempSync(join(tmpdir(), 'instadown-file-access-'))
  const outsideDir = mkdtempSync(join(tmpdir(), 'instadown-file-outside-'))
  const inside = join(root, 'sub', 'photo.jpg')
  const outside = join(outsideDir, 'photo.jpg')
  const exeInside = join(root, 'sub', 'tool.exe')
  const missing = join(root, 'sub', 'missing.png')
  const siblingDir = `${root}-sibling`
  const siblingPhoto = join(siblingDir, 'photo.jpg')

  mkdirSync(join(root, 'sub'), { recursive: true })
  mkdirSync(siblingDir, { recursive: true })
  writeFileSync(inside, 'x')
  writeFileSync(outside, 'x')
  writeFileSync(exeInside, 'x')
  writeFileSync(siblingPhoto, 'x')

  const linkOutside = join(root, 'link-outside.jpg')
  let symlinksAvailable = true
  try {
    symlinkSync(outside, linkOutside, 'file')
  } catch {
    symlinksAvailable = false
  }

  it('canonical containment rejects .. traversal and siblings', () => {
    expect(isPathInside(root, inside)).toBe(true)
    expect(isPathInside(root, root)).toBe(true)
    expect(isPathInside(root, join(root, 'sub', '..', 'sub', 'photo.jpg'))).toBe(true)
    expect(isPathInside(root, join(root, 'sub', '..', '..', 'outside.jpg'))).toBe(false)
    expect(isPathInside(root, outside)).toBe(false)
    expect(isPathInside(root, join(`${root}-sibling`, 'photo.jpg'))).toBe(false)
  })

  it('allows downloadDir or exact trusted history paths only', () => {
    expect(isAllowedDownloadPath(inside, root, () => false)).toBe(true)
    expect(isAllowedDownloadPath(outside, root, () => false)).toBe(false)
    expect(isAllowedDownloadPath(outside, root, (p) => p === outside)).toBe(true)
    expect(isAllowedDownloadPath(missing, root, () => false)).toBe(false)
  })

  it('file:open additionally requires a regular media file', () => {
    expect(isOpenableMediaPath(inside, root, () => false)).toBe(true)
    expect(isOpenableMediaPath(exeInside, root, () => false)).toBe(false)
    expect(isOpenableMediaPath(outside, root, () => false)).toBe(false)
    expect(isOpenableMediaPath(outside, root, (p) => p === outside)).toBe(true)
    expect(hasAllowedMediaExtension('X.JPG')).toBe(true)
    expect(hasAllowedMediaExtension('x.exe')).toBe(false)
  })

  it('resolves to the real path so callers never act on the raw input', () => {
    const expected = realpathSync.native(inside)
    expect(resolveAllowedDownloadPath(inside, root, () => false)).toBe(expected)
    expect(resolveOpenableMediaPath(inside, root, () => false)).toBe(expected)
    expect(resolveAllowedDownloadPath(outside, root, () => false)).toBeNull()
    expect(resolveAllowedDownloadPath(outside, root, (p) => p === outside)).toBe(
      realpathSync.native(outside)
    )
  })

  it('rejects a real sibling directory with the same prefix', () => {
    expect(isPathInside(root, siblingPhoto)).toBe(false)
    expect(isAllowedDownloadPath(siblingPhoto, root, () => false)).toBe(false)
    expect(resolveAllowedDownloadPath(siblingPhoto, root, () => false)).toBeNull()
  })

  it.skipIf(!symlinksAvailable)('rejects a symlink whose target escapes the download root', () => {
    expect(isPathInside(root, linkOutside)).toBe(false)
    expect(isAllowedDownloadPath(linkOutside, root, () => false)).toBe(false)
    expect(resolveAllowedDownloadPath(linkOutside, root, () => false)).toBeNull()
    expect(isOpenableMediaPath(linkOutside, root, () => false)).toBe(false)
  })

  afterAll(() => {
    rmSync(siblingDir, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
    rmSync(outsideDir, { recursive: true, force: true })
  })
})
