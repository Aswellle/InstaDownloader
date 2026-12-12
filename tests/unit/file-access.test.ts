import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  hasAllowedMediaExtension,
  isAllowedDownloadPath,
  isOpenableMediaPath,
  isPathInside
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

  mkdirSync(join(root, 'sub'), { recursive: true })
  writeFileSync(inside, 'x')
  writeFileSync(outside, 'x')
  writeFileSync(exeInside, 'x')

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

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
    rmSync(outsideDir, { recursive: true, force: true })
  })
})
