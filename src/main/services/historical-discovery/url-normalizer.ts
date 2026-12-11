import type { HistoricalPostType, HistoricalTarget } from '@shared/historical'
import { HISTORICAL_LIMITS } from '@shared/historical'

/**
 * 历史发现的 URL / 用户名规范化。
 *
 * 只接受 Instagram 官方帖子形态（/p/、/reel/、/tv/）的 HTTPS 链接；
 * 不接受 http、userinfo、非标准端口、额外路径段或任意域名。shortcode
 * 只从 URL 路径中提取，绝不在 caption/搜索摘要文本里猜。
 */

const IG_HOSTS = new Set(['www.instagram.com', 'instagram.com', 'm.instagram.com'])
const SHORTCODE_RE = /^[A-Za-z0-9_-]{1,64}$/
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/
const PATH_RE = /^\/(p|reel|tv)\/([A-Za-z0-9_-]{1,64})\/?$/

const PATH_TO_TYPE: Record<string, HistoricalPostType> = {
  p: 'post',
  reel: 'reel',
  tv: 'tv'
}

/** authority 段（协议之后、首个 /?# 之前）含 @ 即存在 userinfo */
function authorityContainsUserinfo(u: URL): boolean {
  const authority = u.href.slice(u.protocol.length + 2).split(/[/?#]/, 1)[0] ?? ''
  return authority.includes('@')
}

export interface NormalizedIgPost {
  canonicalUrl: string
  shortcode: string
  postType: HistoricalPostType
}

/**
 * 规范化 Instagram 帖子链接。
 * 失败返回 null（调用方应记录 invalid_url，不得猜测替代地址）。
 */
export function normalizeInstagramPostUrl(raw: unknown): NormalizedIgPost | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text || text.length > HISTORICAL_LIMITS.maxUrlLength) return null

  let u: URL
  try {
    u = new URL(text)
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  // userinfo 一律拒绝：authority 中出现 @ 即视为伪造/重定向混淆。
  // 不直接读取 URL 的凭据字段，避免凭据值进入任何变量或日志。
  if (authorityContainsUserinfo(u)) return null
  if (u.port !== '' && u.port !== '443') return null
  if (!IG_HOSTS.has(u.hostname.toLowerCase())) return null

  const m = PATH_RE.exec(u.pathname)
  if (!m) return null
  const kind = m[1]
  const shortcode = m[2]
  if (!SHORTCODE_RE.test(shortcode)) return null

  return {
    canonicalUrl: `https://www.instagram.com/${kind}/${shortcode}/`,
    shortcode,
    postType: PATH_TO_TYPE[kind]
  }
}

/** 校验裸 shortcode（TXT 导入 / 用户粘贴） */
export function normalizeShortcode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  return SHORTCODE_RE.test(text) ? text : null
}

/** 裸 shortcode → 规范帖子 URL；无法推断帖子类型时按 /p/ 处理 */
export function shortcodeToCanonicalUrl(
  shortcode: string,
  postType: HistoricalPostType = 'post'
): string | null {
  const code = normalizeShortcode(shortcode)
  if (!code) return null
  const kind = postType === 'reel' ? 'reel' : postType === 'tv' ? 'tv' : 'p'
  return `https://www.instagram.com/${kind}/${code}/`
}

/** 用户名归一（小写、去 @）；只用于比较与 targetKey，展示保留原输入 */
export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().replace(/^@+/, '')
  if (!USERNAME_RE.test(s)) return null
  if (s.startsWith('.') || s.endsWith('.') || s.includes('..')) return null
  return s.toLowerCase()
}

export function targetKeyFor(username: string): string {
  return `ig:${username.toLowerCase()}`
}

