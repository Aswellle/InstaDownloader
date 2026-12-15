import { describe, expect, it } from 'vitest'
import {
  compareVersions,
  expectedNextVersion,
  formatTag,
  parseStableVersion,
  parseTagMetadata,
  parseTagVersion,
  validateBuilderVersionReference,
  validateManifestVersions,
  validateTagMetadata,
  validateVersionTransition
} from '../../../scripts/release/version-policy.mjs'

function expectCode(callback, code) {
  try {
    callback()
  } catch (error) {
    expect(error.code).toBe(code)
    return error
  }
  throw new Error(`expected error code ${code}`)
}

function patchMetadata(overrides = {}) {
  return { 'Release-Type': 'patch', ...overrides }
}

function minorMetadata(overrides = {}) {
  return {
    'Release-Type': 'minor',
    Milestone: 'M1',
    'Release-Rationale': 'Approved milestone',
    'Migration-Notes': 'none',
    ...overrides
  }
}

function majorMetadata(overrides = {}) {
  return {
    'Release-Type': 'major',
    'Release-Rationale': 'Stable release',
    'Stable-Readiness': 'approved',
    ...overrides
  }
}

describe('strict stable SemVer parsing', () => {
  it('accepts canonical three-part stable versions', () => {
    expect(parseStableVersion('0.7.0')).toMatchObject({ major: 0, minor: 7, patch: 0, version: '0.7.0' })
    expect(parseStableVersion('0.7.10')).toMatchObject({ major: 0, minor: 7, patch: 10 })
    expect(parseStableVersion('1.0.0')).toMatchObject({ major: 1, minor: 0, patch: 0 })
    expect(parseStableVersion('10.20.30')).toMatchObject({ major: 10, minor: 20, patch: 30 })
  })

  it.each([
    ['v1.2.3', 'v prefix'],
    ['01.2.3', 'leading zero in major'],
    ['1.02.3', 'leading zero in minor'],
    ['1.2.03', 'leading zero in patch'],
    ['1.2', 'two components'],
    ['1.2.3.4', 'four components'],
    ['1.2.3-beta.1', 'prerelease'],
    ['1.2.3+build.1', 'build metadata'],
    [' 1.2.3', 'leading whitespace'],
    ['1.2.3 ', 'trailing whitespace'],
    ['1.2.x', 'non-numeric'],
    ['-1.2.3', 'negative component'],
    ['', 'empty string'],
    ['1.2.3\n', 'trailing newline']
  ])('rejects %s (%s)', (value) => {
    expectCode(() => parseStableVersion(value), 'SEMVER_INVALID')
  })

  it('rejects non-string input and unsafe numeric components', () => {
    expectCode(() => parseStableVersion(1), 'SEMVER_INVALID')
    expectCode(() => parseStableVersion('9007199254740992.0.0'), 'SEMVER_OVERFLOW')
    expectCode(() => parseStableVersion('1.9007199254740992.0'), 'SEMVER_OVERFLOW')
    expectCode(() => parseStableVersion('1.0.9007199254740992'), 'SEMVER_OVERFLOW')
  })

  it('compares numerically, not lexicographically', () => {
    expect(compareVersions('0.7.9', '0.7.10')).toBe(-1)
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0', '0.9.9')).toBe(1)
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('10.0.0', '9.99.99')).toBe(1)
  })
})

