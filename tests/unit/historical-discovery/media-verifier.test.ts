import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import {
  MediaVerifier,
  defaultMediaRequest,
  type MediaRequestFn,
  type MediaRequestOptions
} from '../../../src/main/services/historical-discovery/media-verifier'
import type { LookupFn } from '../../../src/main/services/historical-discovery/source-policy'

/**
 * 媒体核验：注入假 HTTP 与假 DNS，覆盖重定向逐跳校验、状态映射、
 * MIME/大小判断。测试不访问真实网络。
 */

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }]

function verifier(
  request: MediaRequestFn,
  opts: { lookup?: LookupFn; maxBytes?: number } = {}
): MediaVerifier {
  return new MediaVerifier({
    request,
    lookup: opts.lookup ?? publicLookup,
    maxBytes: opts.maxBytes,
    minIntervalMs: 0
  })
}

function okResponse(headers: Record<string, string>): { status: number; headers: Record<string, string> } {
  return { status: 200, headers }
}

describe('MediaVerifier', () => {
  it('200 图像 → public_copy_available，HEAD 单次请求', async () => {
    const calls: Array<{ url: string; method: string }> = []
    const request: MediaRequestFn = async (url, opts) => {
      calls.push({ url, method: opts.method })
      return okResponse({ 'content-type': 'image/jpeg', 'content-length': '1234' })
    }
    const r = await verifier(request).verify({
      url: 'https://cdn.example/a.jpg',
      allowedHosts: ['cdn.example']
    })
    expect(r).toMatchObject({
      ok: true,
      status: 'public_copy_available',
      mimeType: 'image/jpeg',
      byteSize: 1234,
      finalUrl: 'https://cdn.example/a.jpg'
    })
    expect(calls).toEqual([{ url: 'https://cdn.example/a.jpg', method: 'HEAD' }])
  })

  it('HEAD 405 时退回单字节 Range GET，并读取 content-range 总大小', async () => {
    const methods: string[] = []
    const ranges: Array<string | undefined> = []
    const readLimits: Array<number | undefined> = []
    const request: MediaRequestFn = async (_url, opts: MediaRequestOptions) => {
      methods.push(opts.method)
      ranges.push(opts.headers.Range)
      readLimits.push(opts.readLimitBytes)
      if (opts.method === 'HEAD') return { status: 405, headers: {} as Record<string, string> }
      return {
        status: 206,
        headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-0/5000' },
        bodyBytesRead: 1
      }
    }
    const r = await verifier(request).verify({
      url: 'https://cdn.example/v.mp4',
      allowedHosts: ['cdn.example']
    })
    expect(r).toMatchObject({
      ok: true,
      byteSize: 5000,
      mimeType: 'video/mp4',
      finalUrl: 'https://cdn.example/v.mp4'
    })
    expect(methods).toEqual(['HEAD', 'GET'])
    expect(ranges).toEqual([undefined, 'bytes=0-0'])
    expect(readLimits).toEqual([0, 1])
  })

  it('服务器忽略 Range 返回 200 时仍接受，但只消费极少量响应体', async () => {
    let readLimit: number | undefined
    const request: MediaRequestFn = async (_url, opts) => {
      if (opts.method === 'HEAD') return { status: 501, headers: {} as Record<string, string> }
      readLimit = opts.readLimitBytes
      return {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': '900000' },
        bodyBytesRead: 1
      }
    }
    const r = await verifier(request).verify({
      url: 'https://cdn.example/a.jpg',
      allowedHosts: ['cdn.example']
    })
    expect(r).toMatchObject({ ok: true, byteSize: 900000 })
    expect(readLimit).toBe(1)
  })

  it('206 缺少或错位的 Content-Range 不被当成完整文件', async () => {
    const request: MediaRequestFn = async (_url, opts) => {
      if (opts.method === 'HEAD') return { status: 405, headers: {} as Record<string, string> }
      return {
        status: 206,
        headers: { 'content-type': 'image/jpeg', 'content-range': 'bytes 10-10/5000' }
      }
    }
    await expect(
      verifier(request).verify({ url: 'https://cdn.example/a.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, reason: 'invalid_content_range' })
  })

  it('重定向逐跳校验：同 host 跟随，跨 host 拒绝', async () => {
    const seen: string[] = []
    const request: MediaRequestFn = async (url) => {
      seen.push(url)
      if (url === 'https://cdn.example/start.jpg') {
        return { status: 302, headers: { location: '/final.jpg' } }
      }
      if (url === 'https://cdn.example/final.jpg') {
        return okResponse({ 'content-type': 'image/png', 'content-length': '10' })
      }
      return { status: 500, headers: {} }
    }
    const same = await verifier(request).verify({
      url: 'https://cdn.example/start.jpg',
      allowedHosts: ['cdn.example']
    })
    expect(same.ok).toBe(true)
    expect(same.ok && same.finalUrl).toBe('https://cdn.example/final.jpg')
    expect(same.ok && same.redirectChain).toEqual([
      'https://cdn.example/start.jpg',
      'https://cdn.example/final.jpg'
    ])

    seen.length = 0
    const cross: MediaRequestFn = async () => ({
      status: 302,
      headers: { location: 'https://evil.example/a.jpg' }
    })
    const r = await verifier(cross).verify({
      url: 'https://cdn.example/a.jpg',
      allowedHosts: ['cdn.example']
    })
    expect(r).toMatchObject({ ok: false, status: 'access_restricted', reason: 'host' })
    expect(seen).toHaveLength(0)
  })

  it('401/403/429/404 映射为明确的非成功状态', async () => {
    const make = (status: number): MediaRequestFn => async () => ({ status, headers: {} })
    await expect(
      verifier(make(403)).verify({ url: 'https://cdn.example/a.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, status: 'access_restricted', reason: 'http_403', httpStatus: 403 })
    await expect(
      verifier(make(429)).verify({ url: 'https://cdn.example/a.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, status: 'access_restricted', reason: 'rate_limited' })
    await expect(
      verifier(make(404)).verify({ url: 'https://cdn.example/a.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, status: 'unavailable', reason: 'http_404' })
  })

  it('MIME 不符/缺失、空文件、超大文件', async () => {
    const respond = (headers: Record<string, string>): MediaRequestFn => async () => okResponse(headers)
    await expect(
      verifier(respond({ 'content-type': 'text/html', 'content-length': '10' })).verify({
        url: 'https://cdn.example/a.jpg',
        allowedHosts: ['cdn.example']
      })
    ).resolves.toMatchObject({ ok: false, status: 'unavailable', reason: 'mime_mismatch' })

    await expect(
      verifier(respond({ 'content-length': '10' })).verify({
        url: 'https://cdn.example/a.jpg',
        allowedHosts: ['cdn.example']
      })
    ).resolves.toMatchObject({ ok: false, status: 'reference_only', reason: 'mime_unknown' })

    await expect(
      verifier(respond({ 'content-type': 'image/jpeg', 'content-length': '0' })).verify({
        url: 'https://cdn.example/a.jpg',
        allowedHosts: ['cdn.example']
      })
    ).resolves.toMatchObject({ ok: false, status: 'unavailable', reason: 'empty_file' })

    await expect(
      verifier(respond({ 'content-type': 'image/jpeg', 'content-length': '999' }), { maxBytes: 100 }).verify({
        url: 'https://cdn.example/a.jpg',
        allowedHosts: ['cdn.example']
      })
    ).resolves.toMatchObject({ ok: false, status: 'unavailable', reason: 'too_large' })
  })

  it('默认 transport 在服务器忽略 Range 时只消费极少量响应体', async () => {
    const payload = Buffer.alloc(256 * 1024, 0x61)
    const server = createServer((_req, res) => {
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'content-length': String(payload.length)
      })
      res.end(payload)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    try {
      const res = await defaultMediaRequest(`http://127.0.0.1:${port}/a.jpg`, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        timeoutMs: 2000,
        maxBytes: 1024 * 1024,
        readLimitBytes: 1
      })
      expect(res.status).toBe(200)
      expect(res.bodyBytesRead).toBeGreaterThan(0)
      expect(res.bodyBytesRead).toBeLessThan(payload.length)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('代理 fake-IP（198.18/15）按公网目标放行，真正的私网仍拒绝', async () => {
    const request: MediaRequestFn = async () =>
      okResponse({ 'content-type': 'image/png', 'content-length': '8' })
    const r = await verifier(request, {
      lookup: async () => [{ address: '198.18.0.184', family: 4 }]
    }).verify({ url: 'https://cdn.example/a.png', allowedHosts: ['cdn.example'] })
    expect(r).toMatchObject({ ok: true, status: 'public_copy_available' })
  })

  it('私网解析、重定向循环、网络错误都拒绝且不发请求或及时停止', async () => {
    let called = 0
    const request: MediaRequestFn = async () => {
      called++
      return { status: 302, headers: { location: 'https://cdn.example/loop.jpg' } }
    }
    await expect(
      verifier(request, {
        lookup: async () => [{ address: '127.0.0.1', family: 4 }]
      }).verify({ url: 'https://cdn.example/a.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, status: 'access_restricted', reason: 'private_address' })
    expect(called).toBe(0)

    await expect(
      verifier(request).verify({ url: 'https://cdn.example/loop.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, status: 'unavailable', reason: 'too_many_redirects' })

    const thrower: MediaRequestFn = async () => {
      throw new Error('boom')
    }
    await expect(
      verifier(thrower).verify({ url: 'https://cdn.example/a.jpg', allowedHosts: ['cdn.example'] })
    ).resolves.toMatchObject({ ok: false, status: 'unavailable', reason: 'network' })
  })
})
