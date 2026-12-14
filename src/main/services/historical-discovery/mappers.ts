import type {
  HistoricalAssetView,
  HistoricalCandidateSummary,
  HistoricalEvidenceView,
  HistoricalRunView
} from '@shared/historical'
import type {
  AssetRow,
  CandidateRow,
  CandidateWithCounts,
  EvidenceRow,
  RunRow
} from '../../db/historical-repos'

/** DB row → IPC DTO；raw_evidence_json 解析失败时回退为空对象，不抛错 */

export function runView(row: RunRow): HistoricalRunView {
  return {
    id: row.id,
    targetKey: row.target_key,
    username: row.username,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    sourceCount: row.source_count,
    candidateCount: row.candidate_count,
    newEvidenceCount: row.new_evidence_count,
    linkedEvidenceCount: row.linked_evidence_count,
    errorSummary: row.error_summary,
    createdAt: row.created_at
  }
}

export function candidateSummary(
  row: CandidateRow,
  counts: { evidenceCount: number; assetCount: number; downloadableAssetCount: number }
): HistoricalCandidateSummary {
  return {
    id: row.id,
    shortcode: row.shortcode,
    canonicalPostUrl: row.canonical_post_url,
    postType: row.post_type,
    claimedAuthor: row.claimed_author,
    caption: row.caption,
    publishedAt: row.published_at,
    publishedAtConfidence: row.published_at_confidence,
    identityStatus: row.identity_status,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    evidenceCount: counts.evidenceCount,
    assetCount: counts.assetCount,
    downloadableAssetCount: counts.downloadableAssetCount
  }
}

export function candidateSummaryWithCounts(row: CandidateWithCounts): HistoricalCandidateSummary {
  return candidateSummary(row, {
    evidenceCount: Number(row.evidence_count ?? 0),
    assetCount: Number(row.asset_count ?? 0),
    downloadableAssetCount: Number(row.downloadable_asset_count ?? 0)
  })
}

export function evidenceView(row: EvidenceRow, sourceDisplayName: string): HistoricalEvidenceView {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceDisplayName,
    evidenceType: row.evidence_type,
    claimedAuthor: row.claimed_author,
    sourcePageUrl: row.source_page_url,
    canonicalUrl: row.canonical_url,
    observedAt: row.observed_at,
    publishedAtClaim: row.published_at_claim,
    publishedAtConfidence: row.published_at_confidence,
    rawEvidence: parseRaw(row.raw_evidence_json)
  }
}

export function assetView(row: AssetRow): HistoricalAssetView {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    mediaIndex: row.media_index,
    mediaType: row.media_type,
    previewUrl: row.preview_url,
    publicAssetUrl: row.public_asset_url,
    sourceHost: row.source_host,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    assetStatus: row.asset_status,
    rightsStatus: row.rights_status,
    rightsBasisUrl: row.rights_basis_url,
    localPath: row.local_path,
    sha256: row.sha256,
    taskId: row.task_id,
    verifiedUrl: row.verified_url,
    redirectChain: parseChain(row.redirect_chain_json),
    verifiedAt: row.verified_at
  }
}

function parseChain(text: string | null): string[] {
  if (!text) return []
  try {
    const value: unknown = JSON.parse(text)
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function parseRaw(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
