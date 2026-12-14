import { app, BrowserWindow, nativeTheme, Notification, safeStorage, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from './db/database'
import { Repos } from './db/repos'
import { HistoricalRepos } from './db/historical-repos'
import { WorkerManager } from './services/worker-manager'
import { SettingsService } from './services/settings'
import { TaskManager } from './services/queue'
import { netTransport } from './services/net-transport'
import { HistoricalSecrets } from './services/historical-secrets'
import { HistoricalSourceRegistry } from './services/historical-discovery/source-registry'
import { MediaVerifier } from './services/historical-discovery/media-verifier'
import { HistoricalDiscoveryService } from './services/historical-discovery/service'
import { registerIpc } from './ipc'
import {
  registerImageScheme,
  serveImageCache,
  setLocalFilePolicy
} from './services/image-cache'
import { resolveAllowedDownloadPath } from './services/file-access'
import { installNavigationGuard } from './services/navigation-policy'
import { createElectronUpdateService } from './services/electron-updater-adapter'
import { themeColorsFor } from '@shared/theme'
import { UPDATE_CHANNELS } from '@shared/update'
import { uiLocale } from './services/ui-locale'

/**
 * 主进程入口：窗口生命周期 + 服务装配（docs/02、03）。
 * 单实例锁；渲染进程沙箱化；所有服务仅存在于主进程。
 */

process.env.APP_ROOT = join(__dirname, '../..')

// 图片本地缓存协议必须在 app ready 之前注册
registerImageScheme()

const isDev = !app.isPackaged

// Windows 的系统通知与任务栏按 AppUserModelId 归属应用身份；不设置时
// 通知挂在 Electron 默认身份下，图标显示为 electron.exe 的默认原子图标
// （实机 E2E 下载完成通知实测复现）。打包版必须与 electron-builder.yml
// 的 appId 一致 —— NSIS 写入开始菜单快捷方式的 AUMID 由此匹配，通知
// 才会使用应用图标；开发态没有安装快捷方式，通知图标由 Notification
// 的 icon 选项显式提供。
app.setAppUserModelId(app.isPackaged ? 'com.instadownloader.app' : process.execPath)

// macOS 开发态的 dock 图标（打包版由 app bundle 自动提供）
if (process.platform === 'darwin' && !app.isPackaged) {
  const dockIcon = join(process.env.APP_ROOT ?? __dirname, 'build/icon.png')
  if (existsSync(dockIcon)) app.dock?.setIcon(dockIcon)
}

let win: BrowserWindow | null = null

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  void bootstrap()
}

