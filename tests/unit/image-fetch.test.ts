import { describe, expect, it } from 'vitest'
import { fetchImageBytes, type ImageFetchInit } from '../../src/main/services/image-fetch'

const URL_OK = 'https://scontent.cdninstagram.com/v/t51/image.jpg'

function imageResponse(bytes: Uint8Array, headers: Record<string, string> = {}): Response {
  return new Response(bytes, {
    headers: { 'content-type': 'image/jpeg', ...headers }
  })
}

describe('fetchImageBytes', () => {
  it('返回图片字节，并强制 HTTPS、Referer、禁止自动跳转与超时信号', async () => {
    let seenUrl = ''
    let seenInit: ImageFetchInit | undefined
    const bytes = await fetchImageBytes(URL_OK, async (url, init) => {
      seenUrl = url
      seenInit = init
      return imageResponse(new Uint8Array([1, 2, 3]))
    })

    expect(seenUrl).toBe(URL_OK)
    expect([...bytes]).toEqual([1, 2, 3])
    expect(seenInit?.redirect).toBe('error')
    expect(seenInit?.headers.Referer).toBe('https://www.instagram.com/')
    expect(seenInit?.signal).toBeInstanceOf(AbortSignal)
  })

  it('非 HTTPS 在发起请求前就拒绝', async () => {
    let called = false
    await expect(
      fetchImageBytes('http://cdn.example.com/a.jpg', async () => {
        called = true
        return imageResponse(new Uint8Array([1]))
      })
    ).rejects.toThrow('unsupported url')
    expect(called).toBe(false)
  })

  it('拒绝非图片 Content-Type', async () => {
    await expect(
      fetchImageBytes(URL_OK, async () =>
        new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
      )
    ).rejects.toThrow('unexpected content type')
  })

  it('Content-Length 超限时在读取前拒绝', async () => {
    await expect(
      fetchImageBytes(
        URL_OK,
        async () =>
          imageResponse(new Uint8Array([1]), {
            'content-length': String(5 * 1024 * 1024 + 1)
          }),
        { maxBytes: 5 * 1024 * 1024 }
      )
    ).rejects.toThrow('image too large')
  })

  it('缺少 Content-Length 时按实际流式字节截断', async () => {
    await expect(
      fetchImageBytes(URL_OK, async () => imageResponse(new Uint8Array([1, 2, 3, 4, 5])), {
        maxBytes: 4
      })
    ).rejects.toThrow('image too large')
  })

  it('HTTP 错误状态直接失败', async () => {
    await expect(
      fetchImageBytes(URL_OK, async () => new Response('nope', { status: 404 }))
    ).rejects.toThrow('HTTP 404')
  })

  it('空响应体失败而不是返回空图', async () => {
    await expect(fetchImageBytes(URL_OK, async () => new Response(null))).rejects.toThrow(
      'empty body'
    )
  })

  it('超时信号会中止等待中的请求', async () => {
    const pending = fetchImageBytes(
      URL_OK,
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason))
        }),
      { timeoutMs: 20 }
    )
    await expect(pending).rejects.toBeTruthy()
  })
})
