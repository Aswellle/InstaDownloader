import type { HistoricalTarget } from '@shared/historical'
import type { HistoricalRepos } from '../../db/historical-repos'
import type { HistoricalSourceRegistry } from './source-registry'
import { mergeDiscoveryRecords } from './candidate-store'
import { isHistoricalSourceError } from './errors'

/**
 * 发现编排：按用户选择的来源顺序执行，单个来源失败不阻断其他来源。
 * 适配器只返回标准化记录；合并、证据与归属计算统一经过
 * mergeDiscoveryRecords。
 */

export interface OrchestratorFailure {
  id: string
  code: string
}

export interface OrchestratorResult {
  succeeded: string[]
  failed: OrchestratorFailure[]
  evidenceAdded: number
  evidenceLinked: number
}

export class DiscoveryOrchestrator {
  constructor(
    private readonly deps: {
      repos: HistoricalRepos
      registry: HistoricalSourceRegistry
    }
  ) {}

  async run(context: {
    runId: string
    target: HistoricalTarget
    sources: string[]
    directoryUrl?: string
    limit: number
    signal?: AbortSignal
  }): Promise<OrchestratorResult> {
    const succeeded: string[] = []
    const failed: OrchestratorFailure[] = []
    const seen = new Set<string>()
    let evidenceAdded = 0
    let evidenceLinked = 0

    for (const id of context.sources) {
      if (seen.has(id)) continue
      seen.add(id)
      if (context.signal?.aborted) break

      const adapter = this.deps.registry.getAdapter(id)
      if (!adapter) {
        failed.push({ id, code: 'HI_INVALID_INPUT' })
        continue
      }
      const status = adapter.getStatus()
      if (!status.enabled) {
        failed.push({ id, code: 'HI_SOURCE_DISABLED' })
        continue
      }
      if (!status.configured) {
        failed.push({ id, code: 'HI_SOURCE_NOT_CONFIGURED' })
        continue
      }

      try {
        const records = await adapter.discover({
          target: context.target,
          directoryUrl: context.directoryUrl,
          limit: context.limit,
          signal: context.signal
        })
        if (context.signal?.aborted) break
        const merge = mergeDiscoveryRecords(
          { repos: this.deps.repos, target: context.target, runId: context.runId },
          records
        )
        evidenceAdded += merge.evidenceAdded
        evidenceLinked += merge.evidenceLinked
        succeeded.push(id)
      } catch (e) {
        if (context.signal?.aborted) break
        failed.push({
          id,
          code: isHistoricalSourceError(e) ? e.code : 'HI_SOURCE_FAILED'
        })
      }
    }

    return { succeeded, failed, evidenceAdded, evidenceLinked }
  }
}
