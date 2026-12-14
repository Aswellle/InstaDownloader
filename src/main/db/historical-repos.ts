import { randomUUID } from 'node:crypto'
import type { DB } from './database'
import type {
  HistoricalAssetStatus,
  HistoricalEvidenceType,
  HistoricalIdentityStatus,
  HistoricalPostType,
  HistoricalRightsStatus,
  HistoricalRunStatus,
  HistoricalSourceKind,
  PublishedAtConfidence,
  SourcePermission
} from '@shared/historical'

/**
 * 历史发现子系统 Repository。
 *
 * 与 `repos.ts` 分开：历史发现的表与查询不进入现有媒体/任务语义，
 * 避免把大量新 SQL 塞进主 Repos。所有 SQL 参数化；证据行只增不改，
 * 候选合并不会丢弃来源证据。
 */

export interface RunRow {
  id: string
  target_key: string
  username: string
  status: HistoricalRunStatus
  started_at: number | null
  finished_at: number | null
  query_options_json: string
  source_count: number
  candidate_count: number
  new_evidence_count: number
  linked_evidence_count: number
  error_summary: string | null
  created_at: number
}

export interface SourceRow {
  id: string
  source_key: string
  kind: HistoricalSourceKind
  display_name: string
  base_url: string | null
  terms_url: string | null
  robots_url: string | null
  permission_status: SourcePermission
  permission_checked_at: number | null
  config_json: string
  enabled: number
}

export interface CandidateRow {
  id: string
  target_key: string
  platform: string
  shortcode: string | null
  canonical_post_url: string | null
  post_type: HistoricalPostType
  claimed_author: string | null
  caption: string | null
  published_at: number | null
  published_at_confidence: PublishedAtConfidence
  identity_status: HistoricalIdentityStatus
  first_seen_at: number
  last_seen_at: number
  created_at: number
  updated_at: number
}

export interface CandidateWithCounts extends CandidateRow {
  evidence_count: number
  asset_count: number
  downloadable_asset_count: number
}

export interface EvidenceRow {
  id: string
  candidate_id: string
  run_id: string | null
  source_id: string
  source_record_key: string | null
  evidence_type: HistoricalEvidenceType
  claimed_author: string | null
  source_page_url: string
  canonical_url: string | null
  observed_at: number
  published_at_claim: number | null
  published_at_confidence: PublishedAtConfidence
  raw_evidence_json: string
  content_hash: string | null
  created_at: number
}

export interface AssetRow {
  id: string
  candidate_id: string
  evidence_id: string
  media_index: number
  media_type: 'image' | 'video' | 'unknown'
  preview_url: string | null
  public_asset_url: string | null
  source_host: string | null
  mime_type: string | null
  byte_size: number | null
  asset_status: HistoricalAssetStatus
  rights_status: HistoricalRightsStatus
  rights_basis_url: string | null
  rights_checked_at: number | null
  local_path: string | null
  sha256: string | null
  task_id: string | null
  /** 媒体核验后的最终 URL（可能经过重定向）；下载优先使用它 */
  verified_url: string | null
  /** 核验时逐跳校验过的 URL 列表（JSON 数组） */
  redirect_chain_json: string | null
  verified_at: number | null
  created_at: number
  updated_at: number
}

export interface DownloadLinkRow {
  id: string
  asset_id: string
  task_id: string
  linked_at: number
}

export interface InsertCandidateInput {
  targetKey: string
  platform?: string
  shortcode?: string | null
  canonicalPostUrl?: string | null
  postType?: HistoricalPostType
  claimedAuthor?: string | null
  caption?: string | null
  publishedAt?: number | null
  publishedAtConfidence?: PublishedAtConfidence
}

export interface InsertEvidenceInput {
  candidateId: string
  runId?: string | null
  sourceId: string
  sourceRecordKey: string
  evidenceType: HistoricalEvidenceType
  claimedAuthor?: string | null
  sourcePageUrl: string
  canonicalUrl?: string | null
  observedAt: number
  publishedAtClaim?: number | null
  publishedAtConfidence?: PublishedAtConfidence
  rawEvidenceJson?: string
  contentHash?: string | null
}

