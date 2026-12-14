/**
 * 多来源历史发现与证据化归档：跨进程共享契约。
 *
 * 与 `types.ts` 的关系：现有媒体/任务契约保持不变；本文件只描述历史发现
 * 子系统（discovery / verification / preservation）的 DTO 与状态枚举。
 * 主进程、preload、渲染层必须共同引用这一份定义。
 *
 * 关键语义（实现与 UI 都不得含糊）：
 * - 发现 ≠ 核验：candidate 只是线索，identityStatus 才是归属结论。
 * - 有 URL ≠ 有媒体：assetStatus 为 reference_only 时文件未经验证。
 * - 媒体可访问 ≠ 允许保存：rightsStatus 独立于 assetStatus。
 * - downloaded_verified 只有在文件落盘且 SHA-256 校验通过后才会出现。
 */

export type HistoricalSourceKind =
  | 'manual_import'
  | 'search_api'
  | 'public_directory'
  | 'web_archive'

export type SourcePermission =
  | 'allowed_public_metadata'
  | 'allowed_public_media'
  | 'manual_review_required'
  | 'metadata_only'
  | 'blocked'

export type HistoricalEvidenceType =
  | 'official_index'
  | 'search_result'
  | 'directory_record'
  | 'fan_archive'
  | 'web_archive'
  | 'user_import'

export type PublishedAtConfidence = 'exact' | 'approximate' | 'unknown'

export type HistoricalPostType = 'post' | 'reel' | 'tv' | 'unknown'

/** 归属结论：离散状态，不用浮点“可信度”掩盖证据差异 */
export type HistoricalIdentityStatus =
  | 'verified_official_post'
  | 'probable_official_post'
  | 'fan_archive_reference'
  | 'unverified_candidate'
  | 'conflicted'
  | 'rejected_mismatch'

/** 媒体资产状态（文件层面的真相） */
export type HistoricalAssetStatus =
  | 'metadata_only'
  | 'preview_only'
  | 'reference_only'
  | 'public_copy_available'
  | 'rights_review_required'
  | 'access_restricted'
  | 'unavailable'
  | 'queued'
  | 'downloaded_verified'
  | 'download_failed'

/** 保存许可（权利层面的真相，独立于可访问性） */
export type HistoricalRightsStatus =
  | 'owner_authorized'
  | 'explicit_license'
  | 'source_terms_allow_personal_download'
  | 'personal_reference_unverified'
  | 'unknown'
  | 'prohibited'

export type HistoricalRunStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'PARTIAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELED'

/** 允许入队的许可状态；其余状态一律只展示证据 */
export const DOWNLOADABLE_RIGHTS: readonly HistoricalRightsStatus[] = [
  'owner_authorized',
  'explicit_license',
  'source_terms_allow_personal_download'
]

/** 保守上限（IPC 信任边界与 UI 共用） */
export const HISTORICAL_LIMITS = {
  maxImportRecords: 2000,
  maxImportBytes: 2 * 1024 * 1024,
  maxPasteBytes: 256 * 1024,
  maxEnqueueAssets: 50,
  maxAliases: 10,
  maxUsernameLength: 30,
  maxUrlLength: 2048,
  maxCaptionLength: 2000,
  maxSearchQueries: 6,
  maxSearchResultsPerQuery: 20,
  maxWaybackSnapshots: 5,
  maxDirectoryLinks: 300
} as const

export interface HistoricalTarget {
  targetKey: string
  platform: 'instagram'
  username: string
  displayName: string
  profileUrl: string
  aliases: string[]
}

export interface HistoricalMediaHint {
  mediaIndex?: number
  mediaType: 'image' | 'video' | 'unknown'
  previewUrl?: string
  publicAssetUrl?: string
  sourcePageUrl: string
  mimeType?: string
  sourcePermission: SourcePermission
  /** 导入方可选声明；未声明按 unknown 处理（不可下载） */
  rightsStatus?: HistoricalRightsStatus
  rightsBasisUrl?: string
}

export interface HistoricalDiscoveryRecord {
  sourceId: string
  sourceKind: HistoricalSourceKind
  sourceRecordKey: string
  observedAt: number
  sourcePageUrl: string
  canonicalPostUrl?: string
  shortcode?: string
  claimedAuthor?: string
  caption?: string
  publishedAt?: number
  publishedAtConfidence: PublishedAtConfidence
  postType?: HistoricalPostType
  mediaHints?: HistoricalMediaHint[]
  evidenceType: HistoricalEvidenceType
  sourcePermission: SourcePermission
  rawEvidence: Record<string, unknown>
}

// ---------------------------------------------------------------- UI / IPC DTO

export interface HistoricalSourceView {
  id: string
  kind: HistoricalSourceKind
  displayName: string
  documentationUrl?: string
  /** 当前版本是否允许自动查询（未审核站点为 false） */
  enabled: boolean
  /** 已具备运行条件（例如搜索 API 已配置 Key） */
  configured: boolean
  status: 'ready' | 'not_configured' | 'review_required' | 'blocked'
  permission: SourcePermission
  note?: string
  allowedHosts: string[]
}

export interface HistoricalRunView {
  id: string
  targetKey: string
  username: string
  status: HistoricalRunStatus
  startedAt: number | null
  finishedAt: number | null
  sourceCount: number
  candidateCount: number
  newEvidenceCount: number
  linkedEvidenceCount: number
  errorSummary: string | null
  createdAt: number
}

