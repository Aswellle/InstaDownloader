import type {
  HistoricalAssetView,
  HistoricalCandidateSummary,
  HistoricalEvidenceView,
  HistoricalRunView,
  HistoricalTarget
} from '@shared/historical'
import type { HistoricalRepos } from '../../db/historical-repos'
import { enqueueBlockReason } from './rights-policy'
import {
  assetView,
  candidateSummary,
  evidenceView,
  runView
} from './mappers'

/**
 * 导出本地采集的发现报告与归档清单。
 * CSV 对以 = + - @ 开头的字段加前导单引号，防止表格公式注入；
 * 不导出任何 API Key / Cookie / 会话信息。
 */

export interface RunExportCandidate extends HistoricalCandidateSummary {
  evidence: HistoricalEvidenceView[]
  assets: HistoricalAssetView[]
}

export interface RunExportPayload {
  schemaVersion: 1
  exportedAt: number
  run: HistoricalRunView
  target: HistoricalTarget
  candidates: RunExportCandidate[]
}

export function buildRunExport(
  repos: HistoricalRepos,
  runId: string,
  now = Date.now()
): RunExportPayload | null {
  const run = repos.getRun(runId)
  if (!run) return null

  // 证据/记录中的 source_id 是稳定 sourceKey（如 manual-import），
  // 不是数据库行的随机 UUID。
  const sourceNames = new Map(repos.listSources().map((s) => [s.source_key, s.display_name]))
  const candidates: RunExportCandidate[] = repos.listCandidateRowsForRun(runId).map((row) => {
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
  })

  const options = parseOptions(run.query_options_json)
  const displayName =
    typeof options.displayName === 'string' && options.displayName.trim()
      ? options.displayName.trim().slice(0, 120)
      : run.username
  const aliases = Array.isArray(options.aliases)
    ? options.aliases.filter((a): a is string => typeof a === 'string').slice(0, 10)
    : []

  return {
    schemaVersion: 1,
    exportedAt: now,
    run: runView(run),
    target: {
      targetKey: run.target_key,
      platform: 'instagram',
      username: run.username,
      displayName,
      profileUrl: `https://www.instagram.com/${run.username}/`,
      aliases
    },
    candidates
  }
}

function parseOptions(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const CSV_HEADER = [
  'shortcode',
  'canonical_post_url',
  'post_type',
  'identity_status',
  'claimed_author',
  'published_at',
  'published_at_confidence',
  'evidence_count',
  'asset_count',
  'sources',
  'source_page_urls',
  'asset_statuses',
  'rights_statuses',
  'rights_basis_urls',
  'local_paths',
  'sha256',
  'task_ids'
]

export function toCsv(payload: RunExportPayload): string {
  const lines = [CSV_HEADER.join(',')]
  for (const c of payload.candidates) {
    const row = [
      c.shortcode,
      c.canonicalPostUrl,
      c.postType,
      c.identityStatus,
      c.claimedAuthor,
      c.publishedAt != null ? new Date(c.publishedAt).toISOString() : '',
      c.publishedAtConfidence,
      c.evidenceCount,
      c.assetCount,
      unique(c.evidence.map((e) => e.sourceDisplayName)).join('|'),
      c.evidence.map((e) => e.sourcePageUrl).join('|'),
      c.assets.map((a) => a.assetStatus).join('|'),
      c.assets.map((a) => a.rightsStatus).join('|'),
      c.assets.map((a) => a.rightsBasisUrl ?? '').join('|'),
      c.assets.map((a) => a.localPath ?? '').join('|'),
      c.assets.map((a) => a.sha256 ?? '').join('|'),
      c.assets.map((a) => a.taskId ?? '').join('|')
    ]
    lines.push(row.map(escapeCsvCell).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}

/** CSV 单元格转义：公式注入前缀 + RFC4180 引号 */
export function escapeCsvCell(value: unknown): string {
  let s = value == null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`
  return s
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}
