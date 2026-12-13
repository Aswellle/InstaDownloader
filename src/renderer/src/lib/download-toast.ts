import { toast } from 'sonner'
import type { DownloadAddResult } from '@shared/types'
import { i18nT } from '@/i18n'

/** 下载入队结果统一提示：成功数 + 被拒数（被拒明细见 DownloadAddResult.rejected） */
export function toastDownloadResult(result: DownloadAddResult): void {
  if (result.taskIds.length > 0) {
    toast.success(i18nT('download.queued', { n: result.taskIds.length }))
  }
  if (result.rejectedCount > 0) {
    toast.warning(i18nT('download.rejected', { n: result.rejectedCount }))
  }
}
