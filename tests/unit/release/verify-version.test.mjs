import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from '../../../scripts/release/verify-version.mjs'

const tempRoots = []

function makeRoot(version = '0.7.0') {
  const root = mkdtempSync(join(tmpdir(), 'insdown-verify-unit-'))
  tempRoots.push(root)
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name: 'fixture', version, private: true }, null, 2)}\n`
  )
  writeFileSync(
    join(root, 'package-lock.json'),
    `${JSON.stringify(
      {
        name: 'fixture',
        version,
        lockfileVersion: 3,
        packages: { '': { name: 'fixture', version } }
      },
      null,
      2
    )}\n`
  )
  writeFileSync(
    join(root, 'electron-builder.yml'),
    'output: release/${version}\nartifactName: Fixture-${version}.${ext}\n'
  )
  return root
}

function expectCode(callback, code) {
  try {
    callback()
  } catch (error) {
    expect(error.code).toBe(code)
    return
  }
  throw new Error(`expected error code ${code}`)
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('verify-version CLI dispatch', () => {
  it('prints usage for --help without requiring a mode', () => {
    expect(runCli(['--help'])).toMatchObject({ help: true })
  })

  it('runs working-tree mode against --root', () => {
    const root = makeRoot('0.7.0')
    expect(runCli(['--mode', 'working-tree', '--root', root])).toMatchObject({
      mode: 'working-tree',
      version: '0.7.0'
    })
  })

  it('rejects unknown modes and arguments', () => {
    expectCode(() => runCli(['--mode', 'nightly']), 'CLI_ARGUMENT_INVALID')
    expectCode(() => runCli(['--mode', 'working-tree', '--bogus']), 'CLI_ARGUMENT_INVALID')
    expectCode(() => runCli(['--mode']), 'CLI_ARGUMENT_INVALID')
    expectCode(() => runCli(['--mode', 'working-tree', '--root']), 'CLI_ARGUMENT_INVALID')
  })

  it('fails closed when a required manifest is missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'insdown-verify-empty-'))
    tempRoots.push(root)
    expectCode(() => runCli(['--mode', 'working-tree', '--root', root]), 'FILE_READ_FAILED')
  })
})
