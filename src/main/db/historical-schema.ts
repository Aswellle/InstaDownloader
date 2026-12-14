/**
 * 历史发现子系统的增量 schema（docs/08 的扩展）。
 *
 * 只新增表与索引，不修改 media / tasks / history / settings 的语义。
 * 全部 CREATE ... IF NOT EXISTS，启动时重复执行幂等；node:sqlite 默认
 * 不启用 foreign_keys，因此不依赖级联删除，关联一致性由 Repository
 * 的显式写入保证。
 */
export const HISTORICAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS historical_discovery_runs (
  id TEXT PRIMARY KEY,
  target_key TEXT NOT NULL,
  username TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  started_at INTEGER,
  finished_at INTEGER,
  query_options_json TEXT NOT NULL DEFAULT '{}',
  source_count INTEGER NOT NULL DEFAULT 0,
  candidate_count INTEGER NOT NULL DEFAULT 0,
  new_evidence_count INTEGER NOT NULL DEFAULT 0,
  linked_evidence_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS historical_sources (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  display_name TEXT NOT NULL,
  base_url TEXT,
  terms_url TEXT,
  robots_url TEXT,
  permission_status TEXT NOT NULL DEFAULT 'blocked',
  permission_checked_at INTEGER,
  config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS historical_candidates (
  id TEXT PRIMARY KEY,
  target_key TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'instagram',
  shortcode TEXT,
  canonical_post_url TEXT,
  post_type TEXT NOT NULL DEFAULT 'unknown',
  claimed_author TEXT,
  caption TEXT,
  published_at INTEGER,
  published_at_confidence TEXT NOT NULL DEFAULT 'unknown',
  identity_status TEXT NOT NULL DEFAULT 'unverified_candidate',
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS historical_evidence (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL,
  run_id TEXT,
  source_id TEXT NOT NULL,
  source_record_key TEXT,
  evidence_type TEXT NOT NULL,
  claimed_author TEXT,
  source_page_url TEXT NOT NULL,
  canonical_url TEXT,
  observed_at INTEGER NOT NULL,
  published_at_claim INTEGER,
  published_at_confidence TEXT NOT NULL DEFAULT 'unknown',
  raw_evidence_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS historical_assets (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  media_index INTEGER NOT NULL DEFAULT 0,
  media_type TEXT NOT NULL DEFAULT 'unknown',
  preview_url TEXT,
  public_asset_url TEXT,
  source_host TEXT,
  mime_type TEXT,
  byte_size INTEGER,
  asset_status TEXT NOT NULL DEFAULT 'metadata_only',
  rights_status TEXT NOT NULL DEFAULT 'unknown',
  rights_basis_url TEXT,
  rights_checked_at INTEGER,
  local_path TEXT,
  sha256 TEXT,
  task_id TEXT,
  verified_url TEXT,
  redirect_chain_json TEXT,
  verified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 跨 Run evidence 关联：一条全局幂等证据可被多个 Run 命中。
-- historical_evidence.run_id 仅保留为旧库迁移来源，新的 Run 查询走本表。
CREATE TABLE IF NOT EXISTS historical_run_evidence (
  run_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, evidence_id)
);

CREATE TABLE IF NOT EXISTS historical_download_links (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE,
  linked_at INTEGER NOT NULL
);

-- 候选去重：有 shortcode 时按 (目标, 平台, shortcode)；无 shortcode 时按
-- 规范化后的帖子 URL。partial unique index 避免 NULL 在唯一约束中的
-- 特殊语义导致错误去重或放行重复。
CREATE UNIQUE INDEX IF NOT EXISTS idx_hist_candidate_shortcode
  ON historical_candidates(target_key, platform, shortcode)
  WHERE shortcode IS NOT NULL AND shortcode <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_hist_candidate_url
  ON historical_candidates(target_key, platform, canonical_post_url)
  WHERE shortcode IS NULL AND canonical_post_url IS NOT NULL;

-- 同一条来源记录只留一行；不同来源的记录全部保留（证据不因合并而丢失）。
CREATE UNIQUE INDEX IF NOT EXISTS idx_hist_evidence_unique
  ON historical_evidence(candidate_id, source_id, source_record_key)
  WHERE source_record_key IS NOT NULL AND source_record_key <> '';
CREATE INDEX IF NOT EXISTS idx_hist_evidence_run ON historical_evidence(run_id);
CREATE INDEX IF NOT EXISTS idx_hist_evidence_candidate ON historical_evidence(candidate_id, observed_at);
CREATE INDEX IF NOT EXISTS idx_hist_run_evidence_evidence
  ON historical_run_evidence(evidence_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hist_asset_unique
  ON historical_assets(candidate_id, evidence_id, media_index);
CREATE INDEX IF NOT EXISTS idx_hist_asset_candidate ON historical_assets(candidate_id, media_index);
CREATE INDEX IF NOT EXISTS idx_hist_asset_status ON historical_assets(asset_status);

CREATE INDEX IF NOT EXISTS idx_hist_run_target ON historical_discovery_runs(target_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hist_candidate_target ON historical_candidates(target_key, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_hist_candidate_identity ON historical_candidates(target_key, identity_status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hist_link_task ON historical_download_links(task_id);
CREATE INDEX IF NOT EXISTS idx_hist_link_asset ON historical_download_links(asset_id);
`
