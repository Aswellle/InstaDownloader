import type {
  HistoricalEvidenceType,
  HistoricalIdentityStatus,
  HistoricalTarget
} from '@shared/historical'
import { normalizeUsername } from './url-normalizer'

/**
 * 归属裁决：基于“来源记录明确声明的作者 + 来源类型”，不做浮点打分。
 *
 * - 官方索引 / 目录记录明确 owner 与目标一致 → verified_official_post。
 * - 人工导入是用户提供的线索，不是来源方出具的结构化记录；即使作者
 *   与目标一致也只能作为 probable，不能自证为官方原帖。
 * - 搜索摘要、网页快照、粉丝档案的同类声明 → probable（二手证据）。
 * - 多个独立来源但都无作者字段 → probable（支持但没有直接 owner 证据）。
 * - 粉丝档案线索 → fan_archive_reference，单独分组。
 * - 同一候选同时出现“目标作者”与“其他作者”的明确声明 → conflicted；
 *   无作者来源的数量不能掩盖这一冲突。
 * - 只有明确指向其他作者的记录 → rejected_mismatch，即使同时存在
 *   无作者来源也不降级为 unverified。
 *
 * 禁止用 caption / snippet 文本推断归属：本函数只读取结构化作者字段。
 */

export interface IdentityEvidence {
  sourceId: string
  evidenceType: HistoricalEvidenceType
  claimedAuthor?: string | null
}

const STRUCTURED = new Set<HistoricalEvidenceType>([
  'official_index',
  'directory_record'
])

export function verifyIdentity(
  evidence: readonly IdentityEvidence[],
  target: HistoricalTarget
): HistoricalIdentityStatus {
  const targetSet = new Set(
    [target.username, ...target.aliases].map((s) => s.toLowerCase()).filter(Boolean)
  )

  let verified = false
  let probable = false
  let fan = false
  let mismatch = false
  const sources = new Set<string>()

  for (const e of evidence) {
    sources.add(e.sourceId)
    if (e.evidenceType === 'fan_archive') fan = true
    const author = normalizeUsername(e.claimedAuthor ?? '')
    if (!author) continue
    if (targetSet.has(author)) {
      if (STRUCTURED.has(e.evidenceType)) verified = true
      else probable = true
    } else {
      mismatch = true
      if (e.evidenceType === 'fan_archive') fan = true
    }
  }

  // 明确冲突优先：目标作者与其他作者的声明同时存在时，不能用
  // “无作者来源更多”或“结构化来源更强”把冲突掩盖掉。
  if ((verified || probable) && mismatch) return 'conflicted'
  if (verified) return 'verified_official_post'
  if (probable) return 'probable_official_post'
  if (fan) return 'fan_archive_reference'
  if (evidence.length === 0) return 'unverified_candidate'
  // 明确的他人作者声明是强否定；无作者来源不能把它降级为 unverified。
  if (mismatch) return 'rejected_mismatch'
  if (sources.size >= 2) return 'probable_official_post'
  return 'unverified_candidate'
}
