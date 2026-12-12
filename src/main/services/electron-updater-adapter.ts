/**
 * electron-updater 适配层：把单例 autoUpdater 注入可测试的 UpdateService。
 *
 * 只有主进程会 import 该文件；渲染进程与 preload 不接触 electron-updater。
 */

import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateState, UpdateRuntime } from '@shared/update'
import { UpdateService, type UpdaterAdapter, type UpdateLogger } from './update-service'

export interface ElectronUpdateOptions {
  onState?: (state: UpdateState) => void
  logger?: UpdateLogger
  autoCheckDelayMs?: number
  checkTimeoutMs?: number
  downloadIdleTimeoutMs?: number
  downloadRetryDelaysMs?: number[]
  installWatchdogMs?: number
}

export function createElectronUpdateService(options: ElectronUpdateOptions = {}): UpdateService {
  const runtime: UpdateRuntime = {
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    appImagePath: process.env.APPIMAGE ?? null,
    execPath: process.execPath,
    portableExecutable: process.env.PORTABLE_EXECUTABLE_FILE ?? null,
    disabledByEnv: process.env.INSTADOWN_DISABLE_UPDATES === '1'
  }

  // NSIS 的 web installer 是一个在线 stub，失败路径和校验行为与完整安装包不同；
  // 强制使用 latest.yml 中的完整安装包，保证 SHA-512 校验覆盖实际安装内容。
  const adapter = autoUpdater as unknown as UpdaterAdapter & { disableWebInstaller?: boolean }
  adapter.disableWebInstaller = true

  return new UpdateService({
    runtime,
    // autoUpdater 的 EventEmitter/方法签名比服务需要的更宽，适配为窄接口
    adapter,
    onState: options.onState,
    logger: options.logger,
    autoCheckDelayMs: options.autoCheckDelayMs,
    checkTimeoutMs: options.checkTimeoutMs,
    downloadIdleTimeoutMs: options.downloadIdleTimeoutMs,
    downloadRetryDelaysMs: options.downloadRetryDelaysMs,
    installWatchdogMs: options.installWatchdogMs
  })
}