export function buildHistoricalTarget(input: {
  username: string
  displayName?: string
  aliases?: string[]
}): HistoricalTarget | null {
  const username = normalizeUsername(input.username)
  if (!username) return null

  const aliases: string[] = []
  for (const raw of input.aliases ?? []) {
    if (aliases.length >= HISTORICAL_LIMITS.maxAliases) break
    const a = normalizeUsername(raw)
    if (a && a !== username && !aliases.includes(a)) aliases.push(a)
  }

  return {
    targetKey: targetKeyFor(username),
    platform: 'instagram',
    username,
    displayName: (input.displayName ?? input.username).trim().slice(0, 120) || username,
    profileUrl: `https://www.instagram.com/${username}/`,
    aliases
  }
}

/** 仅 http(s) 且长度受限；用于证据/预览 URL 的字段级校验，不做 DNS 解析 */
export function isSafeHttpsUrl(raw: unknown, max = HISTORICAL_LIMITS.maxUrlLength): raw is string {
  if (typeof raw !== 'string') return false
  const s = raw.trim()
  if (!s || s.length > max) return false
  try {
    const u = new URL(s)
    return u.protocol === 'https:' && !authorityContainsUserinfo(u)
  } catch {
    return false
  }
}

export function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

export function mediaTypeFromUrl(url: string): 'image' | 'video' | 'unknown' {
  if (/\.(mp4|mov|m4v|webm)(?:[?#]|$)/i.test(url)) return 'video'
  if (/\.(jpe?g|png|webp|heic|gif|avif)(?:[?#]|$)/i.test(url)) return 'image'
  return 'unknown'
}

/**
 * 从页面 HTML 抽取 IG 帖子链接（绝对与相对形式），返回规范化 URL。
 * 相对形式只接受前面不是域名/路径字符的 `/p/…`，避免把
 * `https://evil.example/p/ABC` 里的路径误当成 Instagram 链接。
 */
export function extractInstagramPostUrlsFromHtml(html: string): string[] {
  const out = new Set<string>()
  const abs = /https?:\/\/(?:www\.)?instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]{1,64})/gi
  const rel = /(?:^|[^A-Za-z0-9._\/:-])\/(p|reel|tv)\/([A-Za-z0-9_-]{1,64})/gi
  const add = (kind: string, code: string): void => {
    const canonical = `https://www.instagram.com/${kind.toLowerCase()}/${code}/`
    if (normalizeInstagramPostUrl(canonical)) out.add(canonical)
  }
  for (const m of html.matchAll(abs)) add(m[1], m[2])
  for (const m of html.matchAll(rel)) add(m[1], m[2])
  return [...out]
}

/**
 * 解析时间字段：秒级 / 毫秒级数字、ISO 日期、年份或年月。
 * 只有完整日期才算 exact；年份/年月为 approximate，绝不猜具体日。
 */
export function parsePublishedAt(
  value: unknown
): { ms: number; confidence: 'exact' | 'approximate' } | null {
  const nowYear = new Date().getUTCFullYear()
  const plausible = (ms: number) => ms >= Date.UTC(2000, 0, 1) && ms <= Date.UTC(nowYear + 1, 0, 1)

  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value >= 1e12 ? value : value >= 1e9 ? value * 1000 : NaN
    return Number.isFinite(ms) && plausible(ms) ? { ms, confidence: 'exact' } : null
  }
  if (typeof value !== 'string') return null
  const s = value.trim()
  if (!s) return null
  if (/^\d+(?:\.\d+)?$/.test(s)) return parsePublishedAt(Number(s))
  if (/^\d{4}$/.test(s)) {
    const ms = Date.UTC(Number(s), 0, 1)
    return plausible(ms) ? { ms, confidence: 'approximate' } : null
  }
  if (/^\d{4}-\d{2}$/.test(s)) {
    const [y, mo] = s.split('-').map(Number)
    const ms = Date.UTC(y, mo - 1, 1)
    return plausible(ms) ? { ms, confidence: 'approximate' } : null
  }
  const parsed = Date.parse(s)
  return Number.isFinite(parsed) && plausible(parsed) ? { ms: parsed, confidence: 'exact' } : null
}
