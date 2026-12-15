#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  VersionPolicyError,
  compareVersions,
  parseTagMetadata,
  parseTagVersion,
  validateBuilderVersionReference,
  validateManifestVersions,
  validateVersionTransition
} from './version-policy.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = resolve(SCRIPT_DIR, '..', '..')
const POLICY_PATH = join(SCRIPT_DIR, 'version-policy.json')
const MODES = new Set(['working-tree', 'pull-request', 'release'])

function fail(code, message) {
  throw new VersionPolicyError(code, message)
}

function readText(filePath) {
  try {
    return readFileSync(filePath, 'utf8')
  } catch (error) {
    fail('FILE_READ_FAILED', `cannot read ${filePath}: ${error.message}`)
  }
}

function readJson(filePath) {
  const text = readText(filePath)
  try {
    return JSON.parse(text)
  } catch (error) {
    fail('JSON_PARSE_FAILED', `cannot parse ${filePath}: ${error.message}`)
  }
}

function loadPolicy() {
  const policy = readJson(POLICY_PATH)
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    fail('POLICY_INVALID', 'version-policy.json must contain an object')
  }
  if (policy.schemaVersion !== 1) {
    fail('POLICY_INVALID', `unsupported version policy schemaVersion ${JSON.stringify(policy.schemaVersion)}`)
  }
  if (policy.project !== 'InstaDownloader') {
    fail('POLICY_INVALID', `version policy project must be "InstaDownloader"`)
  }
  if (policy.tagPrefix !== 'v') {
    fail('POLICY_INVALID', 'version policy tagPrefix must be "v"')
  }
  if (typeof policy.defaultBranch !== 'string' || policy.defaultBranch.length === 0) {
    fail('POLICY_INVALID', 'version policy defaultBranch must be a non-empty string')
  }
  if (policy.requireAnnotatedTags !== true) {
    fail('POLICY_INVALID', 'version policy must require annotated release tags')
  }
  if (policy.allowPrereleaseReleaseTags !== false) {
    fail('POLICY_INVALID', 'version policy must reject prerelease release tags')
  }
  if (!policy.preStable || policy.preStable.patchFirst !== true) {
    fail('POLICY_INVALID', 'version policy must enable Patch-first releases for 0.x')
  }
  if (policy.preStable.minorRequiresMilestone !== true) {
    fail('POLICY_INVALID', 'version policy must require milestone metadata for 0.x Minor releases')
  }
  if (policy.preStable.firstStableVersion !== '1.0.0') {
    fail('POLICY_INVALID', 'version policy first stable version must be 1.0.0')
  }
  parseTagVersion(policy.policyStartTag, policy.tagPrefix)
  return policy
}

function git(root, args, { allowFailure = false } = {}) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true
  })
  if (result.error) {
    fail('GIT_UNAVAILABLE', `cannot execute git: ${result.error.message}`)
  }
  if (result.status !== 0) {
    if (allowFailure) return null
    const detail = (result.stderr || '').trim()
    fail('GIT_COMMAND_FAILED', `git ${args.join(' ')} failed${detail ? `: ${detail}` : ''}`)
  }
  return result.stdout.trim()
}

function isAncestor(root, ancestor, descendant) {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true
  })
  if (result.error) {
    fail('GIT_UNAVAILABLE', `cannot execute git: ${result.error.message}`)
  }
  if (result.status === 0) return true
  if (result.status === 1) return false
  const detail = (result.stderr || '').trim()
  fail('GIT_COMMAND_FAILED', `git merge-base --is-ancestor failed${detail ? `: ${detail}` : ''}`)
}

function readJsonAtRef(root, ref, filePath, missingCode) {
  const content = git(root, ['show', `${ref}:${filePath}`], { allowFailure: true })
  if (content === null) {
    fail(missingCode, `cannot read ${filePath} at ${ref}; fetch full history and tags before validating`)
  }
  try {
    return JSON.parse(content)
  } catch (error) {
    fail('JSON_PARSE_FAILED', `cannot parse ${filePath} at ${ref}: ${error.message}`)
  }
}

