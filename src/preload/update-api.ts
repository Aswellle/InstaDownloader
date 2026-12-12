/**
 * 更新 API 的 preload 工厂（纯函数，便于在 Node 测试中验证通道与解绑）。
 *
 * 只暴露固定方法；不向渲染层泄露 ipcRenderer、autoUpdater 或任意 invoke。
 */

import { UPDATE_CHANNELS, type UpdateState } from '../shared/update'

export interface UpdateIpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (event: unknown, ...args: any[]) => void): unknown
  removeListener(channel: string, listener: (event: unknown, ...args: any[]) => void): unknown
}

export interface UpdateApi {
  getState(): Promise<UpdateState>
  check(): Promise<UpdateState>
  download(): Promise<UpdateState>
  install(): Promise<UpdateState>
  ready(): Promise<UpdateState>
  onState(cb: (state: UpdateState) => void): () => void
}

export function createUpdateApi(ipc: UpdateIpcRenderer): UpdateApi {
  const invoke = (channel: string): Promise<UpdateState> =>
    ipc.invoke(channel).then((state) => state as UpdateState)

  return {
    getState: () => invoke(UPDATE_CHANNELS.getState),
    check: () => invoke(UPDATE_CHANNELS.check),
    download: () => invoke(UPDATE_CHANNELS.download),
    install: () => invoke(UPDATE_CHANNELS.install),
    ready: () => invoke(UPDATE_CHANNELS.rendererReady),
    onState: (cb) => {
      const listener = (_event: unknown, state: unknown): void => cb(state as UpdateState)
      ipc.on(UPDATE_CHANNELS.state, listener)
      return () => ipc.removeListener(UPDATE_CHANNELS.state, listener)
    }
  }
}
