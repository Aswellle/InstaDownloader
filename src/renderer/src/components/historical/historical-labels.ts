import type {
  HistoricalAssetStatus,
  HistoricalErrorCode,
  HistoricalEvidenceType,
  HistoricalIdentityStatus,
  HistoricalImportRowErrorCode,
  HistoricalRightsStatus,
  HistoricalRunStatus,
  HistoricalSourceView
} from '@shared/historical'
import type { MessageKey } from '@/i18n/zh-CN'

/** 历史发现界面的状态 → i18n 键映射（集中维护，避免文案散落） */

export type BadgeTone =
  | 'waiting'
  | 'downloading'
  | 'paused'
  | 'success'
  | 'failed'
  | 'canceled'
  | 'neutral'

export const SOURCE_NAME_KEY: Record<string, MessageKey> = {
  'manual-import': 'historical.sourceManual',
  'brave-search': 'historical.sourceBrave',
  'public-directory': 'historical.sourceDirectory',
  wayback: 'historical.sourceWayback'
}

export const SOURCE_NOTE_KEY: Record<string, MessageKey> = {
  'manual-import': 'historical.sourceNotes.manual',
  'brave-search': 'historical.sourceNotes.brave',
  'public-directory': 'historical.sourceNotes.directory',
  wayback: 'historical.sourceNotes.wayback'
}

export const SOURCE_STATUS_KEY: Record<HistoricalSourceView['status'], MessageKey> = {
  ready: 'historical.sourceStatus.ready',
  not_configured: 'historical.sourceStatus.not_configured',
  review_required: 'historical.sourceStatus.review_required',
  blocked: 'historical.sourceStatus.blocked'
}

export const KEY_ORIGIN_KEY: Record<'env' | 'encrypted' | 'session', MessageKey> = {
  env: 'historical.searchKeyOrigins.env',
  encrypted: 'historical.searchKeyOrigins.encrypted',
  session: 'historical.searchKeyOrigins.session'
}

export const IDENTITY_KEY: Record<HistoricalIdentityStatus, MessageKey> = {
  verified_official_post: 'historical.identity.verified_official_post',
  probable_official_post: 'historical.identity.probable_official_post',
  fan_archive_reference: 'historical.identity.fan_archive_reference',
  unverified_candidate: 'historical.identity.unverified_candidate',
  conflicted: 'historical.identity.conflicted',
  rejected_mismatch: 'historical.identity.rejected_mismatch'
}

export const IDENTITY_TONE: Record<HistoricalIdentityStatus, BadgeTone> = {
  verified_official_post: 'success',
  probable_official_post: 'downloading',
  fan_archive_reference: 'paused',
  unverified_candidate: 'waiting',
  conflicted: 'paused',
  rejected_mismatch: 'failed'
}

export const ASSET_STATUS_KEY: Record<HistoricalAssetStatus, MessageKey> = {
  metadata_only: 'historical.assetStatus.metadata_only',
  preview_only: 'historical.assetStatus.preview_only',
  reference_only: 'historical.assetStatus.reference_only',
  public_copy_available: 'historical.assetStatus.public_copy_available',
  rights_review_required: 'historical.assetStatus.rights_review_required',
  access_restricted: 'historical.assetStatus.access_restricted',
  unavailable: 'historical.assetStatus.unavailable',
  queued: 'historical.assetStatus.queued',
  downloaded_verified: 'historical.assetStatus.downloaded_verified',
  download_failed: 'historical.assetStatus.download_failed'
}

export const ASSET_STATUS_TONE: Record<HistoricalAssetStatus, BadgeTone> = {
  metadata_only: 'waiting',
  preview_only: 'waiting',
  reference_only: 'waiting',
  public_copy_available: 'downloading',
  rights_review_required: 'paused',
  access_restricted: 'failed',
  unavailable: 'failed',
  queued: 'downloading',
  downloaded_verified: 'success',
  download_failed: 'failed'
}

