import type {
  HistoricalDiscoveryRecord,
  HistoricalEvidenceType,
  HistoricalImportFormat,
  HistoricalImportRowError,
  HistoricalImportRowErrorCode,
  HistoricalMediaHint,
  HistoricalPostType,
  HistoricalRightsStatus,
  PublishedAtConfidence
} from '@shared/historical'
import { HISTORICAL_LIMITS } from '@shared/historical'
import {
  isSafeHttpsUrl,
  mediaTypeFromUrl,
  normalizeInstagramPostUrl,
  normalizeShortcode,
  parsePublishedAt,
  shortcodeToCanonicalUrl
} from './url-normalizer'

/**
 * 人工导入（CSV / JSON / TXT / 粘贴）。
 *
 * 纯函数、无 I/O：文件读取、大小限制与 SHA-256 由调用方完成。所有字段
 * 都是不可信输入——URL 只走规范化器，caption 截断，原始证据只保留
 * 白名单字段；错误按行返回稳定错误码，由界面本地化。
 */

export interface ParsedHistoricalImport {
  records: HistoricalDiscoveryRecord[]
  errors: HistoricalImportRowError[]
  /** 数据行总数（不含空行） */
  total: number
  /** 本次导入中重复的候选数（记录仍全部保留，作为独立证据） */
  duplicates: number
  /** 错误总数（errors 最多保留前 50 条） */
  invalid: number
  format: HistoricalImportFormat
}

const MAX_ERRORS = 50
const MAX_CAPTION = HISTORICAL_LIMITS.maxCaptionLength
const MAX_EVIDENCE_RAW = 4096

const RIGHTS: readonly HistoricalRightsStatus[] = [
  'owner_authorized',
  'explicit_license',
  'source_terms_allow_personal_download',
  'personal_reference_unverified',
  'unknown',
  'prohibited'
]

function normalizeRights(raw: unknown): HistoricalRightsStatus | undefined {
  if (typeof raw !== 'string') return undefined
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return (RIGHTS as readonly string[]).includes(s) ? (s as HistoricalRightsStatus) : undefined
}

function truncate(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (!s) return undefined
  return s.length > max ? s.slice(0, max) : s
}

function fieldString(rec: Record<string, unknown>, keys: string[], max = 2048): string | undefined {
  for (const k of keys) {
    const v = truncate(rec[k], max)
    if (v !== undefined) return v
  }
  return undefined
}

// ------------------------------------------------------------------ CSV 解析

/** 最小 RFC4180 解析器：引号、双引号转义、CRLF、BOM。EOF 未闭合引号按字面收尾。 */
export function parseCsv(text: string): string[][] {
  let s = text
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0
  const pushField = (): void => {
    row.push(field)
    field = ''
  }
  const pushRow = (): void => {
    pushField()
    const empty = row.length === 1 && row[0].trim() === ''
    if (!empty) rows.push(row)
    row = []
  }
  while (i < s.length) {
    const ch = s[i]
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i++
      continue
    }
    if (ch === ',') {
      pushField()
      i++
      continue
    }
    if (ch === '\r') {
      if (s[i + 1] === '\n') i++
      pushRow()
      i++
      continue
    }
    if (ch === '\n') {
      pushRow()
      i++
      continue
    }
    field += ch
    i++
  }
  if (field !== '' || row.length > 0) pushRow()
  return rows
}

type HeaderField =
  | 'url'
  | 'shortcode'
  | 'username'
  | 'caption'
  | 'publishedAt'
  | 'postType'
  | 'sourcePageUrl'
  | 'sourceName'
  | 'sourceKind'
  | 'observedAt'
  | 'thumbnailUrl'
  | 'mediaUrl'
  | 'mediaType'
  | 'rightsStatus'
  | 'rightsBasisUrl'

const HEADER_ALIASES: Record<HeaderField, string[]> = {
  url: ['url', 'permalink', 'posturl', 'link', 'instagramurl', 'instagramlink'],
  shortcode: ['shortcode', 'code'],
  username: ['username', 'owner', 'author', 'account', 'claimedauthor'],
  caption: ['caption', 'text', 'description'],
  publishedAt: ['takenat', 'publishedat', 'date', 'timestamp', 'postedat', 'createdat'],
  postType: ['posttype', 'mediakind'],
  sourcePageUrl: ['sourceurl', 'sourcepage', 'sourcepageurl', 'pageurl'],
  sourceName: ['sourcename', 'source', 'collection', 'archivename'],
  sourceKind: ['sourcekind', 'evidencetype'],
  observedAt: ['archivedat', 'observedat', 'importedat', 'crawledat'],
  thumbnailUrl: ['thumbnailurl', 'thumb', 'thumbnail', 'preview', 'previewurl'],
  mediaUrl: ['mediaurl', 'downloadurl', 'asseturl', 'fileurl', 'publicasseturl'],
  mediaType: ['mediatype', 'type', 'filetype'],
  rightsStatus: ['rights', 'rightsstatus', 'license', 'licensestatus'],
  rightsBasisUrl: ['rightsbasisurl', 'licenseurl', 'rightsbasis']
}

function normalizeHeaderToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_.-]+/g, '')
}

const HEADER_LOOKUP = new Map<string, HeaderField>()
for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<[HeaderField, string[]]>) {
  for (const a of aliases) HEADER_LOOKUP.set(normalizeHeaderToken(a), field)
}

function mapHeader(row: string[]): Partial<Record<HeaderField, number>> | null {
  const map: Partial<Record<HeaderField, number>> = {}
  let hits = 0
  row.forEach((cell, i) => {
    const field = HEADER_LOOKUP.get(normalizeHeaderToken(cell))
    if (field && map[field] == null) {
      map[field] = i
      hits++
    }
  })
  return hits > 0 ? map : null
}

// -------------------------------------------------------------- 公共记录构造

interface RowFields {
  url?: string
  shortcode?: string
  username?: string
  caption?: string
  publishedAt?: string
  publishedAtConfidence?: string
  postType?: string
  sourcePageUrl?: string
  sourceName?: string
  sourceKind?: string
  observedAt?: string
  mediaHints?: HistoricalMediaHint[]
  // CSV 单媒体列（JSON 走 mediaHints）
  thumbnailUrl?: string
  mediaUrl?: string
  mediaType?: string
  rightsStatus?: string
  rightsBasisUrl?: string
}

interface RowContext {
  fileName: string
  sha256: string
  format: HistoricalImportFormat
  observedAt: number
}

type BuildResult = { record: HistoricalDiscoveryRecord } | { error: HistoricalImportRowErrorCode; detail?: string }

function parsePostType(raw: string | undefined, fallback: HistoricalPostType): HistoricalPostType {
  const s = raw?.trim().toLowerCase()
  if (s === 'post' || s === 'image' || s === 'carousel') return 'post'
  if (s === 'reel' || s === 'reels') return 'reel'
  if (s === 'tv' || s === 'igtv') return 'tv'
  return fallback
}

function buildMediaHints(
  row: RowFields,
  canonicalUrl: string
): { hints: HistoricalMediaHint[] } | { error: HistoricalImportRowErrorCode; detail?: string } {
  const hints: HistoricalMediaHint[] = []
  if (row.mediaHints) {
    for (const h of row.mediaHints) {
      if (h.publicAssetUrl && !isSafeHttpsUrl(h.publicAssetUrl)) continue
      if (h.previewUrl && !isSafeHttpsUrl(h.previewUrl)) continue
      if (!h.publicAssetUrl && !h.previewUrl) continue
      hints.push({
        ...h,
        sourcePageUrl: isSafeHttpsUrl(h.sourcePageUrl) ? h.sourcePageUrl : canonicalUrl
      })
    }
    return { hints }
  }

  const rights = normalizeRights(row.rightsStatus)
  const basis = isSafeHttpsUrl(row.rightsBasisUrl) ? row.rightsBasisUrl : undefined
  if (row.mediaUrl) {
    if (!isSafeHttpsUrl(row.mediaUrl)) return { error: 'invalid_field', detail: 'media_url' }
    hints.push({
      mediaIndex: 0,
      mediaType: parseMediaType(row.mediaType, row.mediaUrl),
      publicAssetUrl: row.mediaUrl,
      previewUrl: isSafeHttpsUrl(row.thumbnailUrl) ? row.thumbnailUrl : undefined,
      sourcePageUrl: canonicalUrl,
      sourcePermission: 'allowed_public_metadata',
      rightsStatus: rights,
      rightsBasisUrl: basis
    })
  } else if (isSafeHttpsUrl(row.thumbnailUrl)) {
    hints.push({
      mediaIndex: 0,
      mediaType: parseMediaType(row.mediaType, row.thumbnailUrl),
      previewUrl: row.thumbnailUrl,
      sourcePageUrl: canonicalUrl,
      sourcePermission: 'allowed_public_metadata',
      rightsStatus: rights,
      rightsBasisUrl: basis
    })
  }
  return { hints }
}

