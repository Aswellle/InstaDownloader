import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CLI = join(REPO_ROOT, 'scripts/release/verify-version.mjs')
const tempRoots = []
const gitAvailable = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0

function git(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true
  })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || '').trim()}`)
  }
  return result.stdout.trim()
}

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'insdown-version-test-'))
  tempRoots.push(root)
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Version Policy Test'])
  git(root, ['config', 'user.email', 'version-policy@example.invalid'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  git(root, ['config', 'tag.gpgsign', 'false'])
  return root
}

function writeManifest(root, version) {
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name: 'version-fixture', version, private: true }, null, 2)}\n`
  )
  writeFileSync(
    join(root, 'package-lock.json'),
    `${JSON.stringify(
      {
        name: 'version-fixture',
        version,
        lockfileVersion: 3,
        packages: { '': { name: 'version-fixture', version } }
      },
      null,
      2
    )}\n`
  )
  writeFileSync(
    join(root, 'electron-builder.yml'),
    'appId: com.example.version-fixture\noutput: release/${version}\nartifactName: Fixture-${version}.${ext}\n'
  )
}

function commit(root, version, message) {
  writeManifest(root, version)
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', message])
  return git(root, ['rev-parse', 'HEAD'])
}

function lightweightTag(root, name, target = 'HEAD') {
  git(root, ['tag', name, target])
}

function annotatedTag(root, name, metadataLines, target = 'HEAD') {
  const args = ['tag', '-a', name]
  if (target !== 'HEAD') args.push(target)
  args.push('-m', `Version fixture ${name}`)
  for (const line of metadataLines) args.push('-m', line)
  git(root, args)
}

function runCli(root, args) {
  const result = spawnSync(process.execPath, [CLI, ...args, '--root', root], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true
  })
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || ''
  }
}

function expectFailure(result, code) {
  expect(result.status).toBe(1)
  expect(result.stderr).toContain(`[${code}]`)
}

function expectSuccess(result) {
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('version-check OK:')
}

function seedBaseline(root) {
  const sha = commit(root, '0.7.0', 'test: baseline')
  lightweightTag(root, 'v0.7.0')
  return sha
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})