async function bootstrap(): Promise<void> {
  const db = openDatabase(join(app.getPath('userData'), 'instadown.db'))
  const repos = new Repos(db)
  const historicalRepos = new HistoricalRepos(db)
  const worker = new WorkerManager()
  const settings = new SettingsService(repos)
  // file:open / file:reveal / instadown-file 共用同一套真实路径白名单
  setLocalFilePolicy((p) =>
    resolveAllowedDownloadPath(p, settings.get().downloadDir, (historyPath) =>
      repos.hasHistoryPath(historyPath)
    )
  )
  // 下载完成通知：由主进程直接创建（渲染层没有、也不需要这个通道；
  // 通知文案的语言取自 ui-locale，跟随渲染层选择）
  const tasks = new TaskManager(repos, netTransport, () => {}, () => Date.now(), (filename, destPath) => {
    if (!Notification.isSupported()) return
    const notif = new Notification({
      title: uiLocale() === 'zh-CN' ? '下载完成' : 'Download complete',
      body: filename,
      // 开发态没有 AUMID 快捷方式提供图标，显式指定应用图标；
      // 打包版的图标由 AUMID（appId 匹配安装快捷方式）解析
      ...(app.isPackaged ? {} : { icon: join(process.env.APP_ROOT ?? __dirname, 'build/icon.ico') })
    })
    notif.on('click', () => {
      if (destPath) shell.showItemInFolder(destPath)
    })
    notif.show()
  })

  // 历史公开内容发现：独立服务与独立密钥文件；不读写 Instagram 会话。
  const historicalSecrets = new HistoricalSecrets({
    filePath: join(app.getPath('userData'), 'historical-secrets.bin'),
    cipher: {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (data) => safeStorage.decryptString(data)
    },
    envKey: process.env.BRAVE_SEARCH_API_KEY ?? null
  })
  const historicalRegistry = new HistoricalSourceRegistry({
    searchApiKey: () => historicalSecrets.getBraveKey()
  })
  const historical = new HistoricalDiscoveryService({
    repos: historicalRepos,
    registry: historicalRegistry,
    mediaVerifier: new MediaVerifier({
      // 与来源适配器共享同一个 host 协调器：Wayback/Brave/目录站与
      // 媒体核验不会在并发 Run 下同时突破 host 间隔。
      coordinator: historicalRegistry.coordinator
    }),
    tasks,
    getDownloadDir: () => settings.get().downloadDir
  })
  historical.init()
  // 重启恢复的历史任务保持“无 Instagram Referer + 同 host 重定向白名单”
  tasks.setHistoricalTaskLookup((taskId) => historicalRepos.getAssetByTaskId(taskId) != null)

  // 应用内更新：状态机在主进程，渲染层只收状态与触发显式动作。
  // 自动检查由渲染层首屏就绪后通过 update:rendererReady 启动。
  const updater = createElectronUpdateService({
    onState: (state) => {
      if (win && !win.isDestroyed()) win.webContents.send(UPDATE_CHANNELS.state, state)
    }
  })

  registerIpc({
    win: () => win,
    worker,
    repos,
    settings,
    tasks,
    historical,
    historicalSecrets,
    updater
  })

  worker.on('ready', () => win?.webContents.send('worker:status', 'ready'))
  worker.on('down', () => win?.webContents.send('worker:status', 'down'))
  worker.on('log', (_level: string, message: string) => {
    if (isDev) console.log(`[worker] ${message}`)
  })

  app.whenReady().then(async () => {
    serveImageCache()
    createWindow(settings)

    // 服务延迟启动：不阻塞首帧
    setTimeout(() => {
      tasks.concurrency = settings.get().concurrency
      tasks.restore()
      worker
        .start()
        .then(() => worker.setSession(settings.getSession()))
        .catch((e) => {
          console.error('[main] worker start failed:', (e as Error).message)
          win?.webContents.send('worker:status', 'down')
        })
    }, 50)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(settings)
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // 优雅退出：等 worker 子进程真正结束后再退出进程。
  // 此前 fire-and-forget 的 stop() 与进程退出竞态，Windows 下可能
  // 遗留孤儿 python 进程。
  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting) return
    quitting = true
    e.preventDefault()
    // 进行中的发现运行落为 PARTIAL，不伪装完成
    historical.shutdown()
    void worker.stop().finally(() => app.quit())
  })
}

/** 按设置解析初始主题（避免深色偏好下启动瞬间白闪，或反之）。
 *  themeSource 与配色同源解析：'system' 交给系统，light/dark 钉死 ——
 *  Windows 的窗口控制按钮（WCO）深浅色由 nativeTheme 驱动，只设
 *  titleBarOverlay 颜色会出现"渲染层已黑、控制区仍白"的不同步。 */
function initialThemeColors(settings: SettingsService): { bg: string; symbol: string } {
  const theme = settings.get().theme
  nativeTheme.themeSource = theme === 'dark' || theme === 'light' ? theme : 'system'
  return themeColorsFor(nativeTheme.shouldUseDarkColors)
}

function createWindow(settings: SettingsService): void {
  const colors = initialThemeColors(settings)
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: colors.bg,
    autoHideMenuBar: true,
    // 开发/免安装运行时的任务栏图标（打包后由 electron-builder 嵌入）
    icon: join(process.env.APP_ROOT ?? __dirname, 'build/icon.ico'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    titleBarOverlay:
      process.platform === 'win32'
        ? { color: colors.bg, symbolColor: colors.symbol, height: 40 }
        : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  win.on('ready-to-show', () => win?.show())
  win.on('closed', () => (win = null))

  // 外链走系统浏览器；仅放行 http(s)，其余协议（file:/smb:/自定义协议）直接拒绝
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 主窗口只允许应用自身页面：远程导航会让远端页面继承 preload 暴露面。
  // will-redirect 覆盖服务端 3xx，will-navigate 覆盖脚本/链接主动导航。
  installNavigationGuard(
    {
      getURL: () => win?.webContents.getURL() ?? '',
      onNavigate: (listener) => win?.webContents.on('will-navigate', listener),
      onRedirect: (listener) => win?.webContents.on('will-redirect', listener)
    },
    isDev ? process.env.ELECTRON_RENDERER_URL : null
  )

  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}