function parseMediaType(raw: string | undefined, url: string): 'image' | 'video' | 'unknown' {
  const s = raw?.trim().toLowerCase()
  if (s === 'image' || s === 'photo') return 'image'
  if (s === 'video' || s === 'reel' || s === 'clip') return 'video'
  return mediaTypeFromUrl(url)
}

function buildRecord(
  row: RowFields,
  ctx: RowContext,
  rowNumber: number,
  index: number
): { record: HistoricalDiscoveryRecord } | { error: HistoricalImportRowErrorCode; detail?: string } {
  let post = row.url ? normalizeInstagramPostUrl(row.url) : null

  // URL 不可用时才退回裸 shortcode；绝不从文本中猜 URL
  if (!post && row.shortcode) {
    const code = normalizeShortcode(row.shortcode)
    if (!code) return { error: 'invalid_shortcode' }
    const canonical = shortcodeToCanonicalUrl(code, parsePostType(row.postType, 'unknown'))
    if (!canonical) return { error: 'invalid_shortcode' }
    post = {
      canonicalUrl: canonical,
      shortcode: code,
      postType: parsePostType(row.postType, 'unknown')
    }
  }
  if (!post) {
    return { error: row.url ? 'invalid_url' : 'missing_post_reference' }
  }

  const claimedAuthor = (() => {
    const raw = row.username?.trim().replace(/^@+/, '')
    if (!raw) return undefined
    // 作者只是归属证据；格式不合法的值不升级身份，也不阻断记录
    return /^[A-Za-z0-9._]{1,30}$/.test(raw) && !raw.startsWith('.') && !raw.endsWith('.')
      ? raw.toLowerCase()
      : undefined
  })()

  const published = row.publishedAt ? parsePublishedAt(row.publishedAt) : null
  let confidence: PublishedAtConfidence = published?.confidence ?? 'unknown'
  if (published && row.publishedAtConfidence === 'approximate') confidence = 'approximate'

  const hintsResult = buildMediaHints(row, post.canonicalUrl)
  if ('error' in hintsResult) return hintsResult

  const sourcePageUrl = isSafeHttpsUrl(row.sourcePageUrl) ? row.sourcePageUrl : post.canonicalUrl
  const observedAt = (() => {
    const parsed = row.observedAt ? parsePublishedAt(row.observedAt) : null
    return parsed && parsed.ms <= Date.now() + 86_400_000 ? parsed.ms : ctx.observedAt
  })()

  const evidenceType: HistoricalEvidenceType =
    row.sourceKind?.trim().toLowerCase() === 'fan_archive' ? 'fan_archive' : 'user_import'

  const rawEvidence: Record<string, unknown> = {
    fileName: ctx.fileName,
    format: ctx.format,
    row: rowNumber,
    sourceName: truncate(row.sourceName, 200) ?? null,
    originalDeclaredUrl: row.url ? truncate(row.url, 300) : null
  }
  const rawJson = JSON.stringify(rawEvidence)
  if (rawJson.length > MAX_EVIDENCE_RAW) {
    rawEvidence.originalDeclaredUrl = null
  }

  return {
    record: {
      sourceId: 'manual-import',
      sourceKind: 'manual_import',
      sourceRecordKey: `${ctx.sha256}:${index}`,
      observedAt,
      sourcePageUrl,
      canonicalPostUrl: post.canonicalUrl,
      shortcode: post.shortcode,
      claimedAuthor,
      caption: truncate(row.caption, MAX_CAPTION),
      publishedAt: published?.ms,
      publishedAtConfidence: published ? confidence : 'unknown',
      postType: post.postType,
      mediaHints: hintsResult.hints,
      evidenceType,
      sourcePermission: 'allowed_public_metadata',
      rawEvidence
    }
  }
}

// ------------------------------------------------------------------ 各格式

