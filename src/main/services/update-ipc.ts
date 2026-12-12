/**
 * 更新 IPC 注册（纯函数，便于用假 handle/假服务做单元测试）。
 *
 * 通道名来自 shared/update 的常量；渲染层只能读状态或触发显式动作，
 * 不接受任何来自渲染层的参数（避免把 URL/版本/路径注入更新流程）。
 */

import { UPDATE_CHANNELS, type UpdateState } from '@shared/update'
import type { UpdateService } from './update-service'

export type IpcHandle = (channel: string, fn: (...args: never[]) => unknown) => void

export interface UpdateIpcTarget {
  getState(): UpdateState
  check(source?: 'manual'): UpdateState
  download(): UpdateState
  install(): UpdateState
  rendererReady(): UpdateState
}

export function registerUpdateIpc(handle: IpcHandle, updater: UpdateIpcTarget): void {
  // 所有通道都不接收渲染层参数：状态与动作只能由主进程决定

  handle(UPDATE_CHANNELS.getState, () => updater.getState())
  handle(UPDATE_CHANNELS.check, () => updater.check('manual'))
  handle(UPDATE_CHANNELS.download, () => updater.download())
  handle(UPDATE_CHANNELS.install, () => updater.install())
  handle(UPDATE_CHANNELS.rendererReady, () => updater.rendererReady())
}

/** 便于测试与主进程装配时做类型约束 */
export type UpdateServiceLike = Pick<
  UpdateService,
  'getState' | 'check' | 'download' | 'install' | 'rendererReady'
>
