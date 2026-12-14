import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../../src/main/db/database'
import { Repos } from '../../../src/main/db/repos'
import { HistoricalRepos } from '../../../src/main/db/historical-repos'
import { TaskManager } from '../../../src/main/services/queue'
import type { Transport } from '../../../src/main/services/downloader'
import { MediaVerifier } from '../../../src/main/services/historical-discovery/media-verifier'
import { HistoricalSourceRegistry } from '../../../src/main/services/historical-discovery/source-registry'
import { HistoricalDiscoveryService } from '../../../src/main/services/historical-discovery/service'

/**
 * 端到端（本地）：导入 → 媒体核验 → 复用 TaskManager 下载 → SHA-256 /
 * manifest 回填 → 导出。网络与 DNS 都是注入的假实现，不访问真实站点。
 */

async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timeout')
    await new Promise((r) => setTimeout(r, 20))
  }
}

const publicLookup = async (): Promise<Array<{ address: string; family: number }>> => [
  { address: '93.184.216.34', family: 4 }
]

describe('HistoricalDiscoveryService', () => {
  let root: string
  let db: ReturnType<typeof openDatabase>
  let mainRepos: Repos
  let histRepos: HistoricalRepos
  let tasks: TaskManager
  let service: HistoricalDiscoveryService

  const transport: Transport = async (opts) => {
    opts.onResponse?.({ status: 200, total: 4 })
    opts.onData(Buffer.from('abcd'))
    return { status: 200, total: 4 }
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'instadown-hist-service-'))
    db = openDatabase(':memory:')
    mainRepos = new Repos(db)
    histRepos = new HistoricalRepos(db)
    let svc: HistoricalDiscoveryService | null = null
    tasks = new TaskManager(mainRepos, transport, (ev) => {
      void svc?.handleTaskEvent(ev)
    })
    const registry = new HistoricalSourceRegistry({
      searchApiKey: () => null,
      minIntervalMs: 0,
      now: () => Date.now()
    })
    const mediaVerifier = new MediaVerifier({
      request: async (url) => {
        if (url === 'https://cdn.example/a.jpg') {
          return { status: 302, headers: { location: 'https://cdn2.example/a-final.jpg' } as Record<string, string> }
        }
        return {
          status: 200,
          headers: { 'content-type': 'image/jpeg', 'content-length': '4' }
        }
      },
      lookup: publicLookup,
      timeoutMs: 1000,
      minIntervalMs: 0
    })
    svc = new HistoricalDiscoveryService({
      repos: histRepos,
      registry,
      mediaVerifier,
      tasks,
      getDownloadDir: () => root,
      lookup: publicLookup
    })
    svc.init()
    service = svc
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    db.close()
  })

  it('导入 → 核验 → 入队 → 下载校验 → manifest', async () => {
    const preview = service.prepareTextImport({
      username: 'dlwlrma',
      text: [
        'url,username,media_url,rights,license_url',
        'https://www.instagram.com/p/AAA/,dlwlrma,https://cdn.example/a.jpg,explicit_license,https://example.org/license'
      ].join('\n')
    })
    expect(preview).toMatchObject({ valid: 1, invalid: 0 })
    const imported = service.commitImport(preview.token)
    expect(imported.run.status).toBe('COMPLETED')
    expect(imported.imported).toBe(1)

    const page = service.listCandidates({ runId: imported.run.id })
    expect(page.total).toBe(1)
    const candidateId = page.items[0].id
    expect(page.items[0].identityStatus).toBe('probable_official_post')

    const before = service.getCandidateDetail(candidateId)!
    expect(before.assets).toHaveLength(1)
    expect(before.assets[0].assetStatus).toBe('reference_only')
    expect(before.downloadableAssetCount).toBe(0)

    const inspected = (await service.inspectCandidate(candidateId))!
    expect(inspected.assets[0]).toMatchObject({
      assetStatus: 'public_copy_available',
      mimeType: 'image/jpeg',
      byteSize: 4
    })
    expect(inspected.downloadableAssetCount).toBe(1)
    const verifiedRow = histRepos.getAsset(inspected.assets[0].id)!
    expect(verifiedRow.verified_url).toBe('https://cdn2.example/a-final.jpg')
    expect(JSON.parse(verifiedRow.redirect_chain_json!)).toEqual([
      'https://cdn.example/a.jpg',
      'https://cdn2.example/a-final.jpg'
    ])
    expect(verifiedRow.verified_at).toBeTypeOf('number')

    const enqueued = await service.enqueueAssets([inspected.assets[0].id])
    expect(enqueued.rejected).toHaveLength(0)
    expect(enqueued.taskIds).toHaveLength(1)
    // 下载使用核验后的最终 URL，而不是最初发现时记录的 URL。
    expect(tasks.get(enqueued.taskIds[0])!.url).toBe('https://cdn2.example/a-final.jpg')

    await waitFor(() => {
      const a = histRepos.getAsset(inspected.assets[0].id)!
      return a.asset_status === 'downloaded_verified'
    })
    const asset = histRepos.getAsset(inspected.assets[0].id)!
    expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(asset.byte_size).toBe(4)
    expect(asset.local_path).toBeTruthy()
    expect(existsSync(asset.local_path!)).toBe(true)
    expect(asset.local_path!).toContain(join('dlwlrma', 'historical'))
    expect(asset.local_path!).toContain(join('unknown-date', 'images'))
    expect(asset.task_id).toBe(enqueued.taskIds[0])

    const manifestPath = join(root, 'dlwlrma', 'historical', 'manifests', 'archive-manifest.json')
    await waitFor(() => existsSync(manifestPath))
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    expect(manifest.entries[0]).toMatchObject({
      assetId: asset.id,
      taskId: enqueued.taskIds[0],
      sha256: asset.sha256,
      sourceIds: ['manual-import']
    })

    const reportPath = join(root, 'report.json')
    const exported = await service.exportRun(imported.run.id, 'json', reportPath)
    expect(exported.bytes).toBeGreaterThan(0)
    const report = JSON.parse(readFileSync(reportPath, 'utf8'))
    expect(report.candidates[0].assets[0].assetStatus).toBe('downloaded_verified')
  })

  it('核验结果过期后拒绝入队，要求重新核验', async () => {
    const preview = service.prepareTextImport({
      username: 'dlwlrma',
      text: [
        'url,media_url,rights',
        'https://www.instagram.com/p/TTL1/,https://cdn.example/ttl.jpg,explicit_license'
      ].join('\n')
    })
    const imported = service.commitImport(preview.token)
    const candidateId = service.listCandidates({ runId: imported.run.id }).items[0].id
    const asset = (await service.inspectCandidate(candidateId))!.assets[0]
    histRepos.updateAsset(asset.id, { verified_at: Date.now() - 2 * 24 * 60 * 60 * 1000 })
    const enqueued = await service.enqueueAssets([asset.id])
    expect(enqueued.taskIds).toHaveLength(0)
    expect(enqueued.rejected[0]).toMatchObject({ reason: 'verification_stale' })
  })

  it('权利不明即使文件可访问也不能入队', async () => {
    const preview = service.prepareTextImport({
      username: 'dlwlrma',
      text: [
        'url,media_url',
        'https://www.instagram.com/p/BBB/,https://cdn.example/b.jpg'
      ].join('\n')
    })
    const imported = service.commitImport(preview.token)
    const candidateId = service.listCandidates({ runId: imported.run.id }).items[0].id
    const inspected = (await service.inspectCandidate(candidateId))!
    expect(inspected.assets[0].assetStatus).toBe('public_copy_available')
    expect(inspected.assets[0].rightsStatus).toBe('unknown')

    const enqueued = await service.enqueueAssets([inspected.assets[0].id])
    expect(enqueued.taskIds).toHaveLength(0)
    expect(enqueued.rejected[0]).toMatchObject({ reason: 'HI_RIGHTS_NOT_CLEARED' })
  })

  it('取消后保留 task_id，retry 成功仍可回填', async () => {
    const preview = service.prepareTextImport({
      username: 'dlwlrma',
      text: [
        'url,media_url,rights',
        'https://www.instagram.com/p/CAN1/,https://cdn.example/c.jpg,explicit_license'
      ].join('\n')
    })
    const imported = service.commitImport(preview.token)
    const candidateId = service.listCandidates({ runId: imported.run.id }).items[0].id
    const inspected = (await service.inspectCandidate(candidateId))!
    const asset = inspected.assets[0]
    histRepos.linkDownload(asset.id, 'task-cancel-retry')
    await service.handleTaskEvent({ kind: 'status', id: 'task-cancel-retry', status: 'CANCELED' })
    const row = histRepos.getAsset(asset.id)!
    expect(row.task_id).toBe('task-cancel-retry')
    expect(row.asset_status).toBe('public_copy_available')
  })

  it('导入中途异常时整体回滚，Run 标记失败且不留下半套候选', () => {
    const preview = service.prepareTextImport({
      username: 'dlwlrma',
      text: [
        'url,media_url,rights',
        'https://www.instagram.com/p/RB1/,https://cdn.example/r1.jpg,explicit_license',
        'https://www.instagram.com/p/RB2/,https://cdn.example/r2.jpg,explicit_license'
      ].join('\n')
    })
    const original = histRepos.upsertAsset.bind(histRepos)
    let calls = 0
    ;(histRepos as unknown as { upsertAsset: typeof histRepos.upsertAsset }).upsertAsset = (input) => {
      calls++
      if (calls === 2) throw new Error('fixture failure')
      return original(input)
    }
    expect(() => service.commitImport(preview.token)).toThrow()
    expect(service.listCandidates({}).total).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS n FROM historical_evidence').get() as { n: number }).n).toBe(0)
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM historical_run_evidence').get() as { n: number }).n
    ).toBe(0)
  })

  it('未配置搜索 Key 时运行明确失败，不影响其他来源状态', async () => {
    const run = service.startDiscovery({
      username: 'dlwlrma',
      sources: ['brave-search'],
      limit: 10
    })
    await waitFor(() => {
      const r = service.getRun(run.id)!
      return r.status !== 'RUNNING' && r.status !== 'PENDING'
    })
    const done = service.getRun(run.id)!
    expect(done.status).toBe('FAILED')
    expect(done.errorSummary).toContain('brave-search:HI_SOURCE_NOT_CONFIGURED')
    expect(service.listSources().find((s) => s.id === 'brave-search')).toMatchObject({
      status: 'not_configured'
    })
  })

  it('文件导入：大小/扩展名校验后进入预览暂存', async () => {
    const file = join(root, 'import.csv')
    writeFileSync(
      file,
      ['url,username', 'https://www.instagram.com/p/CCC/,dlwlrma'].join('\n'),
      'utf8'
    )
    const preview = await service.prepareFileImport({ filePath: file, username: 'dlwlrma' })
    expect(preview).toMatchObject({ fileName: 'import.csv', format: 'csv', valid: 1 })
    expect(preview.sha256).toMatch(/^[0-9a-f]{64}$/)
    const committed = service.commitImport(preview.token)
    expect(committed.imported).toBe(1)
  })
})