export interface AddEvidenceResult {
  evidence: EvidenceRow
  /** true = 本次真正插入了新证据；false = 命中跨 Run 的既有证据 */
  inserted: boolean
  /** true = 本次新建了 Run-evidence 关联（而非该 Run 已关联过） */
  linked: boolean
}

const DOWNLOADABLE_SQL = `('owner_authorized','explicit_license','source_terms_allow_personal_download')`

export class HistoricalRepos {
  private readonly now: () => number
  private readonly newId: () => string

  constructor(
    private db: DB,
    opts: { now?: () => number; newId?: () => string } = {}
  ) {
    this.now = opts.now ?? (() => Date.now())
    this.newId = opts.newId ?? (() => randomUUID())
  }

  private transactionDepth = 0

  /**
   * 显式事务边界：一个来源批次 merge / 一次人工导入整体提交或整体回滚。
   * 嵌套调用复用最外层事务（不再单独 COMMIT），由最外层统一决定。
   */
  transaction<T>(fn: () => T): T {
    if (this.transactionDepth > 0) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    this.transactionDepth += 1
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        /* 回滚失败保留原始异常 */
      }
      throw e
    } finally {
      this.transactionDepth -= 1
    }
  }

  // ---------------------------------------------------------------- sources
  ensureSource(input: {
    sourceKey: string
    kind: HistoricalSourceKind
    displayName: string
    baseUrl?: string | null
    termsUrl?: string | null
    robotsUrl?: string | null
    permissionStatus: SourcePermission
    enabled?: boolean
    config?: Record<string, unknown>
  }): void {
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO historical_sources
           (id, source_key, kind, display_name, base_url, terms_url, robots_url,
            permission_status, permission_checked_at, config_json, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_key) DO NOTHING`
      )
      .run(
        this.newId(),
        input.sourceKey,
        input.kind,
        input.displayName,
        input.baseUrl ?? null,
        input.termsUrl ?? null,
        input.robotsUrl ?? null,
        input.permissionStatus,
        now,
        JSON.stringify(input.config ?? {}),
        input.enabled ? 1 : 0
      )
  }

  listSources(): SourceRow[] {
    return this.db
      .prepare('SELECT * FROM historical_sources ORDER BY kind ASC, source_key ASC')
      .all() as unknown as SourceRow[]
  }

  getSourceByKey(sourceKey: string): SourceRow | null {
    const row = this.db
      .prepare('SELECT * FROM historical_sources WHERE source_key = ?')
      .get(sourceKey)
    return (row as SourceRow | undefined) ?? null
  }

  setSourcePermission(sourceKey: string, permission: SourcePermission, checkedAt = this.now()): void {
    this.db
      .prepare(
        'UPDATE historical_sources SET permission_status = ?, permission_checked_at = ? WHERE source_key = ?'
      )
      .run(permission, checkedAt, sourceKey)
  }

  // ------------------------------------------------------------------- runs
  createRun(input: {
    targetKey: string
    username: string
    queryOptions?: Record<string, unknown>
    status?: HistoricalRunStatus
    startedAt?: number | null
  }): RunRow {
    const now = this.now()
    const id = this.newId()
    this.db
      .prepare(
        `INSERT INTO historical_discovery_runs
           (id, target_key, username, status, started_at, finished_at,
            query_options_json, source_count, candidate_count, error_summary, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 0, NULL, ?)`
      )
      .run(
        id,
        input.targetKey,
        input.username,
        input.status ?? 'PENDING',
        input.startedAt === undefined ? now : input.startedAt,
        JSON.stringify(input.queryOptions ?? {}),
        now
      )
    return this.getRun(id)!
  }

  updateRun(id: string, patch: Partial<RunRow>): void {
    const cols: string[] = []
    const vals: Array<string | number | null> = []
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'id') continue
      cols.push(`${k} = ?`)
      vals.push(v ?? null)
    }
    if (cols.length === 0) return
    vals.push(id)
    this.db.prepare(`UPDATE historical_discovery_runs SET ${cols.join(', ')} WHERE id = ?`).run(...vals)
  }

  getRun(id: string): RunRow | null {
    const row = this.db.prepare('SELECT * FROM historical_discovery_runs WHERE id = ?').get(id)
    return (row as RunRow | undefined) ?? null
  }

  listRuns(limit = 20): RunRow[] {
    return this.db
      .prepare('SELECT * FROM historical_discovery_runs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as unknown as RunRow[]
  }

  /** 启动时把上次异常退出遗留的 RUNNING/PENDING 标记为 PARTIAL，绝不伪装完成 */
  markStaleRuns(errorSummary: string): number {
    const res = this.db
      .prepare(
        `UPDATE historical_discovery_runs
            SET status = 'PARTIAL', finished_at = ?, error_summary = ?
          WHERE status IN ('PENDING','RUNNING')`
      )
      .run(this.now(), errorSummary)
    return Number(res.changes ?? 0)
  }

  updateRunCandidateCount(runId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT e.candidate_id) AS n
           FROM historical_run_evidence re
           JOIN historical_evidence e ON e.id = re.evidence_id
          WHERE re.run_id = ?`
      )
      .get(runId) as { n?: number } | undefined
    const n = Number(row?.n ?? 0)
    this.db
      .prepare('UPDATE historical_discovery_runs SET candidate_count = ? WHERE id = ?')
      .run(n, runId)
    return n
  }

  // -------------------------------------------------------------- candidates
  findCandidate(
    targetKey: string,
    shortcode: string | null | undefined,
    canonicalPostUrl: string | null | undefined
  ): CandidateRow | null {
    if (shortcode) {
      const row = this.db
        .prepare(
          `SELECT * FROM historical_candidates
            WHERE target_key = ? AND platform = 'instagram' AND shortcode = ?`
        )
        .get(targetKey, shortcode)
      return (row as CandidateRow | undefined) ?? null
    }
    if (canonicalPostUrl) {
      const row = this.db
        .prepare(
          `SELECT * FROM historical_candidates
            WHERE target_key = ? AND platform = 'instagram'
              AND shortcode IS NULL AND canonical_post_url = ?`
        )
        .get(targetKey, canonicalPostUrl)
      return (row as CandidateRow | undefined) ?? null
    }
    return null
  }

  getCandidate(id: string): CandidateRow | null {
    const row = this.db.prepare('SELECT * FROM historical_candidates WHERE id = ?').get(id)
    return (row as CandidateRow | undefined) ?? null
  }

  insertCandidate(input: InsertCandidateInput): CandidateRow {
    const now = this.now()
    const id = this.newId()
    this.db
      .prepare(
        `INSERT INTO historical_candidates
           (id, target_key, platform, shortcode, canonical_post_url, post_type,
            claimed_author, caption, published_at, published_at_confidence,
            identity_status, first_seen_at, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified_candidate', ?, ?, ?, ?)`
      )
      .run(
        id,
        input.targetKey,
        input.platform ?? 'instagram',
        input.shortcode ?? null,
        input.canonicalPostUrl ?? null,
        input.postType ?? 'unknown',
        input.claimedAuthor ?? null,
        input.caption ?? null,
        input.publishedAt ?? null,
        input.publishedAtConfidence ?? 'unknown',
        now,
        now,
        now,
        now
      )
    return this.getCandidate(id)!
  }

  /** 合并时保留更完整/更早的字段，不静默覆盖已有可信值 */
  mergeCandidateFields(
    id: string,
    input: {
      canonicalPostUrl?: string | null
      postType?: HistoricalPostType
      claimedAuthor?: string | null
      caption?: string | null
      publishedAt?: number | null
      publishedAtConfidence?: PublishedAtConfidence
    }
  ): void {
    const cur = this.getCandidate(id)
    if (!cur) return
    const now = this.now()
    const postType =
      cur.post_type === 'unknown' && input.postType && input.postType !== 'unknown'
        ? input.postType
        : cur.post_type
    const claimed = cur.claimed_author ?? input.claimedAuthor ?? null
    const caption = cur.caption ?? input.caption ?? null
    const canonical = cur.canonical_post_url ?? input.canonicalPostUrl ?? null
    const publishedAt =
      cur.published_at ?? input.publishedAt ?? null
    const confidence =
      cur.published_at === null && input.publishedAt != null
        ? input.publishedAtConfidence ?? cur.published_at_confidence
        : cur.published_at_confidence
    this.db
      .prepare(
        `UPDATE historical_candidates
            SET canonical_post_url = ?, post_type = ?, claimed_author = ?, caption = ?,
                published_at = ?, published_at_confidence = ?, last_seen_at = ?, updated_at = ?
          WHERE id = ?`
      )
      .run(canonical, postType, claimed, caption, publishedAt, confidence, now, now, id)
  }

  touchCandidate(id: string): void {
    const now = this.now()
    this.db
      .prepare('UPDATE historical_candidates SET last_seen_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
  }

  setIdentityStatus(id: string, status: HistoricalIdentityStatus): void {
    this.db
      .prepare('UPDATE historical_candidates SET identity_status = ?, updated_at = ? WHERE id = ?')
      .run(status, this.now(), id)
  }

  listCandidates(query: {
    targetKey?: string
    runId?: string
    identityStatus?: HistoricalIdentityStatus[]
    offset?: number
    limit?: number
  }): { rows: CandidateWithCounts[]; total: number } {
    const where: string[] = []
    const params: Array<string | number> = []
    if (query.targetKey) {
      where.push('c.target_key = ?')
      params.push(query.targetKey)
    }
    if (query.runId) {
      where.push(
        `c.id IN (
           SELECT e.candidate_id
             FROM historical_run_evidence re
             JOIN historical_evidence e ON e.id = re.evidence_id
            WHERE re.run_id = ?
         )`
      )
      params.push(query.runId)
    }
    if (query.identityStatus && query.identityStatus.length > 0) {
      where.push(
        `c.identity_status IN (${query.identityStatus.map(() => '?').join(',')})`
      )
      params.push(...query.identityStatus)
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS n FROM historical_candidates c ${whereSql}`)
      .get(...params) as { n?: number } | undefined
    const limit = Math.max(1, Math.min(500, Math.trunc(query.limit ?? 50)))
    const offset = Math.max(0, Math.trunc(query.offset ?? 0))
    const rows = this.db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM historical_evidence e WHERE e.candidate_id = c.id) AS evidence_count,
                (SELECT COUNT(*) FROM historical_assets a WHERE a.candidate_id = c.id) AS asset_count,
                (SELECT COUNT(*) FROM historical_assets a
                  WHERE a.candidate_id = c.id
                    AND a.asset_status IN ('public_copy_available','download_failed')
                    AND a.rights_status IN ${DOWNLOADABLE_SQL}) AS downloadable_asset_count
           FROM historical_candidates c
           ${whereSql}
          ORDER BY c.last_seen_at DESC, c.id ASC
          LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as CandidateWithCounts[]
    return { rows, total: Number(totalRow?.n ?? 0) }
  }

  // ---------------------------------------------------------------- evidence
  /**
   * 写入证据并把证据链接到当前 Run。
   * 返回 inserted 明确区分“新证据”和“跨 Run 命中的既有证据”，
   * 调用方不再用 listEvidence 前后的长度差推断。
   */
  addEvidenceWithStatus(input: InsertEvidenceInput): AddEvidenceResult {
    const existing = this.db
      .prepare(
        `SELECT * FROM historical_evidence
          WHERE candidate_id = ? AND source_id = ? AND source_record_key = ?`
      )
      .get(input.candidateId, input.sourceId, input.sourceRecordKey) as unknown as EvidenceRow | undefined
    if (existing) {
      const linked = input.runId ? this.linkRunEvidence(input.runId, existing.id) : false
      return { evidence: existing, inserted: false, linked }
    }

    const id = this.newId()
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO historical_evidence
           (id, candidate_id, run_id, source_id, source_record_key, evidence_type,
            claimed_author, source_page_url, canonical_url, observed_at, published_at_claim,
            published_at_confidence, raw_evidence_json, content_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.candidateId,
        input.runId ?? null,
        input.sourceId,
        input.sourceRecordKey,
        input.evidenceType,
        input.claimedAuthor ?? null,
        input.sourcePageUrl,
        input.canonicalUrl ?? null,
        input.observedAt,
        input.publishedAtClaim ?? null,
        input.publishedAtConfidence ?? 'unknown',
        input.rawEvidenceJson ?? '{}',
        input.contentHash ?? null,
        now
      )
    const linked = input.runId ? this.linkRunEvidence(input.runId, id, now) : false
    const evidence = this.db
      .prepare('SELECT * FROM historical_evidence WHERE id = ?')
      .get(id) as unknown as EvidenceRow
    return { evidence, inserted: true, linked }
  }

  /** 兼容旧调用：只取证据行；Run 关联仍由 addEvidenceWithStatus 完成。 */
  addEvidence(input: InsertEvidenceInput): EvidenceRow {
    return this.addEvidenceWithStatus(input).evidence
  }

  linkRunEvidence(runId: string, evidenceId: string, linkedAt = this.now()): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO historical_run_evidence (run_id, evidence_id, linked_at)
         VALUES (?, ?, ?)
         ON CONFLICT(run_id, evidence_id) DO NOTHING`
      )
      .run(runId, evidenceId, linkedAt)
    return Number(result.changes ?? 0) > 0
  }

  listEvidence(candidateId: string): EvidenceRow[] {
    return this.db
      .prepare('SELECT * FROM historical_evidence WHERE candidate_id = ? ORDER BY observed_at ASC, id ASC')
      .all(candidateId) as unknown as EvidenceRow[]
  }

  getEvidence(id: string): EvidenceRow | null {
    const row = this.db.prepare('SELECT * FROM historical_evidence WHERE id = ?').get(id)
    return (row as EvidenceRow | undefined) ?? null
  }

  // ------------------------------------------------------------------ assets
  upsertAsset(input: {
    candidateId: string
    evidenceId: string
    mediaIndex?: number
    mediaType: 'image' | 'video' | 'unknown'
    previewUrl?: string | null
    publicAssetUrl?: string | null
    sourceHost?: string | null
    mimeType?: string | null
    rightsStatus?: HistoricalRightsStatus
    rightsBasisUrl?: string | null
  }): AssetRow {
    const mediaIndex = Math.max(0, Math.trunc(input.mediaIndex ?? 0))
    const existing = this.db
      .prepare(
        `SELECT * FROM historical_assets
          WHERE candidate_id = ? AND evidence_id = ? AND media_index = ?`
      )
      .get(input.candidateId, input.evidenceId, mediaIndex)
    if (existing) {
      const row = existing as unknown as AssetRow
      // 只补齐缺失字段，不降级已核验状态
      if (
        (row.public_asset_url == null && input.publicAssetUrl) ||
        (row.preview_url == null && input.previewUrl) ||
        (row.mime_type == null && input.mimeType)
      ) {
        this.db
          .prepare(
            `UPDATE historical_assets
                SET preview_url = COALESCE(preview_url, ?),
                    public_asset_url = COALESCE(public_asset_url, ?),
                    source_host = COALESCE(source_host, ?),
                    mime_type = COALESCE(mime_type, ?),
                    updated_at = ?
              WHERE id = ?`
          )
          .run(
            input.previewUrl ?? null,
            input.publicAssetUrl ?? null,
            input.sourceHost ?? null,
            input.mimeType ?? null,
            this.now(),
            row.id
          )
      }
      return this.getAsset(row.id)!
    }

    const now = this.now()
    const id = this.newId()
    const initialStatus: HistoricalAssetStatus = input.publicAssetUrl
      ? 'reference_only'
      : input.previewUrl
        ? 'preview_only'
        : 'metadata_only'
    this.db
      .prepare(
        `INSERT INTO historical_assets
           (id, candidate_id, evidence_id, media_index, media_type, preview_url,
            public_asset_url, source_host, mime_type, byte_size, asset_status,
            rights_status, rights_basis_url, rights_checked_at, local_path,
            sha256, task_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.candidateId,
        input.evidenceId,
        mediaIndex,
        input.mediaType,
        input.previewUrl ?? null,
        input.publicAssetUrl ?? null,
        input.sourceHost ?? null,
        input.mimeType ?? null,
        initialStatus,
        input.rightsStatus ?? 'unknown',
        input.rightsBasisUrl ?? null,
        input.rightsStatus ? now : null,
        now,
        now
      )
    return this.getAsset(id)!
  }

  getAsset(id: string): AssetRow | null {
    const row = this.db.prepare('SELECT * FROM historical_assets WHERE id = ?').get(id)
    return (row as AssetRow | undefined) ?? null
  }

  listAssets(candidateId: string): AssetRow[] {
    return this.db
      .prepare('SELECT * FROM historical_assets WHERE candidate_id = ? ORDER BY media_index ASC, id ASC')
      .all(candidateId) as unknown as AssetRow[]
  }

  listAssetsByIds(ids: string[]): AssetRow[] {
    if (ids.length === 0) return []
    const placeholders = ids.map(() => '?').join(',')
    return this.db
      .prepare(`SELECT * FROM historical_assets WHERE id IN (${placeholders})`)
      .all(...ids) as unknown as AssetRow[]
  }

  updateAsset(id: string, patch: Partial<AssetRow>): void {
    const cols: string[] = []
    const vals: Array<string | number | null> = []
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'id' || k === 'created_at') continue
      cols.push(`${k} = ?`)
      vals.push(v ?? null)
    }
    if (cols.length === 0) return
    cols.push('updated_at = ?')
    vals.push(this.now(), id)
    this.db.prepare(`UPDATE historical_assets SET ${cols.join(', ')} WHERE id = ?`).run(...vals)
  }

  linkDownload(assetId: string, taskId: string): void {
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO historical_download_links (id, asset_id, task_id, linked_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(task_id) DO NOTHING`
      )
      .run(this.newId(), assetId, taskId, now)
    this.updateAsset(assetId, { task_id: taskId, asset_status: 'queued' })
  }

  getAssetByTaskId(taskId: string): AssetRow | null {
    const row = this.db.prepare('SELECT * FROM historical_assets WHERE task_id = ?').get(taskId)
    return (row as AssetRow | undefined) ?? null
  }

  listLinkByTaskId(taskId: string): DownloadLinkRow | null {
    const row = this.db
      .prepare('SELECT * FROM historical_download_links WHERE task_id = ?')
      .get(taskId)
    return (row as DownloadLinkRow | undefined) ?? null
  }

  /** 启动对账：任务已不在 tasks 表（被清理）但资产仍 queued */
  listOrphanQueuedAssets(): AssetRow[] {
    return this.db
      .prepare(
        `SELECT a.* FROM historical_assets a
          WHERE a.asset_status = 'queued'
            AND (a.task_id IS NULL OR NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = a.task_id))`
      )
      .all() as unknown as AssetRow[]
  }

  /** 导出/详情用：运行内完整候选 + 证据 + 资产 */
  listCandidateRowsForRun(runId: string): CandidateRow[] {
    return this.db
      .prepare(
        `SELECT c.* FROM historical_candidates c
          WHERE c.id IN (
            SELECT e.candidate_id
              FROM historical_run_evidence re
              JOIN historical_evidence e ON e.id = re.evidence_id
             WHERE re.run_id = ?
          )
          ORDER BY c.last_seen_at DESC, c.id ASC`
      )
      .all(runId) as unknown as CandidateRow[]
  }

  listSourcesByIds(ids: string[]): SourceRow[] {
    if (ids.length === 0) return []
    const placeholders = ids.map(() => '?').join(',')
    return this.db
      .prepare(`SELECT * FROM historical_sources WHERE id IN (${placeholders})`)
      .all(...ids) as unknown as SourceRow[]
  }
}
