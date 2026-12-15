const STABLE_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const TAG_METADATA_LINE_RE = /^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/
const RELEASE_TYPES = new Set(['patch', 'minor', 'major'])

export class VersionPolicyError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'VersionPolicyError'
    this.code = code
  }
}

function fail(code, message) {
  throw new VersionPolicyError(code, message)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertReleaseType(releaseType) {
  if (!RELEASE_TYPES.has(releaseType)) {
    fail(
      'RELEASE_TYPE_INVALID',
      `Release-Type must be one of patch, minor, major (received ${JSON.stringify(releaseType)})`
    )
  }
}

function requireSafeIncrement(value, label) {
  const next = value + 1
  if (!Number.isSafeInteger(next)) {
    fail('SEMVER_OVERFLOW', `${label} cannot be incremented within the safe integer range`)
  }
  return next
}

/**
 * Parse a strict stable SemVer version: MAJOR.MINOR.PATCH only.
 * Leading zeroes, prerelease suffixes, build metadata and a leading "v" are rejected.
 */
export function parseStableVersion(input, label = 'version') {
  if (typeof input !== 'string') {
    fail('SEMVER_INVALID', `${label} must be a string, received ${typeof input}`)
  }
  const match = STABLE_VERSION_RE.exec(input)
  if (!match) {
    fail(
      'SEMVER_INVALID',
      `${label} must be a stable MAJOR.MINOR.PATCH version without a "v" prefix, prerelease or build metadata: ${JSON.stringify(input)}`
    )
  }
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  for (const [name, value] of [
    ['major', major],
    ['minor', minor],
    ['patch', patch]
  ]) {
    if (!Number.isSafeInteger(value)) {
      fail('SEMVER_OVERFLOW', `${label} ${name} component is outside the safe integer range`)
    }
  }
  return { major, minor, patch, version: input }
}

export function compareVersions(left, right) {
  const a = parseStableVersion(left, 'left version')
  const b = parseStableVersion(right, 'right version')
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
  return 0
}

export function parseTagVersion(tag, tagPrefix = 'v') {
  if (typeof tag !== 'string' || tag.length === 0) {
    fail('TAG_FORMAT_INVALID', 'tag name must be a non-empty string')
  }
  if (typeof tagPrefix !== 'string' || tagPrefix.length === 0) {
    fail('TAG_FORMAT_INVALID', 'tag prefix must be a non-empty string')
  }
  if (!tag.startsWith(tagPrefix)) {
    fail('TAG_FORMAT_INVALID', `tag ${JSON.stringify(tag)} must start with ${JSON.stringify(tagPrefix)}`)
  }
  const parsed = parseStableVersion(tag.slice(tagPrefix.length), `tag ${JSON.stringify(tag)}`)
  return { ...parsed, tag }
}

export function formatTag(version, tagPrefix = 'v') {
  const parsed = typeof version === 'string' ? parseStableVersion(version) : version
  if (!parsed || typeof parsed.version !== 'string') {
    fail('SEMVER_INVALID', 'formatTag requires a stable version string or parsed version')
  }
  parseStableVersion(parsed.version)
  return `${tagPrefix}${parsed.version}`
}

export function expectedNextVersion(previous, releaseType) {
  assertReleaseType(releaseType)
  const current = parseStableVersion(previous, 'previous version')

  if (releaseType === 'patch') {
    return `${current.major}.${current.minor}.${requireSafeIncrement(current.patch, 'patch')}`
  }
  if (releaseType === 'minor') {
    return `${current.major}.${requireSafeIncrement(current.minor, 'minor')}.0`
  }
  return `${requireSafeIncrement(current.major, 'major')}.0.0`
}

/**
 * Parse "Key: value" lines from an annotated tag message.
 * Duplicate keys are rejected so a tag cannot carry two contradictory release types.
 */
export function parseTagMetadata(message) {
  if (typeof message !== 'string') {
    fail('TAG_METADATA_INVALID', 'tag message must be a string')
  }
  const fields = new Map()
  for (const rawLine of message.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = TAG_METADATA_LINE_RE.exec(line)
    if (!match) continue
    const key = match[1]
    const value = match[2].trim()
    if (fields.has(key)) {
      fail('TAG_METADATA_DUPLICATE', `tag message contains duplicate metadata key ${JSON.stringify(key)}`)
    }
    fields.set(key, value)
  }
  return Object.fromEntries(fields)
}

function requireMetadataField(metadata, key) {
  const value = metadata[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('TAG_METADATA_MISSING', `tag message is missing required field ${JSON.stringify(key)}`)
  }
  return value.trim()
}

/**
 * Validate the metadata required for the release type and version transition.
 * `previous` and `next` are parsed versions.
 */
export function validateTagMetadata(metadata, releaseType, previous, next) {
  assertReleaseType(releaseType)
  if (!isObject(metadata)) {
    fail('TAG_METADATA_INVALID', 'tag metadata must be an object')
  }

  const declaredType = metadata['Release-Type']
  if (typeof declaredType !== 'string' || declaredType.trim().length === 0) {
    fail('TAG_METADATA_MISSING', 'tag message is missing required field "Release-Type"')
  }
  if (declaredType.trim() !== releaseType) {
    fail(
      'TAG_METADATA_INVALID',
      `tag Release-Type ${JSON.stringify(declaredType)} does not match the requested release type ${JSON.stringify(releaseType)}`
    )
  }

  if (releaseType === 'minor') {
    requireMetadataField(metadata, 'Milestone')
    requireMetadataField(metadata, 'Release-Rationale')
    requireMetadataField(metadata, 'Migration-Notes')
  }

  if (releaseType === 'major') {
    requireMetadataField(metadata, 'Release-Rationale')
    if (previous.major === 0 && next.version === '1.0.0') {
      const readiness = requireMetadataField(metadata, 'Stable-Readiness')
      if (readiness !== 'approved') {
        fail(
          'TAG_METADATA_INVALID',
          `first stable release 1.0.0 requires "Stable-Readiness: approved" (received ${JSON.stringify(readiness)})`
        )
      }
    }
  }

  return metadata
}

/**
 * Validate an adjacent release transition. The next version must be exactly the
 * policy-defined successor for the declared release type.
 */
export function validateVersionTransition(previous, next, releaseType, metadata) {
  assertReleaseType(releaseType)
  const previousVersion = parseStableVersion(previous, 'previous version')
  const nextVersion = parseStableVersion(next, 'next version')
  const expected = expectedNextVersion(previousVersion.version, releaseType)

  if (nextVersion.version !== expected) {
    fail(
      'VERSION_TRANSITION_INVALID',
      `release ${previousVersion.version} -> ${nextVersion.version} as ${releaseType} is invalid; expected ${expected}`
    )
  }
  if (compareVersions(nextVersion.version, previousVersion.version) <= 0) {
    fail('VERSION_NOT_INCREASING', `next version ${nextVersion.version} must be greater than ${previousVersion.version}`)
  }

  validateTagMetadata(metadata, releaseType, previousVersion, nextVersion)

  return {
    previous: previousVersion.version,
    next: nextVersion.version,
    releaseType,
    expected
  }
}

/**
 * Require package.json, package-lock.json and the lockfile root package to agree.
 */
export function validateManifestVersions(packageJson, packageLock) {
  if (!isObject(packageJson)) {
    fail('MANIFEST_INVALID', 'package.json must contain a JSON object')
  }
  if (!isObject(packageLock)) {
    fail('MANIFEST_INVALID', 'package-lock.json must contain a JSON object')
  }

  const packageVersion = parseStableVersion(packageJson.version, 'package.json.version')
  const lockVersion = parseStableVersion(packageLock.version, 'package-lock.json.version')

  if (!isObject(packageLock.packages) || !Object.prototype.hasOwnProperty.call(packageLock.packages, '')) {
    fail('MANIFEST_LOCK_ROOT_MISSING', 'package-lock.json must contain packages[""]')
  }
  const lockRoot = packageLock.packages['']
  if (!isObject(lockRoot)) {
    fail('MANIFEST_INVALID', 'package-lock.json packages[""] must be an object')
  }
  const lockRootVersion = parseStableVersion(
    lockRoot.version,
    'package-lock.json.packages[""].version'
  )

  if (
    packageVersion.version !== lockVersion.version ||
    packageVersion.version !== lockRootVersion.version
  ) {
    fail(
      'MANIFEST_VERSION_MISMATCH',
      `manifest versions must match: package.json=${packageVersion.version}, package-lock.json=${lockVersion.version}, package-lock.json packages[""]=${lockRootVersion.version}`
    )
  }

  return packageVersion.version
}

/**
 * Electron Builder must derive versions from the project version and must not
 * introduce a second hardcoded version source.
 */
export function validateBuilderVersionReference(source) {
  if (typeof source !== 'string') {
    fail('BUILDER_VERSION_INVALID', 'electron-builder configuration must be text')
  }
  if (!source.includes('${version}')) {
    fail(
      'BUILDER_VERSION_MISSING',
      'electron-builder configuration must reference ${version} for output paths or artifact names'
    )
  }
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*version\s*:/.test(line) && !line.includes('${version}')) {
      fail(
        'BUILDER_VERSION_HARDCODED',
        `electron-builder configuration contains a hardcoded version: ${line.trim()}`
      )
    }
  }
  return true
}