export const RIGHTS_KEY: Record<HistoricalRightsStatus, MessageKey> = {
  owner_authorized: 'historical.rights.owner_authorized',
  explicit_license: 'historical.rights.explicit_license',
  source_terms_allow_personal_download: 'historical.rights.source_terms_allow_personal_download',
  personal_reference_unverified: 'historical.rights.personal_reference_unverified',
  unknown: 'historical.rights.unknown',
  prohibited: 'historical.rights.prohibited'
}

export const EVIDENCE_TYPE_KEY: Record<HistoricalEvidenceType, MessageKey> = {
  official_index: 'historical.evidenceType.official_index',
  search_result: 'historical.evidenceType.search_result',
  directory_record: 'historical.evidenceType.directory_record',
  fan_archive: 'historical.evidenceType.fan_archive',
  web_archive: 'historical.evidenceType.web_archive',
  user_import: 'historical.evidenceType.user_import'
}

export const RUN_STATUS_KEY: Record<HistoricalRunStatus, MessageKey> = {
  PENDING: 'historical.run.PENDING',
  RUNNING: 'historical.run.RUNNING',
  PARTIAL: 'historical.run.PARTIAL',
  COMPLETED: 'historical.run.COMPLETED',
  FAILED: 'historical.run.FAILED',
  CANCELED: 'historical.run.CANCELED'
}

export const RUN_STATUS_TONE: Record<HistoricalRunStatus, BadgeTone> = {
  PENDING: 'waiting',
  RUNNING: 'downloading',
  PARTIAL: 'paused',
  COMPLETED: 'success',
  FAILED: 'failed',
  CANCELED: 'canceled'
}

export const CONFIDENCE_KEY = {
  exact: 'historical.candidates.confidence.exact',
  approximate: 'historical.candidates.confidence.approximate',
  unknown: 'historical.candidates.confidence.unknown'
} as const satisfies Record<'exact' | 'approximate' | 'unknown', MessageKey>

export const IMPORT_ERROR_KEY: Record<HistoricalImportRowErrorCode, MessageKey> = {
  invalid_url: 'historical.importErrors.invalid_url',
  invalid_shortcode: 'historical.importErrors.invalid_shortcode',
  missing_post_reference: 'historical.importErrors.missing_post_reference',
  invalid_field: 'historical.importErrors.invalid_field',
  invalid_record: 'historical.importErrors.invalid_record',
  invalid_json: 'historical.importErrors.invalid_json',
  too_many_records: 'historical.importErrors.too_many_records'
}

export const ERROR_KEY: Record<HistoricalErrorCode, MessageKey> = {
  HI_INVALID_INPUT: 'historical.errors.invalid',
  HI_SOURCE_DISABLED: 'historical.errors.sourceDisabled',
  HI_SOURCE_NOT_CONFIGURED: 'historical.errors.sourceNotConfigured',
  HI_SOURCE_BLOCKED: 'historical.errors.sourceBlocked',
  HI_SOURCE_RATE_LIMITED: 'historical.errors.rateLimited',
  HI_SOURCE_FAILED: 'historical.errors.sourceFailed',
  HI_SOURCE_PARSE_CHANGED: 'historical.errors.parseChanged',
  HI_IMPORT_EMPTY: 'historical.errors.importEmpty',
  HI_IMPORT_TOO_LARGE: 'historical.errors.importTooLarge',
  HI_IMPORT_TOKEN_INVALID: 'historical.errors.importTokenInvalid',
  HI_RUN_NOT_FOUND: 'historical.errors.runNotFound',
  HI_CANDIDATE_NOT_FOUND: 'historical.errors.candidateNotFound',
  HI_ASSET_NOT_FOUND: 'historical.errors.assetNotFound',
  HI_ASSET_NOT_DOWNLOADABLE: 'historical.errors.assetNotDownloadable',
  HI_RIGHTS_NOT_CLEARED: 'historical.errors.rightsNotCleared',
  HI_NETWORK: 'historical.errors.network',
  HI_EXPORT_FAILED: 'historical.errors.exportFailed',
  HI_CANCELED: 'historical.errors.canceled'
}
