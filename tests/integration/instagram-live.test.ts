import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { WorkerManager, findPython } from '../../src/main/services/worker-manager'
import { checkRemoteImageUrl } from '../../src/main/services/remote-url-policy'
import { fetchImageBytes } from '../../src/main/services/image-fetch'
import type { MediaCollection, ProfileUser } from '@shared/types'

/**
 * 真实 Instagram 联调（默认跳过，避免 `npm test` 依赖外网/触发 IG 限流）。
 *
 * 运行：
 *   INSTADOWN_LIVE_IG=1 npx vitest run tests/integration/instagram-live.test.ts
 *
 * 可用环境变量覆盖测试输入：
 *   INSTADOWN_LIVE_POST_URL   完整帖子链接（默认使用带分享参数的链接）
 *   INSTADOWN_LIVE_USERNAME   用户名（默认 ggonekim）
 *
 * 覆盖点：完整/干净/无协议/Reel 链接与裸用户名分类、帖子 Carousel 解析、
 * 公开主页资料解析、媒体 CDN 可达性。真实 UI 流程（预览、选择、下载、
 * 历史/媒体库）由 CDP 实机脚本单独验证。
 */

const LIVE = process.env.INSTADOWN_LIVE_IG === '1'
const POST_URL =
  process.env.INSTADOWN_LIVE_POST_URL ??
  'https://www.instagram.com/p/DgWo-Hakmqt/?utm_source=ig_web_copy_link&jplx=MzRlODBiNWFlZA==&avpt=MzRlODBiNWFlZA=='
const USERNAME = process.env.INSTADOWN_LIVE_USERNAME ?? 'ggonekim'
const CLEAN_POST_URL = 'https://www.instagram.com/p/DgWo-Hakmqt/'
const NO_PROTOCOL_POST_URL = 'instagram.com/p/DgWo-Hakmqt'
const REEL_URL = 'https://www.instagram.com/reel/DgWo-Hakmqt/'
const PROFILE_URL = `https://www.instagram.com/${USERNAME}/`

describe.skipIf(!LIVE)('真实 Instagram 联调（需 INSTADOWN_LIVE_IG=1）', () => {
  let wm: WorkerManager
  let post: MediaCollection
  let user: ProfileUser

  beforeAll(async () => {
    await findPython()
    wm = new WorkerManager()
    await wm.start()
    post = await wm.call<MediaCollection>('resolve_post', { shortcode: 'DgWo-Hakmqt' }, 120_000)
    user = (await wm.call<{ user: ProfileUser }>('get_user', { username: USERNAME }, 120_000)).user
  }, 180_000)

  afterAll(async () => {
    await wm?.stop()
  })

  it('URL / 用户名输入组合分类一致', async () => {
    const cases = [
      [POST_URL, { kind: 'post', shortcode: 'DgWo-Hakmqt' }],
      [CLEAN_POST_URL, { kind: 'post', shortcode: 'DgWo-Hakmqt' }],
      [NO_PROTOCOL_POST_URL, { kind: 'post', shortcode: 'DgWo-Hakmqt' }],
      [REEL_URL, { kind: 'reel', shortcode: 'DgWo-Hakmqt' }],
      [PROFILE_URL, { kind: 'profile', username: USERNAME }],
      [USERNAME, { kind: 'profile', username: USERNAME }],
      [`@${USERNAME}`, { kind: 'profile', username: USERNAME }]
    ] as const
    for (const [input, expected] of cases) {
      const got = await wm.call<Record<string, string>>('classify_url', { url: input })
      expect(got, input).toEqual(expected)
    }
  })

  it('帖子解析返回真实 Carousel 媒体', () => {
    expect(post.author.username).toBe(USERNAME)
    expect(post.source).toEqual({ kind: 'post', shortcode: 'DgWo-Hakmqt' })
    expect(post.items.length).toBeGreaterThanOrEqual(10)
    expect(new Set(post.items.map((i) => i.id)).size).toBe(post.items.length)
    for (const item of post.items) {
      expect(item.id).toBeTruthy()
      expect(['image', 'video']).toContain(item.type)
      expect(item.url).toMatch(/^https:\/\//)
      expect(item.thumb_url).toMatch(/^https:\/\//)
      if (item.type === 'image') {
        expect(item.width).toBeGreaterThan(0)
        expect(item.height).toBeGreaterThan(0)
      }
    }
  })

  it('公开主页资料解析', () => {
    expect(user.username).toBe(USERNAME)
    expect(user.user_id).toMatch(/^\d+$/)
    expect(user.posts).toBeGreaterThan(0)
    expect(user.followers).toBeGreaterThan(0)
    expect(user.is_private).toBe(false)
    expect(user.avatar).toMatch(/^https:\/\//)
  })

  it('图片缓存策略允许真实 IG CDN 缩略图并抓取字节', async () => {
    const thumb = post.items.find((item) => item.thumb_url)?.thumb_url
    expect(thumb).toBeTruthy()
    const checked = await checkRemoteImageUrl(thumb!)
    const reason = checked.ok ? '' : `${checked.reason} @ ${new URL(thumb!).hostname}`
    expect(checked.ok, reason).toBe(true)
    const bytes = await fetchImageBytes(thumb!, (url, init) => fetch(url, init))
    expect(bytes.length).toBeGreaterThan(0)
  })

  it('媒体 CDN 链接可下载（Range 探测）', async () => {
    const item = post.items.find((i) => i.type === 'image') ?? post.items[0]
    const res = await fetch(item.url, {
      headers: { Range: 'bytes=0-1023' },
      signal: AbortSignal.timeout(30_000)
    })
    expect([200, 206]).toContain(res.status)
    expect(res.headers.get('content-type') ?? '').toMatch(/^image\//)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(bytes.byteLength).toBeGreaterThan(0)
    // JPEG/PNG 魔数：确保拿到的是真实图片而不是 HTML 错误页
    expect(
      (bytes[0] === 0xff && bytes[1] === 0xd8) ||
        (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    ).toBe(true)
  })
})