function parseCsvImport(text: string, ctx: RowContext): ParsedHistoricalImport {
  const rows = parseCsv(text)
  const records: HistoricalDiscoveryRecord[] = []
  const errors: HistoricalImportRowError[] = []
  let total = 0

  if (rows.length === 0) {
    return { records, errors: [{ line: 1, code: 'invalid_record', detail: 'empty' }], total: 0, duplicates: 0, invalid: 1, format: 'csv' }
  }

  let header: Partial<Record<HeaderField, number>> | null = mapHeader(rows[0])
  let start = 1

  if (!header) {
    // 无表头：只有单列（URL/shortcode 列表）才接受，其他形态明确报错
    const singleColumn = rows.every((r) => r.filter((c) => c.trim() !== '').length <= 1)
    if (!singleColumn) {
      return {
        records,
        errors: [{ line: 1, code: 'invalid_field', detail: 'missing_header' }],
        total: rows.length,
        duplicates: 0,
        invalid: 1,
        format: 'csv'
      }
    }
    header = { url: 0 }
    start = 0
  }

  const valueOf = (row: string[], field: HeaderField): string | undefined => {
    const idx = header![field]
    if (idx == null) return undefined
    const v = row[idx]?.trim()
    return v ? v : undefined
  }

  for (let i = start; i < rows.length; i++) {
    const row = rows[i]
    if (row.every((c) => c.trim() === '')) continue
    total++
    if (total > HISTORICAL_LIMITS.maxImportRecords) {
      errors.push({ line: i + 1, code: 'too_many_records' })
      break
    }
    const built = buildRecord(
      {
        url: valueOf(row, 'url'),
        shortcode: valueOf(row, 'shortcode'),
        username: valueOf(row, 'username'),
        caption: valueOf(row, 'caption'),
        publishedAt: valueOf(row, 'publishedAt'),
        postType: valueOf(row, 'postType'),
        sourcePageUrl: valueOf(row, 'sourcePageUrl'),
        sourceName: valueOf(row, 'sourceName'),
        sourceKind: valueOf(row, 'sourceKind'),
        observedAt: valueOf(row, 'observedAt'),
        thumbnailUrl: valueOf(row, 'thumbnailUrl'),
        mediaUrl: valueOf(row, 'mediaUrl'),
        mediaType: valueOf(row, 'mediaType'),
        rightsStatus: valueOf(row, 'rightsStatus'),
        rightsBasisUrl: valueOf(row, 'rightsBasisUrl')
      },
      ctx,
      i + 1,
      i + 1
    )
    if ('error' in built) errors.push({ line: i + 1, code: built.error, detail: built.detail })
    else records.push(built.record)
  }

  return finalize(records, errors, total, 'csv')
}

function parseTxtImport(text: string, ctx: RowContext): ParsedHistoricalImport {
  const records: HistoricalDiscoveryRecord[] = []
  const errors: HistoricalImportRowError[] = []
  let total = 0
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    total++
    if (total > HISTORICAL_LIMITS.maxImportRecords) {
      errors.push({ line: i + 1, code: 'too_many_records' })
      break
    }
    const rowNumber = i + 1
    const isUrl = /^https?:\/\//i.test(line)
    const built = buildRecord(isUrl ? { url: line } : { shortcode: line }, ctx, rowNumber, rowNumber)
    if ('error' in built) errors.push({ line: rowNumber, code: built.error, detail: built.detail })
    else records.push(built.record)
  }
  return finalize(records, errors, total, 'txt')
}

