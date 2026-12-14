import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../../../src/main/db/database'
import { HistoricalRepos } from '../../../src/main/db/historical-repos'
import { Repos } from '../../../src/main/db/repos'

/**
 * 历史发现数据层：增量 schema、幂等迁移、证据保留、候选去重、
 * 资产与任务关联。全部使用内存库或临时文件，不触碰真实用户数据。
 */

function fresh(): { db: DatabaseSync; repos: HistoricalRepos } {
  const db = openDatabase(':memory:')
  let tick = 1_000
  const repos = new HistoricalRepos(db, { now: () => tick++ })
  return { db, repos }
}

describe('历史发现 schema 与迁移', () => {
  it('旧库升级后既有表数据无损，且新表可重复打开', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-hist-migrate-'))
    const file = join(dir, 'old.db')
    try {
      const old = new DatabaseSync(file)
      old.exec(`
        CREATE TABLE media (id TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'instagram',
          shortcode TEXT, author TEXT, url TEXT, thumb_url TEXT,
          type TEXT NOT NULL CHECK(type IN ('image','video')), width INTEGER, height INTEGER,
          duration REAL, caption TEXT, taken_at INTEGER, created_at INTEGER NOT NULL);
        CREATE TABLE tasks (id TEXT PRIMARY KEY, media_id TEXT, url TEXT NOT NULL, author TEXT,
          type TEXT, shortcode TEXT, index_no INTEGER,
          status TEXT NOT NULL CHECK(status IN ('WAITING','DOWNLOADING','PAUSED','SUCCESS','FAILED','CANCELED')),
          progress REAL NOT NULL DEFAULT 0, speed REAL NOT NULL DEFAULT 0,
          downloaded INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
          dest_path TEXT, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, media_id TEXT,
          author TEXT, path TEXT, size INTEGER, created_at INTEGER NOT NULL);
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `)
      old.prepare(
        "INSERT INTO media (id, platform, type, url, created_at) VALUES ('m1','instagram','image','https://x/1.jpg',1)"
      ).run()
      old.prepare(
        "INSERT INTO tasks (id, url, status, created_at, updated_at) VALUES ('t1','https://x/1.jpg','SUCCESS',1,1)"
      ).run()
      old.prepare(
        "INSERT INTO history (task_id, media_id, path, size, created_at) VALUES ('t1','m1','C:/x/1.jpg',10,1)"
      ).run()
      old.prepare("INSERT INTO settings (key, value) VALUES ('downloadDir','C:/x')").run()
      old.close()

      const db = openDatabase(file)
      expect((db.prepare('SELECT COUNT(*) AS n FROM media').get() as { n: number }).n).toBe(1)
      expect((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(1)
      expect((db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n).toBe(1)
      expect((db.prepare("SELECT value FROM settings WHERE key='downloadDir'").get() as { value: string }).value).toBe('C:/x')
      expect((db.prepare('SELECT COUNT(*) AS n FROM historical_candidates').get() as { n: number }).n).toBe(0)
      db.close()

      // 重复打开幂等
      const again = openDatabase(file)
      expect((again.prepare('SELECT COUNT(*) AS n FROM media').get() as { n: number }).n).toBe(1)
      expect((again.prepare('SELECT COUNT(*) AS n FROM historical_discovery_runs').get() as { n: number }).n).toBe(0)
      again.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('旧 historical_evidence 表缺少 claimed_author 时增量补列且保留数据', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-hist-column-'))
    const file = join(dir, 'old-history.db')
    try {
      const old = new DatabaseSync(file)
      old.exec(`
        CREATE TABLE historical_evidence (
          id TEXT PRIMARY KEY,
          candidate_id TEXT NOT NULL,
          run_id TEXT,
          source_id TEXT NOT NULL,
          source_record_key TEXT,
          evidence_type TEXT NOT NULL,
          source_page_url TEXT NOT NULL,
          canonical_url TEXT,
          observed_at INTEGER NOT NULL,
          published_at_claim INTEGER,
          published_at_confidence TEXT NOT NULL DEFAULT 'unknown',
          raw_evidence_json TEXT NOT NULL DEFAULT '{}',
          content_hash TEXT,
          created_at INTEGER NOT NULL
        );
      `)
      old.prepare(
        `INSERT INTO historical_evidence
          (id, candidate_id, source_id, evidence_type, source_page_url, observed_at, created_at)
         VALUES ('e1','c1','manual-import','user_import','https://example.org',1,1)`
      ).run()
      old.close()

      const db = openDatabase(file)
      const cols = (db.prepare('PRAGMA table_info(historical_evidence)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
      expect(cols).toContain('claimed_author')
      expect(
        (db.prepare('SELECT COUNT(*) AS n FROM historical_evidence').get() as { n: number }).n
      ).toBe(1)
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('旧库 evidence.run_id 回填为 run-evidence 关联，资产核验列增量补齐', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-hist-run-evidence-'))
    const file = join(dir, 'old-run-evidence.db')
    try {
      const old = new DatabaseSync(file)
      old.exec(`
        CREATE TABLE historical_evidence (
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
        CREATE TABLE historical_assets (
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
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)
      old.prepare(
        `INSERT INTO historical_evidence
          (id, candidate_id, run_id, source_id, evidence_type, source_page_url, observed_at, created_at)
         VALUES ('e-old','c-old','run-old','manual-import','user_import','https://example.org',1,1)`
      ).run()
      old.close()

      const db = openDatabase(file)
      expect(
        (db.prepare('SELECT COUNT(*) AS n FROM historical_run_evidence').get() as { n: number }).n
      ).toBe(1)
      const relation = db
        .prepare('SELECT run_id, evidence_id FROM historical_run_evidence')
        .get() as { run_id: string; evidence_id: string }
      expect(relation).toEqual({ run_id: 'run-old', evidence_id: 'e-old' })
      const cols = (db.prepare('PRAGMA table_info(historical_assets)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
      expect(cols).toEqual(expect.arrayContaining(['verified_url', 'redirect_chain_json', 'verified_at']))
      db.close()

      // 重复打开仍幂等，不会重复插入关联
      const again = openDatabase(file)
      expect(
        (again.prepare('SELECT COUNT(*) AS n FROM historical_run_evidence').get() as { n: number }).n
      ).toBe(1)
      again.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('source 只插入一次，权限更新不重建行', () => {
    const { db, repos } = fresh()
    repos.ensureSource({
      sourceKey: 'manual-import',
      kind: 'manual_import',
      displayName: 'Manual import',
      permissionStatus: 'allowed_public_metadata',
      enabled: true
    })
    repos.ensureSource({
      sourceKey: 'manual-import',
      kind: 'manual_import',
      displayName: 'Renamed',
      permissionStatus: 'blocked'
    })
    const rows = repos.listSources()
    expect(rows).toHaveLength(1)
    expect(rows[0].display_name).toBe('Manual import')
    repos.setSourcePermission('manual-import', 'metadata_only')
    expect(repos.getSourceByKey('manual-import')!.permission_status).toBe('metadata_only')
    db.close()
  })
})

describe('候选 / 证据 / 资产', () => {
  it('同 shortcode 合并为一个候选，但每条来源证据都保留', () => {
    const { db, repos } = fresh()
    const c = repos.insertCandidate({
      targetKey: 'ig:dlwlrma',
      shortcode: 'ABC123',
      canonicalPostUrl: 'https://www.instagram.com/p/ABC123/',
      claimedAuthor: 'dlwlrma',
      postType: 'post'
    })
    expect(repos.findCandidate('ig:dlwlrma', 'ABC123', null)!.id).toBe(c.id)

    const e1 = repos.addEvidence({
      candidateId: c.id,
      sourceId: 'manual-import',
      sourceRecordKey: 'row:1',
      evidenceType: 'user_import',
      sourcePageUrl: 'https://example.org/index',
      observedAt: 10
    })
    const e2 = repos.addEvidence({
      candidateId: c.id,
      sourceId: 'wayback',
      sourceRecordKey: 'cdx:1',
      evidenceType: 'web_archive',
      sourcePageUrl: 'https://web.archive.org/web/1/https://www.instagram.com/p/ABC123/',
      observedAt: 20
    })
    // 同一来源同一记录重复导入：不新增证据
    const dup = repos.addEvidence({
      candidateId: c.id,
      sourceId: 'manual-import',
      sourceRecordKey: 'row:1',
      evidenceType: 'user_import',
      sourcePageUrl: 'https://example.org/index',
      observedAt: 99
    })
    expect(dup.id).toBe(e1.id)
    expect(repos.listEvidence(c.id)).toHaveLength(2)
    expect(repos.listEvidence(c.id).map((e) => e.id)).toEqual([e1.id, e2.id])

    const page = repos.listCandidates({ targetKey: 'ig:dlwlrma' })
    expect(page.total).toBe(1)
    expect(page.rows[0].evidence_count).toBe(2)
    db.close()
  })

  it('无 shortcode 时按规范化 URL 去重；资产按 mediaIndex 去重并保留核验状态', () => {
    const { db, repos } = fresh()
    const c = repos.insertCandidate({
      targetKey: 'ig:x',
      shortcode: null,
      canonicalPostUrl: 'https://www.instagram.com/reel/XYZ/'
    })
    expect(repos.findCandidate('ig:x', null, 'https://www.instagram.com/reel/XYZ/')!.id).toBe(c.id)

    const e = repos.addEvidence({
      candidateId: c.id,
      sourceId: 'manual-import',
      sourceRecordKey: 'r1',
      evidenceType: 'user_import',
      sourcePageUrl: 'https://example.org/a',
      observedAt: 1
    })
    const a1 = repos.upsertAsset({
      candidateId: c.id,
      evidenceId: e.id,
      mediaIndex: 1,
      mediaType: 'image',
      publicAssetUrl: 'https://cdn.example/a.jpg',
      sourceHost: 'cdn.example',
      rightsStatus: 'explicit_license',
      rightsBasisUrl: 'https://example.org/license'
    })
    expect(a1.asset_status).toBe('reference_only')
    repos.updateAsset(a1.id, { asset_status: 'public_copy_available', byte_size: 123, mime_type: 'image/jpeg' })

    const again = repos.upsertAsset({
      candidateId: c.id,
      evidenceId: e.id,
      mediaIndex: 1,
      mediaType: 'image',
      publicAssetUrl: 'https://cdn.example/a.jpg'
    })
    expect(again.id).toBe(a1.id)
    // 不因重复导入降级已核验状态
    expect(repos.getAsset(a1.id)!.asset_status).toBe('public_copy_available')

    const page = repos.listCandidates({ targetKey: 'ig:x' })
    expect(page.rows[0].asset_count).toBe(1)
    expect(page.rows[0].downloadable_asset_count).toBe(1)

    repos.linkDownload(a1.id, 'task-1')
    expect(repos.getAsset(a1.id)!.asset_status).toBe('queued')
    expect(repos.getAssetByTaskId('task-1')!.id).toBe(a1.id)
    expect(repos.listLinkByTaskId('task-1')!.asset_id).toBe(a1.id)

    // 任务仍在：不算孤儿；任务被清理后：资产被标记为孤儿待对账
    const main = new Repos(db)
    main.insertTask({
      id: 'task-1', media_id: a1.id, url: 'https://cdn.example/a.jpg', author: 'x',
      type: 'image', shortcode: 'S1', index_no: 1, status: 'WAITING', progress: 0,
      speed: 0, downloaded: 0, total: 0, dest_path: 'C:/x/a.jpg', error: null,
      created_at: 1, updated_at: 1
    })
    expect(repos.listOrphanQueuedAssets()).toHaveLength(0)
    main.deleteTask('task-1')
    expect(repos.listOrphanQueuedAssets()).toHaveLength(1)
    db.close()
  })

  it('运行状态与候选计数', () => {
    const { db, repos } = fresh()
    const run = repos.createRun({ targetKey: 'ig:x', username: 'x', status: 'RUNNING' })
    const c = repos.insertCandidate({ targetKey: 'ig:x', shortcode: 'S1' })
    repos.addEvidence({
      candidateId: c.id,
      runId: run.id,
      sourceId: 'manual-import',
      sourceRecordKey: 'r1',
      evidenceType: 'user_import',
      sourcePageUrl: 'https://example.org',
      observedAt: 1
    })
    expect(repos.updateRunCandidateCount(run.id)).toBe(1)
    repos.updateRun(run.id, { status: 'PARTIAL', finished_at: 5, error_summary: 'one source failed' })
    expect(repos.getRun(run.id)!.status).toBe('PARTIAL')
    expect(repos.getRun(run.id)!.candidate_count).toBe(1)

    const stale = repos.createRun({ targetKey: 'ig:x', username: 'x', status: 'RUNNING' })
    expect(repos.markStaleRuns('interrupted')).toBe(1)
    expect(repos.getRun(stale.id)!.status).toBe('PARTIAL')
    expect(repos.getRun(stale.id)!.error_summary).toBe('interrupted')
    db.close()
  })
})