function checkWorkingTree(root) {
  const packageJson = readJson(join(root, 'package.json'))
  const packageLock = readJson(join(root, 'package-lock.json'))
  const version = validateManifestVersions(packageJson, packageLock)
  validateBuilderVersionReference(readText(join(root, 'electron-builder.yml')))
  return { version, packageJson, packageLock }
}

function checkPullRequest(root, options, policy) {
  const current = checkWorkingTree(root)
  const baseRef = options.baseRef || `origin/${policy.defaultBranch}`
  const basePackage = readJsonAtRef(root, baseRef, 'package.json', 'BASE_REF_UNAVAILABLE')
  const baseLock = readJsonAtRef(root, baseRef, 'package-lock.json', 'BASE_REF_UNAVAILABLE')
  const baseVersion = validateManifestVersions(basePackage, baseLock)

  if (current.packageJson.version !== basePackage.version) {
    fail(
      'PR_VERSION_CHANGED',
      `pull request changes package.json.version from ${basePackage.version} to ${current.packageJson.version}; version bumps belong to the release commit`
    )
  }
  if (current.packageLock.version !== baseLock.version) {
    fail(
      'PR_LOCK_VERSION_CHANGED',
      `pull request changes package-lock.json.version from ${baseLock.version} to ${current.packageLock.version}`
    )
  }
  const currentRootVersion = current.packageLock.packages[''].version
  const baseRootVersion = baseLock.packages[''].version
  if (currentRootVersion !== baseRootVersion) {
    fail(
      'PR_LOCK_ROOT_VERSION_CHANGED',
      `pull request changes package-lock.json.packages[""].version from ${baseRootVersion} to ${currentRootVersion}`
    )
  }

  return {
    mode: 'pull-request',
    version: current.version,
    base: baseVersion,
    baseRef
  }
}