describe.skipIf(!gitAvailable)('version CLI working tree and pull request modes', { timeout: 180000 }, () => {
  it('accepts consistent manifests and a dynamic Electron Builder version', () => {
    const root = makeRepo()
    writeManifest(root, '0.7.0')
    const result = runCli(root, ['--mode', 'working-tree'])
    expectSuccess(result)
    expect(result.stdout).toContain('version=0.7.0')
  })

  it('fails when package-lock.json disagrees with package.json', () => {
    const root = makeRepo()
    writeManifest(root, '0.7.0')
    const lockPath = join(root, 'package-lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    lock.version = '0.7.1'
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`)
    expectFailure(runCli(root, ['--mode', 'working-tree']), 'MANIFEST_VERSION_MISMATCH')
  })

  it('fails when Electron Builder hardcodes a version', () => {
    const root = makeRepo()
    writeManifest(root, '0.7.0')
    writeFileSync(
      join(root, 'electron-builder.yml'),
      'output: release/${version}\nversion: 0.7.0\n'
    )
    expectFailure(runCli(root, ['--mode', 'working-tree']), 'BUILDER_VERSION_HARDCODED')
  })

  it('accepts a pull request that leaves the base version unchanged', () => {
    const root = makeRepo()
    const base = commit(root, '0.7.0', 'test: base')
    const result = runCli(root, ['--mode', 'pull-request', '--base-ref', base])
    expectSuccess(result)
    expect(result.stdout).toContain('base=0.7.0')
  })

  it('rejects a pull request that changes the package version', () => {
    const root = makeRepo()
    const base = commit(root, '0.7.0', 'test: base')
    commit(root, '0.7.1', 'test: version bump inside pull request')
    expectFailure(
      runCli(root, ['--mode', 'pull-request', '--base-ref', base]),
      'PR_VERSION_CHANGED'
    )
  })

  it('fails closed when the base ref cannot be read', () => {
    const root = makeRepo()
    commit(root, '0.7.0', 'test: base')
    expectFailure(
      runCli(root, ['--mode', 'pull-request', '--base-ref', 'refs/heads/does-not-exist']),
      'BASE_REF_UNAVAILABLE'
    )
  })
})

describe.skipIf(!gitAvailable)('version CLI release mode', { timeout: 180000 }, () => {
  it('accepts an annotated Patch release that descends from the policy baseline', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'])
    const result = runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', candidate])
    expectSuccess(result)
    expect(result.stdout).toContain('tag=v0.7.1')
    expect(result.stdout).toContain('previous=v0.7.0')
  })

  it('accepts a Minor release only with milestone metadata', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.8.0', 'chore(release): 0.8.0')
    annotatedTag(root, 'v0.8.0', [
      'Release-Type: minor',
      'Milestone: M2',
      'Release-Rationale: Approved user-visible milestone',
      'Migration-Notes: none'
    ])
    const result = runCli(root, ['--mode', 'release', '--tag', 'v0.8.0', '--sha', candidate])
    expectSuccess(result)
    expect(result.stdout).toContain('previous=v0.7.0')
  })

  it('rejects a Minor release without migration notes', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.8.0', 'chore(release): 0.8.0')
    annotatedTag(root, 'v0.8.0', [
      'Release-Type: minor',
      'Milestone: M2',
      'Release-Rationale: Approved user-visible milestone'
    ])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.8.0', '--sha', candidate]),
      'TAG_METADATA_MISSING'
    )
  })

  it('rejects skipped Patch versions', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.7.2', 'chore(release): 0.7.2')
    annotatedTag(root, 'v0.7.2', ['Release-Type: patch'])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.2', '--sha', candidate]),
      'VERSION_TRANSITION_INVALID'
    )
  })

  it('rejects a lightweight candidate tag', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    lightweightTag(root, 'v0.7.1')
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', candidate]),
      'TAG_NOT_ANNOTATED'
    )
  })

  it('rejects a tag whose peeled commit is not the CI SHA', () => {
    const root = makeRepo()
    const baseline = seedBaseline(root)
    commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', baseline]),
      'TAG_SHA_MISMATCH'
    )
  })

  it('rejects a tag message without Release-Type metadata', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.1', [])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', candidate]),
      'TAG_METADATA_MISSING'
    )
  })

  it('rejects a tag that does not match the tagged manifests', () => {
    const root = makeRepo()
    const baseline = seedBaseline(root)
    commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'], baseline)
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', baseline]),
      'TAG_MANIFEST_VERSION_MISMATCH'
    )
  })

  it('rejects a release whose previous tag is not an ancestor', () => {
    const root = makeRepo()
    seedBaseline(root)
    git(root, ['checkout', '-q', '--orphan', 'side'])
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1 side')
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', candidate]),
      'TAG_NOT_ANCESTOR'
    )
  })

  it('fails when the policy baseline tag is missing', () => {
    const root = makeRepo()
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', candidate]),
      'POLICY_BASELINE_MISSING'
    )
  })

  it('rejects a candidate that is not the highest version tag', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'])
    annotatedTag(root, 'v0.7.2', ['Release-Type: patch'], candidate)
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', candidate]),
      'TAG_NOT_LATEST'
    )
  })

  it('rejects a tag that contradicts the manifest version', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'v0.7.2', ['Release-Type: patch'], candidate)
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.2', '--sha', candidate]),
      'TAG_VERSION_MISMATCH'
    )
  })

  it('rejects a tag name that is not a stable v-prefixed version', () => {
    const root = makeRepo()
    const candidate = commit(root, '0.7.1', 'chore(release): 0.7.1')
    annotatedTag(root, 'release-0.7.1', ['Release-Type: patch'])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'release-0.7.1', '--sha', candidate]),
      'TAG_FORMAT_INVALID'
    )
  })

  it('rejects a tagged commit whose lockfile root version is inconsistent', () => {
    const root = makeRepo()
    seedBaseline(root)
    const good = commit(root, '0.7.1', 'chore(release): 0.7.1')
    const lockPath = join(root, 'package-lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    lock.packages[''].version = '0.7.0'
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`)
    git(root, ['add', '-A'])
    git(root, ['commit', '-q', '-m', 'test: inconsistent lock root'])
    const bad = git(root, ['rev-parse', 'HEAD'])
    annotatedTag(root, 'v0.7.1', ['Release-Type: patch'], bad)
    git(root, ['checkout', '-q', good])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.7.1', '--sha', bad]),
      'MANIFEST_VERSION_MISMATCH'
    )
  })

  it('rejects a candidate version that does not exceed the baseline', () => {
    const root = makeRepo()
    seedBaseline(root)
    const candidate = commit(root, '0.6.0', 'test: version regression')
    annotatedTag(root, 'v0.6.0', ['Release-Type: patch'])
    expectFailure(
      runCli(root, ['--mode', 'release', '--tag', 'v0.6.0', '--sha', candidate]),
      'TAG_NOT_AFTER_BASELINE'
    )
  })
})
