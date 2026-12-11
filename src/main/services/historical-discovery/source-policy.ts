import { isIP } from 'node:net'
import { lookup as dnsLookup } from 'node:dns/promises'

/**
 * 来源 URL 策略：协议、hostname 精确 allowlist、userinfo、端口与 SSRF
 * 防护。纯校验（DNS 解析需调用方注入 lookup），便于 fixture 测试。
 *
 * 这里不做“公开可见=允许保存”的判断——许可由 rights-policy 单独裁决。
 */

export type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>

export const defaultLookup: LookupFn = async (hostname) =>
  (await dnsLookup(hostname, { all: true })) as Array<{ address: string; family: number }>

export type UrlRejectReason =
  | 'invalid'
  | 'protocol'
  | 'userinfo'
  | 'port'
  | 'host'
  | 'ip_literal'

export type UrlCheck =
  | { ok: true; url: URL; hostname: string }
  | { ok: false; reason: UrlRejectReason }

function normalizeHost(h: string): string {
  return h.trim().toLowerCase().replace(/\.$/, '')
}

/** authority 段含 @ 即存在 userinfo；不读取凭据字段本身 */
function authorityContainsUserinfo(u: URL): boolean {
  const authority = u.href.slice(u.protocol.length + 2).split(/[/?#]/, 1)[0] ?? ''
  return authority.includes('@')
}

/**
 * 校验一个将要被请求/保存的公开 URL。
 * - 默认仅 HTTPS（测试可显式 allowHttp）。
 * - hostname 必须与 allowlist 精确匹配；allowAnyHost 只用于用户直接
 *   导入的资产（仍强制公网 DNS 与私网拒绝）。
 * - 拒绝 IP 字面量（避免十进制/十六进制/括号等写法绕过 host 策略）。
 */
export function checkPublicUrl(
  raw: unknown,
  opts: {
    allowedHosts?: readonly string[]
    allowAnyHost?: boolean
    requireHttps?: boolean
  } = {}
): UrlCheck {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, reason: 'invalid' }
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  const requireHttps = opts.requireHttps !== false
  if (requireHttps ? u.protocol !== 'https:' : u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, reason: 'protocol' }
  }
  if (authorityContainsUserinfo(u)) return { ok: false, reason: 'userinfo' }
  if (u.port !== '' && u.port !== (u.protocol === 'https:' ? '443' : '80')) {
    return { ok: false, reason: 'port' }
  }
  const hostname = normalizeHost(u.hostname)
  if (!hostname) return { ok: false, reason: 'invalid' }
  if (isIP(hostname) !== 0 || hostname.startsWith('[')) {
    return { ok: false, reason: 'ip_literal' }
  }
  if (!opts.allowAnyHost) {
    const allowed = new Set((opts.allowedHosts ?? []).map(normalizeHost))
    if (!allowed.has(hostname)) return { ok: false, reason: 'host' }
  }
  return { ok: true, url: u, hostname }
}

/** 私网 / 回环 / link-local / 保留 / 多播地址一律拒绝；非法输入按不安全处理 */
export function isPrivateIp(ip: string): boolean {
  const v = ip.trim().toLowerCase()
  if (!v || v.includes('%')) return true
  const fam = isIP(v)
  if (fam === 4) {
    const o = v.split('.').map(Number)
    if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
    const [a, b, c] = o
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a === 169 && b === 254) return true // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a === 198 && b === 51 && c === 100) return true
    if (a === 203 && b === 0 && c === 113) return true
    if (a >= 224) return true // multicast / reserved / broadcast
    return false
  }
  if (fam === 6) {
    if (v === '::1' || v === '::') return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)
    if (mapped) return isPrivateIp(mapped[1])
    const bytes = ipv6Bytes(v)
    if (!bytes) return true
    if ((bytes[0] & 0xfe) === 0xfc) return true // fc00::/7 unique local
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true // fe80::/10
    if (bytes[0] === 0xff) return true // multicast
    if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true // 2001:db8::/32
    return false
  }
  return true
}

function ipv6Bytes(ip: string): number[] | null {
  const [head, tail] = ip.split('::')
  const parse = (part: string): number[] | null => {
    if (!part) return []
    const out: number[] = []
    for (const seg of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/i.test(seg)) return null
      const n = parseInt(seg, 16)
      out.push((n >> 8) & 0xff, n & 0xff)
    }
    return out
  }
  const a = parse(head)
  const b = tail === undefined ? [] : parse(tail)
  if (!a || !b) return null
  if (tail === undefined) return a.length === 16 ? a : null
  const fill = 16 - a.length - b.length
  if (fill < 0) return null
  return [...a, ...new Array(fill).fill(0), ...b]
}

export type HostCheck =
  | { ok: true; addresses: string[] }
  | { ok: false; reason: 'dns' | 'private_address' }

/**
 * 解析 hostname 并拒绝任何私网地址（全部解析结果都必须是公网）。
 * 注意：DNS 在真正建立连接时会被再次解析，本检查不能替代传输层的
 * 重定向白名单；两者同时存在。
 */
export async function checkHostResolution(
  hostname: string,
  lookup: LookupFn = defaultLookup
): Promise<HostCheck> {
  if (isIP(hostname) !== 0) {
    return isPrivateIp(hostname)
      ? { ok: false, reason: 'private_address' }
      : { ok: true, addresses: [hostname] }
  }
  let rows: Array<{ address: string; family: number }>
  try {
    rows = await lookup(hostname)
  } catch {
    return { ok: false, reason: 'dns' }
  }
  if (!rows || rows.length === 0) return { ok: false, reason: 'dns' }
  const addresses = rows.map((r) => r.address)
  if (addresses.some(isPrivateIp)) return { ok: false, reason: 'private_address' }
  return { ok: true, addresses }
}

/** 重定向目标：与首次请求同强度校验（协议/host/端口/字面量） */
export function checkRedirectUrl(
  raw: string,
  opts: { allowedHosts?: readonly string[]; allowAnyHost?: boolean; requireHttps?: boolean }
): UrlCheck {
  return checkPublicUrl(raw, opts)
}