function checkRelease(root, options, policy) {
  if (typeof options.tag !== 'string' || options.tag.length === 0) {
    fail('CLI_ARGUMENT_INVALID', 'release mode requires --tag <tag>')
  }
  if (typeof options.sha !== 'string' || options.sha.length === 0) {
    fail('CLI_ARGUMENT_INVALID', 'release mode requires --sha <sha>')
  }

  const current = checkWorkingTree(root)
  const tagVersion = parseTagVersion(options.tag, policy.tagPrefix)
  if (tagVersion.version !== current.version) {
    fail(
      'TAG_VERSION_MISMATCH',
      `tag ${options.tag} implies ${tagVersion.version}, but package manifests are ${current.version}`
    )
  }

  const shallow = git(root, ['rev-parse', '--is-shallow-repository'])
  if (shallow === 'true') {
    fail('SHALLOW_HISTORY', 'repository is shallow; release validation requires full history and tags')
  }

  const baselineTag = policy.policyStartTag
  const baselineVersion = parseTagVersion(baselineTag, policy.tagPrefix)
  const baselineRef = `refs/tags/${baselineTag}`
  if (git(root, ['show-ref', '--verify', baselineRef], { allowFailure: true }) === null) {
    fail('POLICY_BASELINE_MISSING', `policy baseline tag ${baselineTag} is missing`)
  }

  const candidateRef = `refs/tags/${options.tag}`
  const candidateType = git(root, ['cat-file', '-t', candidateRef], { allowFailure: true })
  if (candidateType === null) {
    fail('TAG_NOT_FOUND', `release tag ${options.tag} does not exist`)
  }
  if (candidateType !== 'tag') {
    fail('TAG_NOT_ANNOTATED', `release tag ${options.tag} must be an annotated tag (found ${candidateType})`)
  }

  const taggedSha = git(root, ['rev-parse', `${options.tag}^{commit}`])
  let eventSha
  try {
    eventSha = git(root, ['rev-parse', '--verify', `${options.sha}^{commit}`])
  } catch (error) {
    fail('SHA_INVALID', `cannot resolve release SHA ${JSON.stringify(options.sha)}: ${error.message}`)
  }
  if (taggedSha.toLowerCase() !== eventSha.toLowerCase()) {
    fail(
      'TAG_SHA_MISMATCH',
      `release tag ${options.tag} points to ${taggedSha}, but CI checked out ${eventSha}`
    )
  }

  if (compareVersions(tagVersion.version, baselineVersion.version) <= 0) {
    fail(
      'TAG_NOT_AFTER_BASELINE',
      `release tag ${options.tag} must be newer than policy baseline ${baselineTag}`
    )
  }

  const taggedPackage = readJsonAtRef(root, taggedSha, 'package.json', 'TAGGED_MANIFEST_MISSING')
  const taggedLock = readJsonAtRef(root, taggedSha, 'package-lock.json', 'TAGGED_MANIFEST_MISSING')
  const taggedVersion = validateManifestVersions(taggedPackage, taggedLock)
  if (taggedVersion !== tagVersion.version) {
    fail(
      'TAG_MANIFEST_VERSION_MISMATCH',
      `tag ${options.tag} commit contains package version ${taggedVersion}, expected ${tagVersion.version}`
    )
  }

  const allTagNames = git(root, ['tag', '--list', `${policy.tagPrefix}*`])
    .split(/\r?\n/)
    .filter(Boolean)
  const entries = allTagNames.map((name) => {
    try {
      const parsed = parseTagVersion(name, policy.tagPrefix)
      return { name, version: parsed.version, parsed }
    } catch (error) {
      fail('TAG_FORMAT_INVALID', `tag ${JSON.stringify(name)} is not a stable release tag: ${error.message}`)
    }
  })
  entries.sort((a, b) => compareVersions(a.version, b.version) || a.name.localeCompare(b.name))

  for (let index = 1; index < entries.length; index += 1) {
    if (compareVersions(entries[index - 1].version, entries[index].version) === 0) {
      fail(
        'TAG_VERSION_DUPLICATE',
        `tags ${entries[index - 1].name} and ${entries[index].name} represent the same version`
      )
    }
  }

  const afterBaseline = entries.filter(
    (entry) => compareVersions(entry.version, baselineVersion.version) >= 0
  )
  const candidateIndex = afterBaseline.findIndex((entry) => entry.name === options.tag)
  if (candidateIndex < 0) {
    fail('TAG_NOT_FOUND', `release tag ${options.tag} is missing from the version-sorted tag history`)
  }
  if (candidateIndex === 0) {
    fail(
      'TAG_NOT_AFTER_BASELINE',
      `release tag ${options.tag} must be newer than policy baseline ${baselineTag}`
    )
  }
  if (candidateIndex !== afterBaseline.length - 1) {
    fail(
      'TAG_NOT_LATEST',
      `release tag ${options.tag} is not the highest version tag; validate the newest release instead`
    )
  }

  for (let index = 1; index < afterBaseline.length; index += 1) {
    const previous = afterBaseline[index - 1]
    const currentTag = afterBaseline[index]

    const type = git(root, ['cat-file', '-t', `refs/tags/${currentTag.name}`], {
      allowFailure: true
    })
    if (type === null) {
      fail('TAG_NOT_FOUND', `release tag ${currentTag.name} disappeared during validation`)
    }
    if (type !== 'tag') {
      fail('TAG_NOT_ANNOTATED', `release tag ${currentTag.name} must be an annotated tag (found ${type})`)
    }

    const message = git(root, ['for-each-ref', `refs/tags/${currentTag.name}`, '--format=%(contents)'])
    const metadata = parseTagMetadata(message)
    const releaseType = metadata['Release-Type']
    if (typeof releaseType !== 'string' || releaseType.trim().length === 0) {
      fail('TAG_METADATA_MISSING', `release tag ${currentTag.name} is missing "Release-Type" metadata`)
    }

    validateVersionTransition(previous.version, currentTag.version, releaseType.trim(), metadata)

    const previousCommit = git(root, ['rev-parse', `${previous.name}^{commit}`])
    const currentCommit = git(root, ['rev-parse', `${currentTag.name}^{commit}`])
    if (!isAncestor(root, previousCommit, currentCommit)) {
      fail(
        'TAG_NOT_ANCESTOR',
        `release tag ${currentTag.name} must descend from previous release tag ${previous.name}`
      )
    }
  }

  const baselineCommit = git(root, ['rev-parse', `${baselineTag}^{commit}`])
  if (!isAncestor(root, baselineCommit, taggedSha)) {
    fail(
      'POLICY_BASELINE_NOT_ANCESTOR',
      `release tag ${options.tag} must descend from policy baseline ${baselineTag}`
    )
  }

  return {
    mode: 'release',
    version: tagVersion.version,
    tag: options.tag,
    previous: afterBaseline[candidateIndex - 1].name,
    sha: taggedSha
  }
}

