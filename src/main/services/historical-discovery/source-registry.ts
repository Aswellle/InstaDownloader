import type { HistoricalSourceView } from '@shared/historical'
import type { HistoricalRepos } from '../../db/historical-repos'
import type { HttpTextFn } from './http'
import { HostRequestCoordinator } from './host-coordinator'
import { BraveSearchAdapter } from './adapters/search-api.adapter'
import { PublicDirectoryAdapter, type DirectorySitePolicy } from './adapters/public-directory.adapter'
import { WaybackAdapter } from './adapters/wayback.adapter'
import type { HistoricalSourceAdapter } from './adapters/types'

/**
 * 来源注册表：适配器实例、UI 来源状态与数据库来源行的唯一装配点。
 * 未配置/未审核的来源只是“不可用”，不会拖垮其他来源的运行。
 */

const MANUAL_IMPORT_VIEW: HistoricalSourceView = {
  id: 'manual-import',
  kind: 'manual_import',
  displayName: 'Manual import',
  enabled: true,
  configured: true,
  status: 'ready',
  permission: 'allowed_public_metadata',
  note: 'user_supplied_file',
  allowedHosts: []
}

export interface SourceRegistryOptions {
  searchApiKey: () => string | null
  http?: HttpTextFn
  now?: () => number
  minIntervalMs?: number
  directoryPolicies?: readonly DirectorySitePolicy[]
  coordinator?: HostRequestCoordinator
}

export class HistoricalSourceRegistry {
  private readonly adapters = new Map<string, HistoricalSourceAdapter>()
  private readonly brave: BraveSearchAdapter
  private readonly directory: PublicDirectoryAdapter
  private readonly wayback: WaybackAdapter
  readonly coordinator: HostRequestCoordinator

  constructor(opts: SourceRegistryOptions) {
    this.coordinator =
      opts.coordinator ??
      new HostRequestCoordinator({
        now: opts.now,
        minIntervalMs: opts.minIntervalMs ?? 1100
      })
    this.brave = new BraveSearchAdapter({
      apiKey: opts.searchApiKey,
      http: opts.http,
      now: opts.now,
      minIntervalMs: opts.minIntervalMs,
      coordinator: this.coordinator
    })
    this.directory = new PublicDirectoryAdapter({
      policies: opts.directoryPolicies,
      http: opts.http,
      now: opts.now,
      minIntervalMs: opts.minIntervalMs,
      coordinator: this.coordinator
    })
    this.wayback = new WaybackAdapter({
      http: opts.http,
      now: opts.now,
      minIntervalMs: opts.minIntervalMs,
      coordinator: this.coordinator
    })
    for (const a of [this.brave, this.directory, this.wayback]) {
      this.adapters.set(a.id, a)
    }
  }

  getAdapter(id: string): HistoricalSourceAdapter | null {
    return this.adapters.get(id) ?? null
  }

  /** UI 来源列表：人工导入固定可用，其他按配置/审核状态展示 */
  list(): HistoricalSourceView[] {
    const views: HistoricalSourceView[] = [{ ...MANUAL_IMPORT_VIEW }]
    for (const adapter of this.adapters.values()) {
      const status = adapter.getStatus()
      views.push({
        id: adapter.id,
        kind: adapter.kind,
        displayName: adapter.displayName,
        documentationUrl: adapter.documentationUrl,
        enabled: status.enabled,
        configured: status.configured,
        status: status.status,
        permission: status.permission,
        note: status.note,
        allowedHosts: [...adapter.allowedHosts]
      })
    }
    return views
  }

  /** 幂等写入来源行；不覆盖已有人工审核结果 */
  seed(repos: HistoricalRepos): void {
    repos.ensureSource({
      sourceKey: MANUAL_IMPORT_VIEW.id,
      kind: MANUAL_IMPORT_VIEW.kind,
      displayName: MANUAL_IMPORT_VIEW.displayName,
      permissionStatus: MANUAL_IMPORT_VIEW.permission,
      enabled: true,
      config: { origin: 'local_file' }
    })
    for (const adapter of this.adapters.values()) {
      const status = adapter.getStatus()
      repos.ensureSource({
        sourceKey: adapter.id,
        kind: adapter.kind,
        displayName: adapter.displayName,
        baseUrl: adapter.allowedHosts[0] ? `https://${adapter.allowedHosts[0]}/` : null,
        termsUrl: adapter.documentationUrl ?? null,
        permissionStatus: status.permission,
        enabled: status.enabled,
        config: {
          reviewStatus: status.status,
          note: status.note ?? null,
          allowedHosts: [...adapter.allowedHosts]
        }
      })
    }
  }
}
