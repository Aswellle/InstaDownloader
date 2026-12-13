import {
  checkHostResolution,
  checkPublicUrl,
  defaultLookup,
  type LookupFn
} from './historical-discovery/source-policy'

/**
 * 图片缓存通道的 URL 策略（信任边界：渲染层 → 主进程）。
 *
 * `image:cache` 接受渲染层传入的任意字符串。若直接交给 `net.fetch`，
 * 被攻破的渲染层可借主进程请求 localhost / 云元数据地址 / 私网服务，
 * 并把响应字节通过 `instadown-img://` 读回。这里复用历史发现子系统的
 * 公网 URL 策略：仅 HTTPS、拒绝 IP 字面量/userinfo/非标准端口，并在
 * 请求前解析 DNS，拒绝任何私网/回环/link-local 地址。
 *
 * DNS 在真正连接时会被再次解析，本检查不能替代传输层的重定向限制；
 * 调用方同时禁止自动跟随重定向（redirect: 'error'）。
 */

export const MAX_CACHED_IMAGE_BYTES = 25 * 1024 * 1024
export const MAX_CACHED_IMAGE_URL_LENGTH = 2048

/** 图片缓存只服务于 Instagram 头像/媒体缩略图；其他 host 一律拒绝，
 *  避免 image:cache 被当成通用的公网 HTTPS 代理。 */
const IMAGE_HOST_SUFFIXES = ['cdninstagram.com', 'fbcdn.net', 'instagram.com'] as const

export function isAllowedImageHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '')
  return IMAGE_HOST_SUFFIXES.some((base) => h === base || h.endsWith(`.${base}`))
}

export type RemoteImageUrlReject =
  | 'invalid'
  | 'protocol'
  | 'userinfo'
  | 'port'
  | 'host'
  | 'ip_literal'
  | 'dns'
  | 'private_address'

export type RemoteImageUrlCheck =
  | { ok: true; url: URL; hostname: string }
  | { ok: false; reason: RemoteImageUrlReject }

/** 校验一个将要由主进程抓取的图片 URL；DNS 可注入以便测试。 */
export async function checkRemoteImageUrl(
  raw: unknown,
  lookup: LookupFn = defaultLookup
): Promise<RemoteImageUrlCheck> {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_CACHED_IMAGE_URL_LENGTH) {
    return { ok: false, reason: 'invalid' }
  }
  const checked = checkPublicUrl(raw, { allowAnyHost: true })
  if (!checked.ok) return checked
  if (!isAllowedImageHost(checked.hostname)) return { ok: false, reason: 'host' }
  // allowBenchmark：Clash 等 TUN 代理把 IG CDN 解析为 198.18/15 fake-IP。
  // host allowlist + TLS 仍是边界，这里只放行该合成段，其他私网仍拒绝。
  const host = await checkHostResolution(checked.hostname, lookup, { allowBenchmark: true })
  if (!host.ok) return { ok: false, reason: host.reason }
  return { ok: true, url: checked.url, hostname: checked.hostname }
}
