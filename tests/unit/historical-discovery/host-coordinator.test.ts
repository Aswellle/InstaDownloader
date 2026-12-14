import { describe, expect, it } from 'vitest'
import { HostRequestCoordinator } from '../../../src/main/services/historical-discovery/host-coordinator'

/**
 * 共享 host 协调器：并发 Run 仍遵守最小间隔；排队可取消且不会卡死；
 * 429 cooldown 会被后续请求继承。
 */

function fakeClock(start = 1_000_000): {
  now: () => number
  sleep: (ms: number) => Promise<void>
  advance: (ms: number) => void
} {
  let at = start
  return {
    now: () => at,
    sleep: async (ms: number) => {
      at += ms
    },
    advance: (ms: number) => {
      at += ms
    }
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('HostRequestCoordinator', () => {
  it('同一 host 的并发请求按最小间隔串行开始', async () => {
    const clock = fakeClock()
    const coordinator = new HostRequestCoordinator({
      now: clock.now,
      sleep: clock.sleep,
      minIntervalMs: 100
    })
    const starts: number[] = []
    const task = async (): Promise<void> => {
      starts.push(clock.now())
    }
    await Promise.all([
      coordinator.run('a.example', task),
      coordinator.run('a.example', task),
      coordinator.run('a.example', task)
    ])
    expect(starts).toEqual([1_000_000, 1_000_100, 1_000_200])
  })

  it('不同 host 可以并行，但同一 host 仍串行', async () => {
    const clock = fakeClock()
    const coordinator = new HostRequestCoordinator({
      now: clock.now,
      sleep: clock.sleep,
      minIntervalMs: 100
    })
    const starts: Array<[string, number]> = []
    let releaseA!: () => void
    const aBlocked = new Promise<void>((resolve) => (releaseA = resolve))
    const a1 = coordinator.run('a.example', async () => {
      starts.push(['a1', clock.now()])
      await aBlocked
    })
    const b1 = coordinator.run('b.example', async () => {
      starts.push(['b1', clock.now()])
    })
    await tick()
    await b1
    expect(starts).toEqual([
      ['a1', 1_000_000],
      ['b1', 1_000_000]
    ])
    releaseA()
    await a1
  })

  it('取消排队任务后队列继续运行，不留下 host 锁', async () => {
    const clock = fakeClock()
    const coordinator = new HostRequestCoordinator({
      now: clock.now,
      sleep: clock.sleep,
      minIntervalMs: 0
    })
    let releaseFirst!: () => void
    const firstDone = new Promise<void>((resolve) => (releaseFirst = resolve))
    const first = coordinator.run('a.example', async () => {
      await firstDone
    })
    await tick()

    const controller = new AbortController()
    const canceled = coordinator.run('a.example', async () => {
      throw new Error('must not run')
    }, { signal: controller.signal })
    const third = coordinator.run('a.example', async () => 'third')

    controller.abort()
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' })
    releaseFirst()
    await first
    await expect(third).resolves.toBe('third')
  })

  it('429 cooldown 被后续请求继承', async () => {
    const clock = fakeClock()
    const coordinator = new HostRequestCoordinator({
      now: clock.now,
      sleep: clock.sleep,
      minIntervalMs: 0
    })
    coordinator.noteRateLimited('a.example', 5_000)
    const starts: number[] = []
    await coordinator.run('a.example', async () => {
      starts.push(clock.now())
    })
    expect(starts).toEqual([1_005_000])
  })

  it('全局并发有限，且等待槽位也可取消', async () => {
    const clock = fakeClock()
    const coordinator = new HostRequestCoordinator({
      now: clock.now,
      sleep: clock.sleep,
      minIntervalMs: 0,
      maxConcurrent: 1
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const first = coordinator.run('a.example', async () => {
      await gate
    })
    await tick()
    const controller = new AbortController()
    const canceled = coordinator.run('b.example', async () => 'never', {
      signal: controller.signal
    })
    controller.abort()
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' })
    release()
    await first
    await expect(coordinator.run('b.example', async () => 'ok')).resolves.toBe('ok')
  })
})
