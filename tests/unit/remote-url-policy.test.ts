import { describe, expect, it } from 'vitest'
import { checkRemoteImageUrl } from '../../src/main/services/remote-url-policy'

/**
 * image:cache 信任边界的 URL 策略：渲染层可传任意字符串，主进程不能
 * 因此访问 localhost / 私网 / 云元数据地址。DNS 通过注入的 lookup
 * 固定，测试不依赖真实网络。
 */

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

describe('checkRemoteImageUrl', () => {
  it('允许公网 HTTPS 图片地址', async () => {
    const r = await checkRemoteImageUrl('https://scontent.cdninstagram.com/a.jpg?oe=1', publicLookup)
    expect(r).toMatchObject({ ok: true, hostname: 'scontent.cdninstagram.com' })
  })

  it.each([
    ['http 协议', 'http://scontent.cdninstagram.com/a.jpg'],
    ['IP 字面量', 'https://127.0.0.1/a.jpg'],
    ['云元数据 IP', 'https://169.254.169.254/latest/meta-data/'],
    ['userinfo', 'https://user:pass@scontent.cdninstagram.com/a.jpg'],
    ['非标准端口', 'https://scontent.cdninstagram.com:8443/a.jpg'],
    ['超长 URL', `https://scontent.cdninstagram.com/${'a'.repeat(2100)}`]
  ])('拒绝：%s', async (_name, url) => {
    const r = await checkRemoteImageUrl(url, publicLookup)
    expect(r.ok).toBe(false)
  })

  it('允许 Instagram 各 CDN 域名', async () => {
    for (const url of [
      'https://instagram.fnrt1-1.fna.fbcdn.net/a.jpg',
      'https://scontent-iad3-1.cdninstagram.com/a.jpg',
      'https://www.instagram.com/static/a.jpg'
    ]) {
      await expect(checkRemoteImageUrl(url, publicLookup)).resolves.toMatchObject({ ok: true })
    }
  })

  it.each([
    ['无关公网域名', 'https://evil.example/a.jpg'],
    ['后缀伪装', 'https://notcdninstagram.com/a.jpg'],
    ['子域伪装', 'https://cdninstagram.com.evil.example/a.jpg']
  ])('拒绝非 Instagram host：%s', async (_name, url) => {
    const r = await checkRemoteImageUrl(url, publicLookup)
    expect(r).toEqual({ ok: false, reason: 'host' })
  })

  it('允许 TUN 代理 fake-IP（198.18/15）解析的 IG CDN', async () => {
    const r = await checkRemoteImageUrl('https://scontent-sea5-1.cdninstagram.com/a.jpg', async () => [
      { address: '198.18.0.109', family: 4 }
    ])
    expect(r.ok).toBe(true)
  })

  it('拒绝解析到回环地址的 Instagram 主机名', async () => {
    const r = await checkRemoteImageUrl('https://scontent.cdninstagram.com/a.jpg', async () => [
      { address: '127.0.0.1', family: 4 }
    ])
    expect(r).toEqual({ ok: false, reason: 'private_address' })
  })

  it('拒绝解析结果中混有私网地址的主机名', async () => {
    const r = await checkRemoteImageUrl('https://scontent.cdninstagram.com/a.jpg', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 }
    ])
    expect(r).toEqual({ ok: false, reason: 'private_address' })
  })

  it('DNS 失败时拒绝', async () => {
    const r = await checkRemoteImageUrl('https://scontent.cdninstagram.com/a.jpg', async () => {
      throw new Error('dns failure')
    })
    expect(r).toEqual({ ok: false, reason: 'dns' })
  })
})
