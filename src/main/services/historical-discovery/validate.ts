import {
  HISTORICAL_LIMITS,
  type HistoricalCandidateQuery,
  type HistoricalIdentityStatus,
  type StartHistoricalDiscoveryInput
} from '@shared/historical'
import { HistoricalSourceError } from './errors'
import { buildHistoricalTarget } from './url-normalizer'

/**
 * historical:* IPC 入参校验（信任边界：渲染层 → 主进程）。
 * 与 download-input.ts 同思路：字段存在性、类型、长度、数组大小
 * 全部收紧；不合法时返回稳定错误码，不把原始值回显到界面。
 */

const IDENTITY: readonly HistoricalIdentityStatus[] = [
  'verified_official_post',
  'probable_official_post',
  'fan_archive_reference',
  'unverified_candidate',
  'conflicted',
  'rejected_mismatch'
]

function invalid(reason: string): never {
  throw new HistoricalSourceError('HI_INVALID_INPUT', reason)
}

function asObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) invalid('expected_object')
  return raw as Record<string, unknown>
}

export interface TargetInput {
  username: string
  displayName?: string
  aliases?: string[]
}

export function sanitizeTargetInput(raw: unknown): TargetInput {
  const o = asObject(raw)
  if (typeof o.username !== 'string') invalid('invalid_username')
  const username = o.username.trim().slice(0, 64)
  if (!buildHistoricalTarget({ username })) invalid('invalid_username')
  const displayName =
    typeof o.displayName === 'string' ? o.displayName.slice(0, 120) : undefined
  const aliases = Array.isArray(o.aliases)
    ? o.aliases
        .filter((a): a is string => typeof a === 'string')
        .slice(0, HISTORICAL_LIMITS.maxAliases)
        .map((a) => a.slice(0, 64))
    : undefined
  return { username, displayName, aliases }
}

export function sanitizeStartInput(raw: unknown): StartHistoricalDiscoveryInput {
  const o = asObject(raw)
  const target = sanitizeTargetInput(o)
  if (!Array.isArray(o.sources)) invalid('invalid_sources')
  const sources = [
    ...new Set(
      o.sources
        .filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 64)
        .slice(0, 10)
    )
  ]
  if (sources.length === 0) invalid('invalid_sources')

  const directoryUrl =
    o.directoryUrl == null
      ? undefined
      : typeof o.directoryUrl === 'string' &&
          o.directoryUrl.length <= HISTORICAL_LIMITS.maxUrlLength
        ? o.directoryUrl
        : invalid('invalid_directory_url')

  const limit =
    typeof o.limit === 'number' && Number.isFinite(o.limit)
      ? Math.min(200, Math.max(10, Math.trunc(o.limit)))
      : undefined
  const since = typeof o.since === 'number' && Number.isFinite(o.since) ? o.since : undefined
  const until = typeof o.until === 'number' && Number.isFinite(o.until) ? o.until : undefined

  return { ...target, sources, directoryUrl, limit, since, until }
}

export function sanitizeImportTextInput(raw: unknown): {
  text: string
  username: string
  displayName?: string
  aliases?: string[]
  fileName?: string
} {
  const o = asObject(raw)
  const target = sanitizeTargetInput(o)
  if (typeof o.text !== 'string' || o.text.trim() === '') invalid('empty_text')
  if (Buffer.byteLength(o.text, 'utf8') > HISTORICAL_LIMITS.maxPasteBytes) {
    throw new HistoricalSourceError('HI_IMPORT_TOO_LARGE', 'text_too_large')
  }
  const fileName =
    typeof o.fileName === 'string' ? o.fileName.slice(0, 200) : undefined
  return { text: o.text, ...target, fileName }
}

export function sanitizeCandidateQuery(raw: unknown): HistoricalCandidateQuery {
  if (raw == null) return {}
  const o = asObject(raw)
  const targetKey =
    typeof o.targetKey === 'string' && o.targetKey.length <= 64 ? o.targetKey : undefined
  const runId = typeof o.runId === 'string' && o.runId.length <= 64 ? o.runId : undefined
  const identityStatus = Array.isArray(o.identityStatus)
    ? o.identityStatus.filter(
        (s): s is HistoricalIdentityStatus =>
          typeof s === 'string' && IDENTITY.includes(s as HistoricalIdentityStatus)
      )
    : undefined
  const offset =
    typeof o.offset === 'number' && Number.isFinite(o.offset)
      ? Math.max(0, Math.trunc(o.offset))
      : undefined
  const limit =
    typeof o.limit === 'number' && Number.isFinite(o.limit)
      ? Math.min(200, Math.max(1, Math.trunc(o.limit)))
      : undefined
  return { targetKey, runId, identityStatus, offset, limit }
}

export function sanitizeAssetIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) invalid('invalid_asset_ids')
  return [
    ...new Set(
      raw
        .filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64)
        .slice(0, HISTORICAL_LIMITS.maxEnqueueAssets)
    )
  ]
}

export function sanitizeShortId(raw: unknown, field: string): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64) invalid(field)
  return raw
}

export function sanitizeExportFormat(raw: unknown): 'json' | 'csv' {
  if (raw !== 'json' && raw !== 'csv') invalid('invalid_format')
  return raw
}

/** 搜索 Key：null/空串表示清除；只接受可打印 ASCII，长度受限 */
export function sanitizeSearchKey(raw: unknown): string | null {
  if (raw == null) return null
  if (typeof raw !== 'string') invalid('invalid_key')
  const key = raw.trim()
  if (key === '') return null
  if (key.length < 8 || key.length > 256 || !/^[\x21-\x7e]+$/.test(key)) invalid('invalid_key')
  return key
}
