import type { HistoricalAssetStatus, HistoricalRightsStatus } from '@shared/historical'
import { DOWNLOADABLE_RIGHTS } from '@shared/historical'

/**
 * 保存许可裁决：与“文件是否可访问”完全独立。
 *
 * 只有 owner_authorized / explicit_license / source_terms_allow_personal_download
 * 允许入队；source_terms 还必须有条款 URL 与核验时间，避免把“公开可见”
 * 当成“允许保存”。
 */

export type EnqueueBlockReason = 'status' | 'rights' | 'rights_basis'

export interface RightsSubject {
  asset_status: HistoricalAssetStatus
  rights_status: HistoricalRightsStatus
  rights_basis_url: string | null
  rights_checked_at: number | null
}

export function rightsAreDownloadable(rights: HistoricalRightsStatus): boolean {
  return DOWNLOADABLE_RIGHTS.includes(rights)
}

/** 已核实且允许保存的资产才可入队；download_failed 允许用户重试 */
export function enqueueBlockReason(asset: RightsSubject): EnqueueBlockReason | null {
  const statusOk =
    asset.asset_status === 'public_copy_available' || asset.asset_status === 'download_failed'
  if (!statusOk) return 'status'
  if (!rightsAreDownloadable(asset.rights_status)) return 'rights'
  if (
    asset.rights_status === 'source_terms_allow_personal_download' &&
    (!asset.rights_basis_url || !asset.rights_checked_at)
  ) {
    return 'rights_basis'
  }
  return null
}

export function canEnqueueAsset(asset: RightsSubject): boolean {
  return enqueueBlockReason(asset) === null
}
