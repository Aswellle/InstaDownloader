import { createHash, randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { basename, extname, isAbsolute } from 'node:path'
import type {
  HistoricalCandidateDetail,
  HistoricalCandidatePage,
  HistoricalCandidateQuery,
  HistoricalEnqueueResult,
  HistoricalExportResult,
  HistoricalIdentityStatus,
  HistoricalImportPreview,
  HistoricalImportResult,
  HistoricalRunView,
  HistoricalSourceView,
  HistoricalTarget,
  StartHistoricalDiscoveryInput
} from '@shared/historical'
import { HISTORICAL_LIMITS } from '@shared/historical'
import type { TaskEvent } from '@shared/types'
import type { AssetRow, CandidateRow, EvidenceRow, HistoricalRepos } from '../../db/historical-repos'
import type { TaskManager } from '../queue'
import { parseManualImport, type ParsedHistoricalImport } from './manual-import'
import { mergeDiscoveryRecords } from './candidate-store'
import { HistoricalSourceError } from './errors'
import {
  assetView,
  candidateSummary,
  candidateSummaryWithCounts,
  evidenceView,
  runView
} from './mappers'
import { DiscoveryOrchestrator } from './orchestrator'
import { planHistoricalPath } from './historical-paths'
import { ProvenanceService, sha256File } from './provenance-service'
import { enqueueBlockReason } from './rights-policy'
import type { MediaVerifier } from './media-verifier'
import type { HistoricalSourceRegistry } from './source-registry'
import {
  checkHostResolution,
  checkPublicUrl,
  defaultLookup,
  type LookupFn
} from './source-policy'
import {
  buildHistoricalTarget,
  mediaTypeFromUrl,
  normalizeUsername
} from './url-normalizer'
import { buildRunExport, toCsv } from './export-service'

/**
 * 历史发现子系统的主进程用例层（无 Electron 依赖，便于单元/集成测试）。
 *
 * 职责：运行编排、人工导入暂存与提交、候选查询/核验、入队桥接、
 * 任务完成后的证据回填、报告导出。IPC 层只做参数剥离与保存对话框。
 */

const PENDING_TTL_MS = 10 * 60 * 1000
const MAX_PENDING = 20
const INSPECT_LIMIT = 20
/** 核验结果只在一段时间内可信；过期后要求重新核验，避免用失效 CDN URL 入队。 */
const VERIFIED_URL_TTL_MS = 24 * 60 * 60 * 1000

const IDENTITY_STATUSES: readonly HistoricalIdentityStatus[] = [
  'verified_official_post',
  'probable_official_post',
  'fan_archive_reference',
  'unverified_candidate',
  'conflicted',
  'rejected_mismatch'
]

const IMPORT_EXTENSIONS: Record<string, 'csv' | 'json' | 'txt'> = {
  '.csv': 'csv',
  '.json': 'json',
  '.txt': 'txt'
}

interface PendingImport {
  token: string
  target: HistoricalTarget
  preview: HistoricalImportPreview
  records: ParsedHistoricalImport['records']
  createdAt: number
}

export interface HistoricalServiceDeps {
  repos: HistoricalRepos
  registry: HistoricalSourceRegistry
  mediaVerifier: MediaVerifier
  tasks: TaskManager
  getDownloadDir: () => string
  now?: () => number
  newId?: () => string
  lookup?: LookupFn
  provenance?: ProvenanceService
  readFile?: (path: string) => Promise<Buffer>
  statSize?: (path: string) => Promise<number>
  hashFile?: (path: string) => Promise<{ sha256: string; size: number }>
  writeFile?: (path: string, text: string) => Promise<void>
}

export class HistoricalDiscoveryService {
  private readonly now: () => number
  private readonly newId: () => string
  private readonly lookup: LookupFn
  private readonly orchestrator: DiscoveryOrchestrator
  private readonly provenance: ProvenanceService
  private readonly readFile: (path: string) => Promise<Buffer>
  private readonly statSize: (path: string) => Promise<number>
  private readonly hashFile: (path: string) => Promise<{ sha256: string; size: number }>
  private readonly writeFile: (path: string, text: string) => Promise<void>
  private readonly controllers = new Map<string, AbortController>()
  private readonly pending = new Map<string, PendingImport>()
  private readonly hashing = new Set<string>()

  constructor(private readonly deps: HistoricalServiceDeps) {
    this.now = deps.now ?? Date.now
    this.newId = deps.newId ?? randomUUID
    this.lookup = deps.lookup ?? defaultLookup
    this.orchestrator = new DiscoveryOrchestrator({
      repos: deps.repos,
      registry: deps.registry
    })
    this.provenance =
      deps.provenance ??
      new ProvenanceService({ getDownloadDir: deps.getDownloadDir, now: this.now })
    this.readFile = deps.readFile ?? ((p) => fsp.readFile(p))
    this.statSize = deps.statSize ?? (async (p) => (await fsp.stat(p)).size)
    this.hashFile = deps.hashFile ?? sha256File
    this.writeFile = deps.writeFile ?? ((p, t) => fsp.writeFile(p, t, 'utf8'))
  }

  /** 启动恢复：异常退出遗留的运行标记为 PARTIAL；来源行幂等写入 */
  init(): void {
    this.deps.repos.markStaleRuns('interrupted')
    this.deps.registry.seed(this.deps.repos)
  }

  listSources(): HistoricalSourceView[] {
    return this.deps.registry.list()
  }

  // ------------------------------------------------------------------ 运行
  startDiscovery(input: StartHistoricalDiscoveryInput): HistoricalRunView {
    const target = buildHistoricalTarget(input)
    if (!target) throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_username')

    const requested = Array.isArray(input.sources) ? input.sources : []
    const sources = [
      ...new Set(
        requested.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 64)
      )
    ].filter((id) => this.deps.registry.getAdapter(id) != null)
    if (sources.length === 0) {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'no_sources')
    }
    if (sources.includes('public-directory') && !input.directoryUrl) {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'directory_url_required')
    }
    if (input.directoryUrl != null) {
      if (
        typeof input.directoryUrl !== 'string' ||
        input.directoryUrl.length > HISTORICAL_LIMITS.maxUrlLength
      ) {
        throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_directory_url')
      }
      const checked = checkPublicUrl(input.directoryUrl, { allowAnyHost: true })
      if (!checked.ok) {
        throw new HistoricalSourceError('HI_INVALID_INPUT', `directory_url_${checked.reason}`)
      }
    }

    const limit = clampInt(input.limit ?? 100, 10, 200)
    const run = this.deps.repos.createRun({
      targetKey: target.targetKey,
      username: target.username,
      status: 'RUNNING',
      queryOptions: {
        kind: 'discovery',
        sources,
        directoryUrl: input.directoryUrl ?? null,
        limit,
        displayName: target.displayName,
        aliases: target.aliases,
        since: input.since ?? null,
        until: input.until ?? null
      }
    })
    const controller = new AbortController()
    this.controllers.set(run.id, controller)
    void this.executeRun(run.id, target, sources, input.directoryUrl, limit, controller)
    return runView(this.deps.repos.getRun(run.id)!)
  }

  cancelDiscovery(runId: string): void {
    const controller = this.controllers.get(runId)
    if (!controller) return
    controller.abort()
    this.deps.repos.updateRun(runId, { status: 'CANCELED', finished_at: this.now() })
  }

  getRun(runId: string): HistoricalRunView | null {
    const row = this.deps.repos.getRun(runId)
    return row ? runView(row) : null
  }

  private async executeRun(
    runId: string,
    target: HistoricalTarget,
    sources: string[],
    directoryUrl: string | undefined,
    limit: number,
    controller: AbortController
  ): Promise<void> {
    const repos = this.deps.repos
    try {
      const result = await this.orchestrator.run({
        runId,
        target,
        sources,
        directoryUrl,
        limit,
        signal: controller.signal
      })
      const canceled = controller.signal.aborted
      const status = canceled
        ? 'CANCELED'
        : result.succeeded.length === 0
          ? 'FAILED'
          : result.failed.length > 0
            ? 'PARTIAL'
            : 'COMPLETED'
      const summary =
        result.failed.map((f) => `${f.id}:${f.code}`).join(', ').slice(0, 500) || null
      repos.updateRun(runId, {
        status,
        finished_at: this.now(),
        source_count: result.succeeded.length + result.failed.length,
        new_evidence_count: result.evidenceAdded,
        linked_evidence_count: result.evidenceLinked,
        error_summary: summary
      })
      repos.updateRunCandidateCount(runId)
    } catch (e) {
      repos.updateRun(runId, {
        status: controller.signal.aborted ? 'CANCELED' : 'FAILED',
        finished_at: this.now(),
        error_summary: truncate((e as Error)?.message ?? 'discovery_failed', 500)
      })
    } finally {
      this.controllers.delete(runId)
    }
  }

  // ------------------------------------------------------------ 候选查询
  listCandidates(query: HistoricalCandidateQuery = {}): HistoricalCandidatePage {
    const identities = Array.isArray(query.identityStatus)
      ? query.identityStatus.filter((s): s is HistoricalIdentityStatus =>
          IDENTITY_STATUSES.includes(s)
        )
      : undefined
    const limit = clampInt(query.limit ?? 50, 1, 200)
    const offset = clampInt(query.offset ?? 0, 0, 100_000)
    const page = this.deps.repos.listCandidates({
      targetKey: typeof query.targetKey === 'string' ? query.targetKey.slice(0, 64) : undefined,
      runId: typeof query.runId === 'string' ? query.runId.slice(0, 64) : undefined,
      identityStatus: identities && identities.length > 0 ? identities : undefined,
      offset,
      limit
    })
    return {
      items: page.rows.map(candidateSummaryWithCounts),
      total: page.total,
      offset,
      limit
    }
  }

  getCandidateDetail(candidateId: string): HistoricalCandidateDetail | null {
    const row = this.deps.repos.getCandidate(candidateId)
    if (!row) return null
    return this.detailOf(row)
  }

  /**
   * 媒体核验：仅对已有公开资产引用、且未入队/未完成的资产做低频检查。
   * 不修改权利状态；校验结果只影响 assetStatus。
   */
  async inspectCandidate(candidateId: string): Promise<HistoricalCandidateDetail | null> {
    const candidate = this.deps.repos.getCandidate(candidateId)
    if (!candidate) return null
    const repos = this.deps.repos

    for (const asset of repos.listAssets(candidateId).slice(0, INSPECT_LIMIT)) {
      if (!asset.public_asset_url) continue
      if (asset.asset_status === 'queued' || asset.asset_status === 'downloaded_verified') continue
      const evidence = repos.getEvidence(asset.evidence_id)
      const sourceId = evidence?.source_id ?? ''
      const adapter = this.deps.registry.getAdapter(sourceId)
      const allowAnyHost = sourceId === 'manual-import'
      const allowedHosts = adapter ? [...adapter.allowedHosts] : []
      try {
        const outcome = await this.deps.mediaVerifier.verify({
          url: asset.public_asset_url,
          allowedHosts,
          allowAnyHost
        })
        if (outcome.ok) {
          repos.updateAsset(asset.id, {
            asset_status: 'public_copy_available',
            mime_type: outcome.mimeType ?? asset.mime_type,
            byte_size: outcome.byteSize ?? asset.byte_size,
            // 保留核验后的最终 URL 与逐跳链路；enqueue 使用它而不是原始 URL。
            verified_url: outcome.finalUrl,
            redirect_chain_json: JSON.stringify(outcome.redirectChain),
            verified_at: this.now()
          })
        } else {
          repos.updateAsset(asset.id, {
            asset_status: outcome.status,
            verified_url: null,
            redirect_chain_json: null,
            verified_at: null
          })
        }
      } catch {
        repos.updateAsset(asset.id, { asset_status: 'unavailable' })
      }
    }

    return this.detailOf(this.deps.repos.getCandidate(candidateId)!)
  }

  private detailOf(row: CandidateRow): HistoricalCandidateDetail {
    const repos = this.deps.repos
    const sourceNames = new Map(repos.listSources().map((s) => [s.source_key, s.display_name]))
    const evidence = repos.listEvidence(row.id)
    const assets = repos.listAssets(row.id)
    const downloadable = assets.filter((a) => enqueueBlockReason(a) === null).length
    return {
      ...candidateSummary(row, {
        evidenceCount: evidence.length,
        assetCount: assets.length,
        downloadableAssetCount: downloadable
      }),
      evidence: evidence.map((e) =>
        evidenceView(e, sourceNames.get(e.source_id) ?? e.source_id)
      ),
      assets: assets.map(assetView)
    }
  }

  // ---------------------------------------------------------------- 导入
  async prepareFileImport(input: {
    filePath: string
    username: string
    displayName?: string
    aliases?: string[]
  }): Promise<HistoricalImportPreview> {
    const target = buildHistoricalTarget(input)
    if (!target) throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_username')
    if (
      typeof input.filePath !== 'string' ||
      !input.filePath ||
      input.filePath.length > 4096
    ) {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_file_path')
    }
    const format = IMPORT_EXTENSIONS[extname(input.filePath).toLowerCase()]
    if (!format) throw new HistoricalSourceError('HI_INVALID_INPUT', 'unsupported_file_type')

    let size: number
    try {
      size = await this.statSize(input.filePath)
    } catch {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'file_unreadable')
    }
    if (size > HISTORICAL_LIMITS.maxImportBytes) {
      throw new HistoricalSourceError('HI_IMPORT_TOO_LARGE', 'file_too_large')
    }
    let buffer: Buffer
    try {
      buffer = await this.readFile(input.filePath)
    } catch {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'file_unreadable')
    }
    if (buffer.length > HISTORICAL_LIMITS.maxImportBytes) {
      throw new HistoricalSourceError('HI_IMPORT_TOO_LARGE', 'file_too_large')
    }

    const sha256 = createHash('sha256').update(buffer).digest('hex')
    const fileName = basename(input.filePath)
    const parsed = parseManualImport({
      text: buffer.toString('utf8'),
      fileName,
      sha256,
      format,
      observedAt: this.now()
    })
    return this.stageImport(target, parsed, fileName, buffer.length, sha256)
  }

  prepareTextImport(input: {
    text: string
    username: string
    displayName?: string
    aliases?: string[]
    fileName?: string
  }): HistoricalImportPreview {
    const target = buildHistoricalTarget(input)
    if (!target) throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_username')
    if (typeof input.text !== 'string' || input.text.trim() === '') {
      throw new HistoricalSourceError('HI_IMPORT_EMPTY', 'empty_text')
    }
    const buffer = Buffer.from(input.text, 'utf8')
    if (buffer.length > HISTORICAL_LIMITS.maxPasteBytes) {
      throw new HistoricalSourceError('HI_IMPORT_TOO_LARGE', 'text_too_large')
    }
    const sha256 = createHash('sha256').update(buffer).digest('hex')
    const fileName = (input.fileName ?? 'pasted-text').slice(0, 200)
    const parsed = parseManualImport({
      text: input.text,
      fileName,
      sha256,
      observedAt: this.now()
    })
    return this.stageImport(target, parsed, fileName, buffer.length, sha256)
  }

  private stageImport(
    target: HistoricalTarget,
    parsed: ParsedHistoricalImport,
    fileName: string,
    byteSize: number,
    sha256: string
  ): HistoricalImportPreview {
    this.prunePending()
    const token = this.newId()
    const preview: HistoricalImportPreview = {
      token,
      fileName,
      byteSize,
      sha256,
      format: parsed.format,
      total: parsed.total,
      valid: parsed.records.length,
      invalid: parsed.invalid,
      duplicates: parsed.duplicates,
      sample: parsed.records.slice(0, 10).map((r) => ({
        shortcode: r.shortcode ?? null,
        canonicalPostUrl: r.canonicalPostUrl ?? null,
        claimedAuthor: r.claimedAuthor ?? null,
        evidenceType: r.evidenceType
      })),
      errors: parsed.errors
    }
    this.pending.set(token, {
      token,
      target,
      preview,
      records: parsed.records,
      createdAt: this.now()
    })
    return preview
  }

  private prunePending(): void {
    const cutoff = this.now() - PENDING_TTL_MS
    for (const [token, p] of this.pending) {
      if (p.createdAt < cutoff) this.pending.delete(token)
    }
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value
      if (oldest == null) break
      this.pending.delete(oldest)
    }
  }

  commitImport(token: string): HistoricalImportResult {
    const pending = this.pending.get(token)
    if (!pending || this.now() - pending.createdAt > PENDING_TTL_MS) {
      if (pending) this.pending.delete(token)
      throw new HistoricalSourceError('HI_IMPORT_TOKEN_INVALID', 'invalid_token')
    }
    if (pending.records.length === 0) {
      throw new HistoricalSourceError('HI_IMPORT_EMPTY', 'no_valid_records')
    }

    const repos = this.deps.repos
    const run = repos.createRun({
      targetKey: pending.target.targetKey,
      username: pending.target.username,
      status: 'RUNNING',
      queryOptions: {
        kind: 'manual_import',
        fileName: pending.preview.fileName,
        sha256: pending.preview.sha256,
        displayName: pending.target.displayName,
        aliases: pending.target.aliases
      }
    })
    try {
      // 外层事务包住 merge、候选计数与 Run 终态：任一步失败都整体回滚，
      // 不会出现 Run 标记失败但候选/证据已经写进去的半套结果。
      repos.transaction(() => {
        const merge = mergeDiscoveryRecords(
          { repos, target: pending.target, runId: run.id },
          pending.records
        )
        repos.updateRunCandidateCount(run.id)
        repos.updateRun(run.id, {
          status: 'COMPLETED',
          finished_at: this.now(),
          source_count: 1,
          new_evidence_count: merge.evidenceAdded,
          linked_evidence_count: merge.evidenceLinked,
          error_summary: null
        })
      })
    } catch {
      repos.updateRun(run.id, {
        status: 'FAILED',
        finished_at: this.now(),
        error_summary: 'import_failed'
      })
      throw new HistoricalSourceError('HI_SOURCE_FAILED', 'import_failed')
    }

    this.pending.delete(token)
    return {
      run: runView(repos.getRun(run.id)!),
      imported: pending.records.length,
      skipped: pending.preview.invalid
    }
  }

  // ------------------------------------------------------------ 下载桥接
  async enqueueAssets(assetIds: string[]): Promise<HistoricalEnqueueResult> {
    const ids = Array.isArray(assetIds)
      ? [
          ...new Set(
            assetIds.filter(
              (v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64
            )
          )
        ].slice(0, HISTORICAL_LIMITS.maxEnqueueAssets)
      : []
    const result: HistoricalEnqueueResult = { taskIds: [], assetIds: [], rejected: [] }
    const root = this.deps.getDownloadDir()
    if (!root) {
      for (const id of ids) result.rejected.push({ assetId: id, reason: 'no_download_dir' })
      return result
    }

    const repos = this.deps.repos
    for (const id of ids) {
      const asset = repos.getAsset(id)
      if (!asset) {
        result.rejected.push({ assetId: id, reason: 'HI_ASSET_NOT_FOUND' })
        continue
      }
      const block = enqueueBlockReason(asset)
      if (block) {
        result.rejected.push({
          assetId: id,
          reason: block === 'rights' ? 'HI_RIGHTS_NOT_CLEARED' : 'HI_ASSET_NOT_DOWNLOADABLE'
        })
        continue
      }
      if (!asset.public_asset_url) {
        result.rejected.push({ assetId: id, reason: 'HI_ASSET_NOT_DOWNLOADABLE' })
        continue
      }
      const now = this.now()
      if (
        asset.verified_url &&
        (asset.verified_at == null || now - asset.verified_at > VERIFIED_URL_TTL_MS)
      ) {
        result.rejected.push({ assetId: id, reason: 'verification_stale' })
        continue
      }
      const downloadUrl = asset.verified_url ?? asset.public_asset_url
      const candidate = repos.getCandidate(asset.candidate_id)
      if (!candidate) {
        result.rejected.push({ assetId: id, reason: 'HI_ASSET_NOT_DOWNLOADABLE' })
        continue
      }
      const type = resolveMediaType(asset)
      if (!type) {
        result.rejected.push({ assetId: id, reason: 'unknown_media_type' })
        continue
      }

      const evidence = repos.getEvidence(asset.evidence_id)
      const sourceId = evidence?.source_id ?? ''
      const adapter = this.deps.registry.getAdapter(sourceId)
      const allowAnyHost = sourceId === 'manual-import'
      const checked = checkPublicUrl(downloadUrl, {
        allowedHosts: adapter ? [...adapter.allowedHosts] : [],
        allowAnyHost
      })
      if (!checked.ok) {
        result.rejected.push({ assetId: id, reason: `unsafe_url_${checked.reason}` })
        continue
      }
      // 手动导入允许任意公开媒体主机；代理 fake-IP 仍代表公网目标，
      // 与来源页面/媒体核验使用同一放行规则。
      const host = await checkHostResolution(checked.hostname, this.lookup, {
        allowBenchmark: true
      })
      if (!host.ok) {
        result.rejected.push({ assetId: id, reason: host.reason })
        continue
      }

      const username = usernameFromTargetKey(candidate.target_key)
      let destPath: string
      try {
        destPath = planHistoricalPath({
          root,
          username,
          shortcode: candidate.shortcode,
          publishedAt: candidate.published_at,
          mediaIndex: asset.media_index,
          type,
          url: downloadUrl,
          mimeType: asset.mime_type
        })
      } catch {
        result.rejected.push({ assetId: id, reason: 'disk_error' })
        continue
      }

      try {
        const [task] = this.deps.tasks.enqueue([
          {
            mediaId: asset.id,
            url: downloadUrl,
            author: username,
            type,
            shortcode: candidate.shortcode ?? 'historical',
            indexNo: asset.media_index + 1,
            takenAt: candidate.published_at,
            destPath,
            // 历史来源不伪造 Instagram Referer；只允许核验链上出现过的 host。
            headers: {},
            redirectAllowlist: redirectHostsForAsset(
              asset,
              checked.hostname,
              adapter ? [...adapter.allowedHosts] : [],
              allowAnyHost
            )
          }
        ])
        if (!task) {
          result.rejected.push({ assetId: id, reason: 'enqueue_failed' })
          continue
        }
        repos.linkDownload(asset.id, task.id)
        result.taskIds.push(task.id)
        result.assetIds.push(asset.id)
      } catch {
        result.rejected.push({ assetId: id, reason: 'enqueue_failed' })
      }
    }

    return result
  }

  /**
   * 任务状态回填：SUCCESS 时校验 SHA-256 并写 manifest；
   * FAILED/CANCELED 保留来源与错误信息，不伪报为已保存。
   */
  async handleTaskEvent(ev: TaskEvent): Promise<void> {
    if (ev.kind !== 'status') return
    const repos = this.deps.repos
    const asset = repos.getAssetByTaskId(ev.id)
    if (!asset) return

    if (ev.status === 'SUCCESS') {
      await this.finalizeDownload(asset, ev.id, ev.destPath)
      return
    }
    if (ev.status === 'FAILED') {
      repos.updateAsset(asset.id, { asset_status: 'download_failed' })
      return
    }
    if (ev.status === 'CANCELED') {
      // 保留 task_id：用户可能在同一任务上 retry，SUCCESS 时仍需通过
      // getAssetByTaskId 找到资产并回填 SHA-256/manifest。
      repos.updateAsset(asset.id, { asset_status: 'public_copy_available' })
      return
    }
    if (ev.status === 'WAITING' || ev.status === 'DOWNLOADING' || ev.status === 'PAUSED') {
      if (asset.asset_status !== 'downloaded_verified') {
        repos.updateAsset(asset.id, { asset_status: 'queued' })
      }
    }
  }

  private async finalizeDownload(
    asset: AssetRow,
    taskId: string,
    eventDestPath?: string
  ): Promise<void> {
    if (this.hashing.has(taskId)) return
    const repos = this.deps.repos
    const task = this.deps.tasks.get(taskId)
    const path = eventDestPath ?? task?.dest_path ?? asset.local_path
    if (!path) {
      repos.updateAsset(asset.id, { asset_status: 'download_failed' })
      return
    }

    this.hashing.add(taskId)
    let hashed: { sha256: string; size: number }
    try {
      hashed = await this.hashFile(path)
    } catch {
      repos.updateAsset(asset.id, { asset_status: 'download_failed' })
      return
    } finally {
      this.hashing.delete(taskId)
    }

    repos.updateAsset(asset.id, {
      asset_status: 'downloaded_verified',
      local_path: path,
      byte_size: hashed.size,
      sha256: hashed.sha256
    })

    const candidate = repos.getCandidate(asset.candidate_id)
    if (!candidate) return
    const evidence = repos.listEvidence(asset.candidate_id)
    try {
      await this.provenance.record(usernameFromTargetKey(candidate.target_key), {
        assetId: asset.id,
        candidateId: asset.candidate_id,
        shortcode: candidate.shortcode,
        taskId,
        filePath: path,
        fileSize: hashed.size,
        sha256: hashed.sha256,
        mimeType: asset.mime_type,
        rightsStatus: asset.rights_status,
        rightsBasisUrl: asset.rights_basis_url,
        sourceIds: [...new Set(evidence.map((e) => e.source_id))],
        evidenceIds: evidence.map((e) => e.id)
      })
    } catch {
      // manifest 写入失败不回滚已校验的下载文件
    }
  }

  // ---------------------------------------------------------------- 导出
  async exportRun(
    runId: string,
    format: 'json' | 'csv',
    savePath: string
  ): Promise<HistoricalExportResult> {
    if (format !== 'json' && format !== 'csv') {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_format')
    }
    if (typeof savePath !== 'string' || !savePath || !isAbsolute(savePath)) {
      throw new HistoricalSourceError('HI_INVALID_INPUT', 'invalid_save_path')
    }
    const payload = buildRunExport(this.deps.repos, runId, this.now())
    if (!payload) throw new HistoricalSourceError('HI_RUN_NOT_FOUND', 'run_not_found')
    const text = format === 'json' ? JSON.stringify(payload, null, 2) : toCsv(payload)
    try {
      await this.writeFile(savePath, text)
    } catch {
      throw new HistoricalSourceError('HI_EXPORT_FAILED', 'write_failed')
    }
    return { path: savePath, bytes: Buffer.byteLength(text, 'utf8'), format }
  }

  /** 退出前：中止进行中的运行，并把未完成状态持久化为 PARTIAL */
  shutdown(): void {
    for (const controller of this.controllers.values()) controller.abort()
    this.controllers.clear()
    this.deps.repos.markStaleRuns('interrupted')
  }
}