export interface HistoricalCandidateSummary {
  id: string
  shortcode: string | null
  canonicalPostUrl: string | null
  postType: HistoricalPostType
  claimedAuthor: string | null
  caption: string | null
  publishedAt: number | null
  publishedAtConfidence: PublishedAtConfidence
  identityStatus: HistoricalIdentityStatus
  firstSeenAt: number
  lastSeenAt: number
  evidenceCount: number
  assetCount: number
  downloadableAssetCount: number
}

export interface HistoricalEvidenceView {
  id: string
  sourceId: string
  sourceDisplayName: string
  evidenceType: HistoricalEvidenceType
  claimedAuthor: string | null
  sourcePageUrl: string
  canonicalUrl: string | null
  observedAt: number
  publishedAtClaim: number | null
  publishedAtConfidence: PublishedAtConfidence
  rawEvidence: Record<string, unknown>
}

export interface HistoricalAssetView {
  id: string
  candidateId: string
  mediaIndex: number
  mediaType: 'image' | 'video' | 'unknown'
  previewUrl: string | null
  publicAssetUrl: string | null
  sourceHost: string | null
  mimeType: string | null
  byteSize: number | null
  assetStatus: HistoricalAssetStatus
  rightsStatus: HistoricalRightsStatus
  rightsBasisUrl: string | null
  localPath: string | null
  sha256: string | null
  taskId: string | null
  /** 核验后的最终 URL（可能经过重定向） */
  verifiedUrl: string | null
  /** 核验时逐跳校验过的 URL */
  redirectChain: string[]
  verifiedAt: number | null
}

export interface HistoricalCandidateDetail extends HistoricalCandidateSummary {
  evidence: HistoricalEvidenceView[]
  assets: HistoricalAssetView[]
}

export interface HistoricalCandidatePage {
  items: HistoricalCandidateSummary[]
  total: number
  offset: number
  limit: number
}

export interface HistoricalCandidateQuery {
  targetKey?: string
  runId?: string
  identityStatus?: HistoricalIdentityStatus[]
  offset?: number
  limit?: number
}

export interface StartHistoricalDiscoveryInput {
  username: string
  displayName?: string
  aliases?: string[]
  sources: string[]
  directoryUrl?: string
  since?: number
  until?: number
  limit?: number
}

export type HistoricalImportFormat = 'csv' | 'json' | 'txt'

export type HistoricalImportRowErrorCode =
  | 'invalid_url'
  | 'invalid_shortcode'
  | 'missing_post_reference'
  | 'invalid_field'
  | 'invalid_record'
  | 'invalid_json'
  | 'too_many_records'

export interface HistoricalImportRowError {
  line: number
  code: HistoricalImportRowErrorCode
  /** 可选的非敏感细节（字段名、截断后的原始值），界面不直接展示原文 */
  detail?: string
}

export interface HistoricalImportPreview {
  token: string
  fileName: string
  byteSize: number
  sha256: string
  format: HistoricalImportFormat
  total: number
  valid: number
  invalid: number
  duplicates: number
  sample: Array<{
    shortcode: string | null
    canonicalPostUrl: string | null
    claimedAuthor: string | null
    evidenceType: HistoricalEvidenceType
  }>
  errors: HistoricalImportRowError[]
}

export interface HistoricalImportResult {
  run: HistoricalRunView
  imported: number
  skipped: number
}

export interface HistoricalEnqueueResult {
  taskIds: string[]
  assetIds: string[]
  rejected: Array<{ assetId: string; reason: string }>
}

export interface HistoricalExportResult {
  path: string
  bytes: number
  format: 'json' | 'csv'
}

export interface HistoricalSearchKeyStatus {
  configured: boolean
  /** 持久化加密是否可用；不可用时只在本次会话内有效 */
  persisted: boolean
  /** 来源：环境变量 / 加密文件 / 仅内存 */
  origin: 'env' | 'encrypted' | 'session' | null
}

export type HistoricalErrorCode =
  | 'HI_INVALID_INPUT'
  | 'HI_SOURCE_DISABLED'
  | 'HI_SOURCE_NOT_CONFIGURED'
  | 'HI_SOURCE_BLOCKED'
  | 'HI_SOURCE_RATE_LIMITED'
  | 'HI_SOURCE_FAILED'
  | 'HI_SOURCE_PARSE_CHANGED'
  | 'HI_IMPORT_EMPTY'
  | 'HI_IMPORT_TOO_LARGE'
  | 'HI_IMPORT_TOKEN_INVALID'
  | 'HI_RUN_NOT_FOUND'
  | 'HI_CANDIDATE_NOT_FOUND'
  | 'HI_ASSET_NOT_FOUND'
  | 'HI_ASSET_NOT_DOWNLOADABLE'
  | 'HI_RIGHTS_NOT_CLEARED'
  | 'HI_NETWORK'
  | 'HI_EXPORT_FAILED'
  | 'HI_CANCELED'

export interface HistoricalError {
  code: HistoricalErrorCode
  message: string
}

export type HistoricalResult<T> = T | { error: HistoricalError }

export function isHistoricalError<T>(v: HistoricalResult<T>): v is { error: HistoricalError } {
  return typeof v === 'object' && v !== null && 'error' in v
}
