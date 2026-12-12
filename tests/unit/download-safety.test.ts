import { describe, expect, it } from 'vitest'
import {
  IdleWatchdog,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  isUnsafeContentType,
  looksLikeHtmlDocument,
  maxBytesForType
} from '../../src/main/services/downloader'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('download size and content-type policy', () => {
  it('caps images and videos separately', () => {
    expect(maxBytesForType('image')).toBe(MAX_IMAGE_BYTES)
    expect(maxBytesForType('video')).toBe(MAX_VIDEO_BYTES)
    expect(MAX_IMAGE_BYTES).toBeLessThan(MAX_VIDEO_BYTES)
    // 未知类型按视频上限处理，避免漏掉未来新增的媒体类型
    expect(maxBytesForType('unknown')).toBe(MAX_VIDEO_BYTES)
  })

  it('rejects error pages masquerading as media', () => {
    expect(isUnsafeContentType('text/html')).toBe(true)
    expect(isUnsafeContentType('text/html; charset=utf-8')).toBe(true)
    expect(isUnsafeContentType('APPLICATION/JSON')).toBe(true)
    expect(isUnsafeContentType('application/xhtml+xml')).toBe(true)
    expect(isUnsafeContentType('text/xml')).toBe(true)
    expect(isUnsafeContentType('application/xml')).toBe(true)
  })

  it('keeps binary/unknown CDN content types', () => {
    expect(isUnsafeContentType(null)).toBe(false)
    expect(isUnsafeContentType(undefined)).toBe(false)
    expect(isUnsafeContentType('image/jpeg')).toBe(false)
    expect(isUnsafeContentType('video/mp4')).toBe(false)
    expect(isUnsafeContentType('application/octet-stream')).toBe(false)
  })

  it('sniffs HTML error pages even when Content-Type is missing', () => {
    expect(looksLikeHtmlDocument(Buffer.from('<!DOCTYPE html><html>'))).toBe(true)
    expect(looksLikeHtmlDocument(Buffer.from('  \n<html lang="en">'))).toBe(true)
    expect(looksLikeHtmlDocument(Buffer.from('<script>alert(1)</script>'))).toBe(true)
    expect(looksLikeHtmlDocument(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(false)
    expect(looksLikeHtmlDocument(Buffer.from('not html at all'))).toBe(false)
    expect(looksLikeHtmlDocument(Buffer.alloc(0))).toBe(false)
  })
})

describe('IdleWatchdog', () => {
  it('fires after inactivity while start/touch are effective', async () => {
    let fired = 0
    const w = new IdleWatchdog(25, () => fired++)
    w.start()
    await sleep(10)
    w.touch()
    await sleep(10)
    expect(fired).toBe(0)
    await sleep(30)
    expect(fired).toBe(1)
    // 超时后只回调一次；迟到的 touch 不会重新启动计时
    w.touch()
    await sleep(30)
    expect(fired).toBe(1)
    w.stop()
  })

  it('stop prevents a pending timeout', async () => {
    let fired = 0
    const w = new IdleWatchdog(20, () => fired++)
    w.start()
    w.stop()
    await sleep(40)
    expect(fired).toBe(0)
  })

  it('does not fire before start', async () => {
    let fired = 0
    const w = new IdleWatchdog(15, () => fired++)
    w.touch()
    await sleep(30)
    expect(fired).toBe(0)
  })
})
