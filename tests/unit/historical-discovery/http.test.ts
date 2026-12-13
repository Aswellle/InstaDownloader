import { describe, expect, it } from 'vitest'
import { readTextCapped } from '../../../src/main/services/historical-discovery/http'

/**
 * 来源 HTTP 响应体上限：必须在流式读取阶段就拒绝超限内容，
 * 不能依赖 Content-Length（chunked 响应可以不带该头）。
 */

function streamed(chunks: string[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
        controller.close()
      }
    })
  )
}

describe('readTextCapped', () => {
  it('按字节上限拒绝超限的 chunked 响应', async () => {
    await expect(readTextCapped(streamed(['abc', 'def']), 5)).rejects.toMatchObject({
      code: 'HI_SOURCE_FAILED',
      message: 'response_too_large'
    })
  })

  it('恰好达到上限时正常解码', async () => {
    await expect(readTextCapped(streamed(['你', '好']), 6)).resolves.toBe('你好')
  })

  it('空响应体返回空字符串', async () => {
    await expect(readTextCapped(new Response(null), 10)).resolves.toBe('')
  })
})