describe('expected next version and transitions', () => {
  it('increments the correct component and resets lower components', () => {
    expect(expectedNextVersion('0.7.0', 'patch')).toBe('0.7.1')
    expect(expectedNextVersion('0.7.9', 'patch')).toBe('0.7.10')
    expect(expectedNextVersion('0.7.3', 'minor')).toBe('0.8.0')
    expect(expectedNextVersion('0.9.9', 'minor')).toBe('0.10.0')
    expect(expectedNextVersion('0.7.0', 'major')).toBe('1.0.0')
    expect(expectedNextVersion('1.2.3', 'major')).toBe('2.0.0')
    expect(expectedNextVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(expectedNextVersion('1.2.3', 'patch')).toBe('1.2.4')
  })

  it('rejects unknown release types and overflowing increments', () => {
    expectCode(() => expectedNextVersion('0.7.0', 'feature'), 'RELEASE_TYPE_INVALID')
    expectCode(() => expectedNextVersion('1.2.9007199254740991', 'patch'), 'SEMVER_OVERFLOW')
  })

  it('accepts a normal Patch transition with Patch metadata', () => {
    expect(validateVersionTransition('0.7.0', '0.7.1', 'patch', patchMetadata())).toMatchObject({
      previous: '0.7.0',
      next: '0.7.1',
      releaseType: 'patch'
    })
    expect(validateVersionTransition('0.7.9', '0.7.10', 'patch', patchMetadata())).toMatchObject({
      next: '0.7.10'
    })
  })

  it('rejects skipped Patch and Minor versions', () => {
    expectCode(
      () => validateVersionTransition('0.7.0', '0.7.2', 'patch', patchMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
    expectCode(
      () => validateVersionTransition('0.7.0', '0.9.0', 'minor', minorMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
    expectCode(
      () => validateVersionTransition('1.2.3', '2.1.0', 'major', majorMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
  })

  it('does not allow Patch-labelled changes to skip into Minor or Major', () => {
    expectCode(
      () => validateVersionTransition('0.7.0', '0.8.0', 'patch', patchMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
    expectCode(
      () => validateVersionTransition('0.7.0', '1.0.0', 'patch', patchMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
  })

  it('requires milestone metadata for 0.x Minor releases', () => {
    expect(validateVersionTransition('0.7.3', '0.8.0', 'minor', minorMetadata())).toMatchObject({
      next: '0.8.0'
    })
    expectCode(
      () => validateVersionTransition('0.7.3', '0.8.0', 'minor', minorMetadata({ Milestone: '' })),
      'TAG_METADATA_MISSING'
    )
    expectCode(
      () =>
        validateVersionTransition(
          '0.7.3',
          '0.8.0',
          'minor',
          minorMetadata({ 'Release-Rationale': undefined })
        ),
      'TAG_METADATA_MISSING'
    )
    expectCode(
      () =>
        validateVersionTransition(
          '0.7.3',
          '0.8.0',
          'minor',
          minorMetadata({ 'Migration-Notes': '' })
        ),
      'TAG_METADATA_MISSING'
    )
  })

  it('requires the declared Release-Type to match the transition type', () => {
    expectCode(
      () =>
        validateVersionTransition(
          '0.7.3',
          '0.8.0',
          'minor',
          { ...minorMetadata(), 'Release-Type': 'patch' }
        ),
      'TAG_METADATA_INVALID'
    )
  })

  it('requires explicit stable readiness for the first 1.0.0', () => {
    expect(validateVersionTransition('0.9.9', '1.0.0', 'major', majorMetadata())).toMatchObject({
      next: '1.0.0'
    })
    expectCode(
      () =>
        validateVersionTransition('0.9.9', '1.0.0', 'major', {
          'Release-Type': 'major',
          'Release-Rationale': 'Stable release'
        }),
      'TAG_METADATA_MISSING'
    )
    expectCode(
      () =>
        validateVersionTransition('0.9.9', '1.0.0', 'major', majorMetadata({ 'Stable-Readiness': 'pending' })),
      'TAG_METADATA_INVALID'
    )
    expectCode(
      () => validateVersionTransition('0.9.9', '1.1.0', 'major', majorMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
  })

  it('applies strict SemVer after 1.x without requiring stable-readiness metadata', () => {
    expect(validateVersionTransition('1.2.3', '2.0.0', 'major', {
      'Release-Type': 'major',
      'Release-Rationale': 'Breaking API change'
    })).toMatchObject({ next: '2.0.0' })
    expect(validateVersionTransition('1.2.3', '1.3.0', 'minor', minorMetadata())).toMatchObject({
      next: '1.3.0'
    })
    expect(validateVersionTransition('1.2.3', '1.2.4', 'patch', patchMetadata())).toMatchObject({
      next: '1.2.4'
    })
  })

  it('rejects a non-increasing version', () => {
    expectCode(
      () => validateVersionTransition('1.2.3', '1.2.3', 'patch', patchMetadata()),
      'VERSION_TRANSITION_INVALID'
    )
  })
})

describe('tag metadata parsing', () => {
  it('parses key/value lines and ignores prose', () => {
    const metadata = parseTagMetadata(
      [
        'InstaDownloader v0.8.0',
        '',
        'Release-Type: minor',
        'Milestone: M1: first milestone',
        'Release-Rationale: Adds: a user-visible workflow',
        'Migration-Notes: none',
        'A prose line without a structured key'
      ].join('\n')
    )
    expect(metadata).toEqual({
      'Release-Type': 'minor',
      Milestone: 'M1: first milestone',
      'Release-Rationale': 'Adds: a user-visible workflow',
      'Migration-Notes': 'none'
    })
  })

  it('trims values and ignores blank lines', () => {
    expect(parseTagMetadata('Release-Type:   patch   \n\n')).toEqual({ 'Release-Type': 'patch' })
  })

  it('rejects duplicate keys', () => {
    expectCode(
      () => parseTagMetadata('Release-Type: patch\nRelease-Type: minor\n'),
      'TAG_METADATA_DUPLICATE'
    )
  })

  it('rejects non-string messages', () => {
    expectCode(() => parseTagMetadata(null), 'TAG_METADATA_INVALID')
  })

  it('requires a non-empty Release-Type', () => {
    expectCode(() => validateTagMetadata({}, 'patch', parseStableVersion('0.7.0'), parseStableVersion('0.7.1')), 'TAG_METADATA_MISSING')
    expectCode(
      () =>
        validateTagMetadata(
          { 'Release-Type': '  ' },
          'patch',
          parseStableVersion('0.7.0'),
          parseStableVersion('0.7.1')
        ),
      'TAG_METADATA_MISSING'
    )
  })
})

describe('tag names and formatting', () => {
  it('parses only v-prefixed stable tags', () => {
    expect(parseTagVersion('v0.7.1')).toMatchObject({ version: '0.7.1', tag: 'v0.7.1' })
    expectCode(() => parseTagVersion('0.7.1'), 'TAG_FORMAT_INVALID')
    expectCode(() => parseTagVersion('v0.7.1-rc.1'), 'SEMVER_INVALID')
    expectCode(() => parseTagVersion(''), 'TAG_FORMAT_INVALID')
  })

  it('formats a stable version with the configured prefix', () => {
    expect(formatTag('0.7.1')).toBe('v0.7.1')
    expect(formatTag(parseStableVersion('1.0.0'))).toBe('v1.0.0')
  })
})

describe('manifest consistency', () => {
  const packageJson = { version: '0.7.1' }
  const packageLock = {
    version: '0.7.1',
    lockfileVersion: 3,
    packages: { '': { version: '0.7.1' } }
  }

  it('accepts three matching versions', () => {
    expect(validateManifestVersions(packageJson, packageLock)).toBe('0.7.1')
  })

  it('rejects mismatched package and lock versions', () => {
    expectCode(
      () => validateManifestVersions({ version: '0.7.1' }, { ...packageLock, version: '0.7.2' }),
      'MANIFEST_VERSION_MISMATCH'
    )
    expectCode(
      () =>
        validateManifestVersions(
          { version: '0.7.1' },
          { ...packageLock, packages: { '': { version: '0.7.2' } } }
        ),
      'MANIFEST_VERSION_MISMATCH'
    )
  })

  it('requires the lockfile root package', () => {
    expectCode(
      () => validateManifestVersions({ version: '0.7.1' }, { version: '0.7.1', packages: {} }),
      'MANIFEST_LOCK_ROOT_MISSING'
    )
    expectCode(
      () => validateManifestVersions({ version: '0.7.1' }, { version: '0.7.1', packages: { '': null } }),
      'MANIFEST_INVALID'
    )
  })

  it('rejects invalid manifest versions and non-object inputs', () => {
    expectCode(
      () => validateManifestVersions({ version: 'v0.7.1' }, packageLock),
      'SEMVER_INVALID'
    )
    expectCode(() => validateManifestVersions(null, packageLock), 'MANIFEST_INVALID')
    expectCode(() => validateManifestVersions(packageJson, null), 'MANIFEST_INVALID')
  })
})

describe('Electron Builder version source', () => {
  it('accepts dynamic ${version} references', () => {
    expect(validateBuilderVersionReference('output: release/${version}\n')).toBe(true)
    expect(validateBuilderVersionReference('artifactName: App-${version}.${ext}\n')).toBe(true)
  })

  it('rejects a missing dynamic reference', () => {
    expectCode(
      () => validateBuilderVersionReference('appId: com.example.app\n'),
      'BUILDER_VERSION_MISSING'
    )
  })

  it('rejects a hardcoded version field', () => {
    expectCode(
      () =>
        validateBuilderVersionReference('output: release/${version}\nversion: 0.7.0\n'),
      'BUILDER_VERSION_HARDCODED'
    )
  })
})