function optionValue(argv, index, name) {
  const value = argv[index + 1]
  if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
    fail('CLI_ARGUMENT_INVALID', `${name} requires a value`)
  }
  return value
}

function parseArguments(argv) {
  const options = {
    mode: null,
    baseRef: null,
    tag: null,
    sha: null,
    root: null,
    help: false
  }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--help' || argument === '-h') {
      options.help = true
      continue
    }
    if (argument === '--mode') {
      options.mode = optionValue(argv, index, argument)
      index += 1
      continue
    }
    if (argument === '--base-ref') {
      options.baseRef = optionValue(argv, index, argument)
      index += 1
      continue
    }
    if (argument === '--tag') {
      options.tag = optionValue(argv, index, argument)
      index += 1
      continue
    }
    if (argument === '--sha') {
      options.sha = optionValue(argv, index, argument)
      index += 1
      continue
    }
    if (argument === '--root') {
      options.root = optionValue(argv, index, argument)
      index += 1
      continue
    }
    fail('CLI_ARGUMENT_INVALID', `unknown argument ${JSON.stringify(argument)}`)
  }

  if (options.help) return options
  if (!MODES.has(options.mode)) {
    fail(
      'CLI_ARGUMENT_INVALID',
      'usage: verify-version.mjs --mode <working-tree|pull-request|release> [--base-ref <ref>] [--tag <tag> --sha <sha>] [--root <path>]'
    )
  }
  return options
}

export function runCli(argv, { policy = loadPolicy() } = {}) {
  const options = parseArguments(argv)
  if (options.help) {
    return {
      help: true,
      usage:
        'verify-version.mjs --mode <working-tree|pull-request|release> [--base-ref <ref>] [--tag <tag> --sha <sha>] [--root <path>]'
    }
  }
  const root = options.root ? resolve(options.root) : DEFAULT_ROOT

  if (options.mode === 'working-tree') {
    const current = checkWorkingTree(root)
    return { mode: 'working-tree', version: current.version }
  }
  if (options.mode === 'pull-request') {
    return checkPullRequest(root, options, policy)
  }
  return checkRelease(root, options, policy)
}

function main() {
  try {
    const result = runCli(process.argv.slice(2))
    if (result.help) {
      console.log(result.usage)
      return
    }
    const details = [`mode=${result.mode}`, `version=${result.version}`]
    if (result.tag) details.push(`tag=${result.tag}`)
    if (result.previous) details.push(`previous=${result.previous}`)
    if (result.sha) details.push(`sha=${result.sha}`)
    if (result.base) details.push(`base=${result.base}`)
    console.log(`version-check OK: ${details.join(' ')}`)
  } catch (error) {
    const code = error instanceof VersionPolicyError ? error.code : 'VERSION_CHECK_FAILED'
    console.error(`version-check FAIL [${code}]: ${error.message}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main()
}
