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
    // 点分 IPv4-mapped 形式无法被 ipv6Bytes 解析，先单独处理
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)
    if (mapped) return isPrivateIp(mapped[1])
    const bytes = ipv6Bytes(v)
    if (!bytes) return true
    if (bytes.every((b) => b === 0)) return true // :: 全零
    const embedded = `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`
    // ::ffff:0:0/96 的十六进制写法（如 ::ffff:7f00:1 → 127.0.0.1）
    if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
      return isPrivateIp(embedded)
    }
    // IPv4-compatible（已废弃，但部分栈仍按 IPv4 连接）：::a.b.c.d
    if (bytes.slice(0, 12).every((b) => b === 0)) return isPrivateIp(embedded)
    // NAT64 well-known prefix 64:ff9b::/96
    if (
      bytes[0] === 0x00 &&
      bytes[1] === 0x64 &&
      bytes[2] === 0xff &&
      bytes[3] === 0x9b &&
      bytes.slice(4, 12).every((b) => b === 0)
    ) {
      return isPrivateIp(embedded)
    }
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

/** RFC 2544 基准测试段（198.18.0.0/15）。Clash 等 TUN 代理常用作
 *  fake-IP：域名在这里解析出合成地址，再由代理转发到真实公网主机。
 *  它不是本机/内网地址；普通下载与历史发现中所有“公网内容”路径都
 *  需要显式放行（allowBenchmark: true），其余私网/环回/链路本地地址
 *  仍按不可信处理。 */
export function isBenchmarkIp(ip: string): boolean {
  if (isIP(ip.trim()) !== 4) return false
  const [a, b] = ip.trim().split('.').map(Number)
  return a === 198 && (b === 18 || b === 19)
}

export type HostCheck =
  | { ok: true; addresses: string[] }
  | { ok: false; reason: 'dns' | 'private_address' }

export interface HostCheckOptions {
  /** 放行 198.18.0.0/15 的代理 fake-IP（仅限明确走公网内容的调用方） */
  allowBenchmark?: boolean
}

/**
 * 解析 hostname 并拒绝任何私网地址（全部解析结果都必须是公网）。
 *
 * 安全边界说明（TOCTOU）：当前运行时使用 fetch / Electron net，未提供
 * “把本次请求固定到已解析 IP 且保留 TLS SNI/证书校验”的稳定接口。
 * 因此这里做的是请求前 DNS 检查；真正建立连接时系统会再次解析，理论上
 * 存在 DNS rebinding 窗口。现有缓解是：仅 HTTPS、hostname 精确 allowlist、
 * 拒绝 IP 字面量与 userinfo、每次重定向逐跳重新校验、下载层 host allowlist。
 * 在不能安全 pin IP 的运行时里，不声称该窗口已被完全消除；手动导入也
 * 因此继续强制公网 HTTPS URL。
 */
export async function checkHostResolution(
  hostname: string,
  lookup: LookupFn = defaultLookup,
  opts: HostCheckOptions = {}
): Promise<HostCheck> {
  const blocked = (addr: string): boolean =>
    isPrivateIp(addr) && !(opts.allowBenchmark && isBenchmarkIp(addr))

  if (isIP(hostname) !== 0) {
    return blocked(hostname)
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
  if (addresses.some(blocked)) return { ok: false, reason: 'private_address' }
  return { ok: true, addresses }
}

/** 重定向目标：与首次请求同强度校验（协议/host/端口/字面量） */
export function checkRedirectUrl(
  raw: string,
  opts: { allowedHosts?: readonly string[]; allowAnyHost?: boolean; requireHttps?: boolean }
): UrlCheck {
  return checkPublicUrl(raw, opts)
}