function usernameFromTargetKey(targetKey: string): string {
  const raw = targetKey.startsWith('ig:') ? targetKey.slice(3) : targetKey
  return normalizeUsername(raw) ?? 'unknown'
}

/**
 * 下载重定向白名单：最终核验 host + 核验时实际经过的 host。
 * 链上每个 URL 都重新做协议/host/端口/字面量校验，避免数据库被篡改后
 * 把任意域带进下载白名单。
 */
function redirectHostsForAsset(
  asset: AssetRow,
  finalHost: string,
  allowedHosts: readonly string[],
  allowAnyHost: boolean
): string[] {
  const hosts = new Set<string>([finalHost])
  if (!asset.redirect_chain_json) return [...hosts]
  try {
    const chain: unknown = JSON.parse(asset.redirect_chain_json)
    if (!Array.isArray(chain)) return [...hosts]
    for (const raw of chain) {
      if (typeof raw !== 'string') continue
      const checked = checkPublicUrl(raw, { allowedHosts, allowAnyHost })
      if (checked.ok) hosts.add(checked.hostname)
    }
  } catch {
    /* 损坏的链只保留最终 host */
  }
  return [...hosts]
}

function resolveMediaType(asset: AssetRow): 'image' | 'video' | null {
  if (asset.media_type === 'image' || asset.media_type === 'video') return asset.media_type
  const mime = (asset.mime_type ?? '').toLowerCase()
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'image'
  if (!asset.public_asset_url) return null
  const inferred = mediaTypeFromUrl(asset.public_asset_url)
  return inferred === 'unknown' ? null : inferred
}

function clampInt(value: number, min: number, max: number): number {
  const n = Number.isFinite(value) ? Math.trunc(value) : min
  return Math.min(max, Math.max(min, n))
}

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text
}