function parseJsonImport(text: string, ctx: RowContext): ParsedHistoricalImport {
  const records: HistoricalDiscoveryRecord[] = []
  const errors: HistoricalImportRowError[] = []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      records,
      errors: [{ line: 1, code: 'invalid_json' }],
      total: 0,
      duplicates: 0,
      invalid: 1,
      format: 'json'
    }
  }

  const obj = parsed as Record<string, unknown> | unknown[] | null
  const list = Array.isArray(obj)
    ? obj
    : obj && typeof obj === 'object' && Array.isArray((obj as Record<string, unknown>).records)
      ? ((obj as Record<string, unknown>).records as unknown[])
      : null

  if (!list) {
    return { records, errors: [{ line: 1, code: 'invalid_record', detail: 'records' }], total: 0, duplicates: 0, invalid: 1, format: 'json' }
  }

  let total = 0
  for (let i = 0; i < list.length; i++) {
    const raw = list[i]
    total++
    if (total > HISTORICAL_LIMITS.maxImportRecords) {
      errors.push({ line: i + 1, code: 'too_many_records' })
      break
    }
    if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) {
      errors.push({ line: i + 1, code: 'invalid_record' })
      continue
    }
    const rec = raw as Record<string, unknown>
    const source = (rec.source && typeof rec.source === 'object' ? rec.source : {}) as Record<string, unknown>
    const recordRights = normalizeRights(rec.rightsStatus)
    const recordBasis = isSafeHttpsUrl(rec.rightsBasisUrl) ? rec.rightsBasisUrl : undefined
    const mediaHints: HistoricalMediaHint[] = []
    if (Array.isArray(rec.media)) {
      rec.media.slice(0, 50).forEach((m, mi) => {
        if (typeof m !== 'object' || m == null) return
        const mm = m as Record<string, unknown>
        const publicUrl =
          fieldString(mm, ['publicAssetUrl', 'mediaUrl', 'url', 'assetUrl', 'downloadUrl']) ?? undefined
        const previewUrl = fieldString(mm, ['previewUrl', 'thumbnailUrl', 'thumb']) ?? undefined
        if (publicUrl && !isSafeHttpsUrl(publicUrl)) return
        if (previewUrl && !isSafeHttpsUrl(previewUrl)) return
        if (!publicUrl && !previewUrl) return
        const typeRaw = typeof mm.mediaType === 'string' ? mm.mediaType : typeof mm.type === 'string' ? mm.type : undefined
        const idxRaw = mm.mediaIndex ?? mm.index
        mediaHints.push({
          mediaIndex:
            typeof idxRaw === 'number' && Number.isInteger(idxRaw) && idxRaw >= 0 && idxRaw < 1000
              ? idxRaw
              : mi,
          mediaType: parseMediaType(typeRaw, publicUrl ?? previewUrl ?? ''),
          publicAssetUrl: publicUrl,
          previewUrl,
          sourcePageUrl: isSafeHttpsUrl(source.pageUrl) ? source.pageUrl : '',
          sourcePermission: 'allowed_public_metadata',
          rightsStatus: normalizeRights(mm.rightsStatus) ?? recordRights,
          rightsBasisUrl: isSafeHttpsUrl(mm.rightsBasisUrl) ? mm.rightsBasisUrl : recordBasis
        })
      })
    }

    const built = buildRecord(
      {
        url: fieldString(rec, ['postUrl', 'url', 'permalink', 'canonicalPostUrl']),
        shortcode: fieldString(rec, ['shortcode', 'code']),
        username: fieldString(rec, ['claimedAuthor', 'username', 'owner', 'author']),
        caption: fieldString(rec, ['caption', 'text'], MAX_CAPTION),
        publishedAt: fieldString(rec, ['publishedAt', 'published_at', 'takenAt', 'taken_at'], 64),
        publishedAtConfidence:
          typeof rec.publishedAtConfidence === 'string' ? rec.publishedAtConfidence : undefined,
        postType: fieldString(rec, ['postType', 'post_type', 'type'], 32),
        sourcePageUrl: fieldString(source, ['pageUrl', 'url', 'sourceUrl']),
        sourceName: fieldString(source, ['name', 'displayName'], 200),
        sourceKind: typeof source.kind === 'string' ? source.kind : undefined,
        observedAt: fieldString(source, ['observedAt', 'archivedAt'], 64),
        mediaHints
      },
      ctx,
      i + 1,
      i + 1
    )
    if ('error' in built) errors.push({ line: i + 1, code: built.error, detail: built.detail })
    else records.push(built.record)
  }

  return finalize(records, errors, total, 'json')
}

function finalize(
  records: HistoricalDiscoveryRecord[],
  errors: HistoricalImportRowError[],
  total: number,
  format: HistoricalImportFormat
): ParsedHistoricalImport {
  const seen = new Set<string>()
  let duplicates = 0
  for (const r of records) {
    const key = r.shortcode ?? r.canonicalPostUrl ?? r.sourceRecordKey
    if (seen.has(key)) duplicates++
    else seen.add(key)
  }
  return {
    records,
    errors: errors.slice(0, MAX_ERRORS),
    total,
    duplicates,
    invalid: errors.length,
    format
  }
}

/** 粘贴内容格式自适应：JSON → CSV（有已知表头或逗号）→ TXT */
export function detectImportFormat(text: string): HistoricalImportFormat {
  const s = text.replace(/^﻿/, '').trimStart()
  if (s.startsWith('{') || s.startsWith('[')) return 'json'
  const firstLine = s.split(/\r?\n/, 1)[0] ?? ''
  if (firstLine.includes(',')) return 'csv'
  return 'txt'
}

export interface ParseManualImportInput {
  text: string
  fileName: string
  sha256: string
  format?: HistoricalImportFormat
  observedAt?: number
}

export function parseManualImport(input: ParseManualImportInput): ParsedHistoricalImport {
  const ctx: RowContext = {
    fileName: input.fileName,
    sha256: input.sha256,
    format: input.format ?? detectImportFormat(input.text),
    observedAt: input.observedAt ?? Date.now()
  }
  const text = input.text.replace(/^﻿/, '')
  if (ctx.format === 'json') return parseJsonImport(text, ctx)
  if (ctx.format === 'csv') return parseCsvImport(text, ctx)
  return parseTxtImport(text, ctx)
}
