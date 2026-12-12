import { describe, expect, it } from 'vitest'
import {
  UPDATE_CHANNELS,
  type UpdateState
} from '@shared/update'
import { registerUpdateIpc, type UpdateIpcTarget } from '../../src/main/services/update-ipc'
import { createUpdateApi, type UpdateIpcRenderer } from '../../src/preload/update-api'

function sampleState(): UpdateState {
  return {
    phase: 'available',
    currentVersion: '0.6.0',
    latestVersion: '0.7.0',
    releaseName: '0.7.0',
    releaseNotes: null,
    releaseDate: null,
    progress: null,
    transferred: null,
    total: null,
    bytesPerSecond: null,
    error: null,
    errorCode: null,
    source: 'manual',
    supported: true,
    unsupportedReason: null,
    manualUrl: 'https://github.com/Aswellle/InstaDownloader/releases/latest'
  }
}

describe('更新 IPC 注册', () => {
  it('只注册固定通道，且动作显式', () => {
    const state = sampleState()
    const calls: string[] = []
    const updater: UpdateIpcTarget = {
      getState: () => {
        calls.push('getState')
        return state
      },
      check: (source) => {
        calls.push(`check:${source ?? 'none'}`)
        return state
      },
      download: () => {
        calls.push('download')
        return state
      },
      install: () => {
        calls.push('install')
        return state
      },
      rendererReady: () => {
        calls.push('rendererReady')
        return state
      }
    }

    const handlers = new Map<string, (...args: never[]) => unknown>()
    registerUpdateIpc((channel, fn) => handlers.set(channel, fn), updater)

    expect(new Set(handlers.keys())).toEqual(
      new Set([
        UPDATE_CHANNELS.getState,
        UPDATE_CHANNELS.check,
        UPDATE_CHANNELS.download,
        UPDATE_CHANNELS.install,
        UPDATE_CHANNELS.rendererReady
      ])
    )
    expect(handlers.has(UPDATE_CHANNELS.state)).toBe(false)

    expect(handlers.get(UPDATE_CHANNELS.getState)!()).toBe(state)
    expect(handlers.get(UPDATE_CHANNELS.check)!()).toBe(state)
    expect(handlers.get(UPDATE_CHANNELS.download)!()).toBe(state)
    expect(handlers.get(UPDATE_CHANNELS.install)!()).toBe(state)
    expect(handlers.get(UPDATE_CHANNELS.rendererReady)!()).toBe(state)
    expect(calls).toEqual([
      'getState',
      'check:manual',
      'download',
      'install',
      'rendererReady'
    ])
  })
})

class FakeIpc implements UpdateIpcRenderer {
  calls: Array<{ channel: string; args: unknown[] }> = []
  listeners = new Map<string, Array<(event: unknown, ...args: unknown[]) => void>>()
  response: UpdateState

  constructor(response: UpdateState) {
    this.response = response
  }

  invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    this.calls.push({ channel, args })
    return Promise.resolve(this.response)
  }

  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown {
    const list = this.listeners.get(channel) ?? []
    list.push(listener)
    this.listeners.set(channel, list)
    return this
  }

  removeListener(channel: string, listener: (...args: never[]) => void): unknown {
    const list = this.listeners.get(channel) ?? []
    this.listeners.set(
      channel,
      list.filter((entry) => entry !== listener)
    )
    return this
  }

  emit(channel: string, ...args: [unknown, unknown]): void {
    for (const listener of this.listeners.get(channel) ?? []) listener(...args)
  }
}

describe('preload 更新 API', () => {
  it('每个方法只走固定通道', async () => {
    const state = sampleState()
    const ipc = new FakeIpc(state)
    const api = createUpdateApi(ipc)

    await expect(api.getState()).resolves.toBe(state)
    await expect(api.check()).resolves.toBe(state)
    await expect(api.download()).resolves.toBe(state)
    await expect(api.install()).resolves.toBe(state)
    await expect(api.ready()).resolves.toBe(state)

    expect(ipc.calls.map((call) => call.channel)).toEqual([
      UPDATE_CHANNELS.getState,
      UPDATE_CHANNELS.check,
      UPDATE_CHANNELS.download,
      UPDATE_CHANNELS.install,
      UPDATE_CHANNELS.rendererReady
    ])
    expect(ipc.calls.every((call) => call.args.length === 0)).toBe(true)
  })

  it('onState 解绑后不再回调', () => {
    const state = sampleState()
    const ipc = new FakeIpc(state)
    const api = createUpdateApi(ipc)
    const received: UpdateState[] = []

    const off = api.onState((next) => received.push(next))
    expect(ipc.listeners.get(UPDATE_CHANNELS.state)).toHaveLength(1)

    ipc.emit(UPDATE_CHANNELS.state, { fake: true }, state)
    expect(received).toEqual([state])

    off()
    expect(ipc.listeners.get(UPDATE_CHANNELS.state)).toHaveLength(0)
    ipc.emit(UPDATE_CHANNELS.state, { fake: true }, state)
    expect(received).toEqual([state])
  })
})
