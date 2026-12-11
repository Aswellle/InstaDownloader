import type { HistoricalDiscoveryRecord, HistoricalTarget } from '@shared/historical'
import type { HistoricalRepos } from '../../db/historical-repos'
import { verifyIdentity } from './identity-verifier'
import { hostnameOf } from './url-normalizer'

/**
 * 把来源记录合并进候选库：
 * - 同 shortcode / 规范化 URL 合并为一个候选；
 * - 每条来源记录独立写入证据（同一来源同一记录幂等）；
 * - 媒体线索落为资产（权利状态原样保存，不因可访问性提升）；
 * - 合并完成后基于全部证据重新计算归属状态。
 *
 * 纯数据编排（无网络、无 Electron），由 Orchestrator/导入服务调用。
 */

export interface MergeResult {
  candidateIds: string[]
  evidenceAdded: number
  assetsTouched: number
}

export function mergeDiscoveryRecords(
  deps: {
    repos: HistoricalRepos
    target: HistoricalTarget
    runId: string
    now?: () => number
  },
  records: readonly HistoricalDiscoveryRecord[]
): MergeResult {
  const touched = new Set<string>()
  let evidenceAdded = 0
  let assetsTouched = 0

  for (const record of records) {
    const shortcode = record.shortcode ?? null
    const canonical = record.canonicalPostUrl ?? null
    if (!shortcode && !canonical) continue

    let candidate = deps.repos.findCandidate(deps.target.targetKey, shortcode, canonical)
    if (!candidate) {
      candidate = deps.repos.insertCandidate({
        targetKey: deps.target.targetKey,
        shortcode,
        canonicalPostUrl: canonical,
        postType: record.postType ?? 'unknown',
        claimedAuthor: record.claimedAuthor ?? null,
        caption: record.caption ?? null,
        publishedAt: record.publishedAt ?? null,
        publishedAtConfidence: record.publishedAtConfidence
      })
    } else {
      deps.repos.mergeCandidateFields(candidate.id, {
        canonicalPostUrl: canonical,
        postType: record.postType,
        claimedAuthor: record.claimedAuthor ?? null,
        caption: record.caption ?? null,
        publishedAt: record.publishedAt ?? null,
        publishedAtConfidence: record.publishedAtConfidence
      })
    }

    const before = deps.repos.listEvidence(candidate.id).length
    const evidence = deps.repos.addEvidence({
      candidateId: candidate.id,
      runId: deps.runId,
      sourceId: record.sourceId,
      sourceRecordKey: record.sourceRecordKey,
      evidenceType: record.evidenceType,
      claimedAuthor: record.claimedAuthor ?? null,
      sourcePageUrl: record.sourcePageUrl,
      canonicalUrl: record.canonicalPostUrl ?? null,
      observedAt: record.observedAt,
      publishedAtClaim: record.publishedAt ?? null,
      publishedAtConfidence: record.publishedAtConfidence,
      rawEvidenceJson: safeJson(record.rawEvidence)
    })
    if (deps.repos.listEvidence(candidate.id).length > before) evidenceAdded++

    for (const hint of record.mediaHints ?? []) {
      if (!hint.publicAssetUrl && !hint.previewUrl) continue
      const url = hint.publicAssetUrl ?? hint.previewUrl ?? ''
      deps.repos.upsertAsset({
        candidateId: candidate.id,
        evidenceId: evidence.id,
        mediaIndex: hint.mediaIndex ?? 0,
        mediaType: hint.mediaType ?? 'unknown',
        previewUrl: hint.previewUrl ?? null,
        publicAssetUrl: hint.publicAssetUrl ?? null,
        sourceHost: hostnameOf(url),
        mimeType: hint.mimeType ?? null,
        rightsStatus: hint.rightsStatus ?? 'unknown',
        rightsBasisUrl: hint.rightsBasisUrl ?? null
      })
      assetsTouched++
    }

    deps.repos.touchCandidate(candidate.id)
    touched.add(candidate.id)
  }

  for (const candidateId of touched) {
    const rows = deps.repos.listEvidence(candidateId)
    deps.repos.setIdentityStatus(
      candidateId,
      verifyIdentity(
        rows.map((e) => ({
          sourceId: e.source_id,
          evidenceType: e.evidence_type,
          claimedAuthor: e.claimed_author
        })),
        deps.target
      )
    )
  }

  return { candidateIds: [...touched], evidenceAdded, assetsTouched }
}

function safeJson(value: Record<string, unknown> | undefined): string {
  try {
    const text = JSON.stringify(value ?? {})
    return text.length > 8192 ? JSON.stringify({ truncated: true }) : text
  } catch {
    return '{}'
  }
}
