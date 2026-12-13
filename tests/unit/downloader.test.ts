import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../src/main/db/database'
import { Repos } from '../../src/main/db/repos'
import { TaskManager, type EnqueueItem } from '../../src/main/services/queue'
import { isAllowedRedirectUrl, type Transport } from '../../src/main/services/downloader'

/**
 * 下载传输的可选扩展点：
 * - 现有任务默认仍发送 Instagram Referer（行为不变）；
 * - 历史任务可显式关闭该头并传入重定向白名单；
 * - 重定向校验只接受 HTTPS、无 userinfo、标准端口、精确 host。
 */

describe('isAllowedRedirectUrl', () => {
  it('精确 host 匹配；拒绝跨域、http、userinfo、非标准端口与后缀仿冒', () => {
    expect(isAllowedRedirectUrl('https://cdn.example/a.jpg', ['cdn.example'])).toBe(true)
    expect(isAllowedRedirectUrl('https://cdn.example./a.jpg', ['cdn.example'])).toBe(true)
    for (const [url, hosts] of [
      ['https://evil.example/a.jpg', ['cdn.example']],
      ['https://cdn.example.evil.test/a.jpg', ['cdn.example']],
      ['http://cdn.example/a.jpg', ['cdn.example']],
      ['https://user:not-a-real-secret@cdn.example/a.jpg', ['cdn.example']],
      ['https://cdn.example:8443/a.jpg', ['cdn.example']],
      ['not a url', ['cdn.example']]
    ] as const) {
      expect(isAllowedRedirectUrl(url, hosts), url).toBe(false)
    }
  })

  it('支持 * 子域匹配，但不允许后缀仿冒', () => {
    expect(isAllowedRedirectUrl('https://cdn.example/a.jpg', ['*.example'])).toBe(true)
    expect(isAllowedRedirectUrl('https://a.b.example/a.jpg', ['*.example'])).toBe(true)
    expect(isAllowedRedirectUrl('https://example/a.jpg', ['*.example'])).toBe(true)
    expect(isAllowedRedirectUrl('https://example.evil/a.jpg', ['*.example'])).toBe(false)
    expect(isAllowedRedirectUrl('https://notexample/a.jpg', ['*.example'])).toBe(false)
  })
})

describe('TaskManager 请求头与重定向选项', () => {
  let dir: string
  let db: ReturnType<typeof openDatabase>
  let repos: Repos

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'instadown-downloader-'))
    db = openDatabase(':memory:')
    repos = new Repos(db)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function items(n: number): EnqueueItem[] {
    return Array.from({ length: n }, (_, i) => ({
      mediaId: `m${i}`,
      url: 'https://cdn.example/x.jpg',
      author: 'a',
      type: 'image' as const,
      shortcode: 'S',
      indexNo: 1,
      destPath: join(dir, `f${i}.jpg`)
    }))
  }

  it('默认发送 Instagram Referer，并带 IG CDN 跳转白名单', async () => {
    const seen: Array<{ headers?: Record<string, string>; allowed?: readonly string[] }> = []
    const transport: Transport = async (opts) => {
      seen.push({ headers: opts.headers, allowed: opts.allowedRedirectHosts })
      opts.onResponse?.({ status: 200, total: 1 })
      opts.onData(Buffer.from('x'))
      return { status: 200, total: 1 }
    }
    const tm = new TaskManager(repos, transport)
    const [task] = tm.enqueue(items(1))
    const start = Date.now()
    while (tm.get(task.id)!.status !== 'SUCCESS') {
      if (Date.now() - start > 5000) throw new Error('timeout')
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(seen[0].headers).toEqual({ Referer: 'https://www.instagram.com/' })
    expect(seen[0].allowed).toEqual([
      'cdn.example',
      '*.cdninstagram.com',
      '*.fbcdn.net',
      '*.instagram.com'
    ])
  })

  it('历史任务：显式空请求头 + host 白名单会传到传输层', async () => {
    const seen: Array<{ headers?: Record<string, string>; allowed?: readonly string[] }> = []
    const transport: Transport = async (opts) => {
      seen.push({ headers: opts.headers, allowed: opts.allowedRedirectHosts })
      opts.onResponse?.({ status: 200, total: 1 })
      opts.onData(Buffer.from('x'))
      return { status: 200, total: 1 }
    }
    const tm = new TaskManager(repos, transport)
    const [task] = tm.enqueue([
      {
        ...items(1)[0],
        destPath: join(dir, 'hist.jpg'),
        headers: {},
        redirectAllowlist: ['cdn.example']
      }
    ])
    const start = Date.now()
    while (tm.get(task.id)!.status !== 'SUCCESS') {
      if (Date.now() - start > 5000) throw new Error('timeout')
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(seen[0].headers).toEqual({})
    expect(seen[0].allowed).toEqual(['cdn.example'])
  })
})
