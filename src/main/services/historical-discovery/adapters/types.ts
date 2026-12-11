import type {
  HistoricalDiscoveryRecord,
  HistoricalSourceKind,
  HistoricalSourceView,
  HistoricalTarget,
  SourcePermission
} from '@shared/historical'

/**
 * 来源适配器契约：只返回标准化的发现记录，不写 SQLite、不发 IPC、
 * 不创建下载任务。去重、核验、持久化由 Orchestrator 负责。
 */

export interface HistoricalSearchContext {
  target: HistoricalTarget
  /** 用户显式选择/提供的公开页面 URL（仅 public_directory 使用） */
  directoryUrl?: string
  query?: string
  since?: number
  until?: number
  limit: number
  signal?: AbortSignal
}

export interface HistoricalSourceCapabilities {
  supportsUsername: boolean
  supportsUrl: boolean
  supportsShortcode: boolean
  supportsKeyword: boolean
  supportsTimeRange: boolean
  maxResults: number
}

export interface AdapterStatus {
  enabled: boolean
  configured: boolean
  status: HistoricalSourceView['status']
  permission: SourcePermission
  note?: string
}

export interface HistoricalSourceAdapter {
  readonly id: string
  readonly kind: HistoricalSourceKind
  readonly displayName: string
  readonly documentationUrl?: string
  readonly allowedHosts: readonly string[]
  getCapabilities(): HistoricalSourceCapabilities
  getStatus(): AdapterStatus
  discover(context: HistoricalSearchContext): Promise<HistoricalDiscoveryRecord[]>
}
