import type {
  AppError,
  AppSettings,
  DownloadAddResult,
  HistoryRow,
  MediaItem,
  MediaRow,
  ProfileMediaPage,
  ProfileUser,
  PythonStatus,
  TaskSnapshot
} from '@shared/types'
import type {
  HistoricalCandidateDetail,
  HistoricalCandidatePage,
  HistoricalCandidateQuery,
  HistoricalEnqueueResult,
  HistoricalExportResult,
  HistoricalImportPreview,
  HistoricalImportResult,
  HistoricalResult,
  HistoricalRunView,
  HistoricalSearchKeyStatus,
  HistoricalSourceView,
  StartHistoricalDiscoveryInput
} from '@shared/historical'
import type { UpdateState } from '@shared/update'

/** window.instadown 类型声明（与 src/preload/index.ts 保持一致） */

export interface ParseResult {
  kind: 'collection'
  collection: { source: { kind: 'post' | 'story'; shortcode?: string; username?: string }; author: { username: string; full_name?: string; avatar?: string }; items: MediaItem[]; caption?: string }
}
export interface ParseProfileResult {
  kind: 'profile'
  user: ProfileUser
}
export interface ParseError {
  error: AppError
}

export interface DownloadItemInput {
  id: string
  type: 'image' | 'video'
  url: string
  thumbUrl?: string | null
  author: string
  shortcode: string
  indexNo: number
  takenAt?: number | null
  width?: number | null
  height?: number | null
  duration?: number | null
}

export interface TaskEventMsg {
  kind: 'progress' | 'status' | 'created' | 'removed'
  id: string
  progress?: number
  speed?: number
  downloaded?: number
  total?: number
  status?: TaskSnapshot['status']
  error?: string | null
  destPath?: string
}

declare global {
  interface Window {
    instadown: {
      parseUrl(url: string): Promise<ParseResult | ParseProfileResult | ParseError>
      searchUser(username: string): Promise<{ user: ProfileUser } | ParseError>
      getUserMedia(username: string, maxId?: string): Promise<ProfileMediaPage | ParseError>
      addDownload(items: DownloadItemInput[]): Promise<DownloadAddResult>
      getTasks(): Promise<TaskSnapshot[]>
      pauseTask(id: string): Promise<void>
      resumeTask(id: string): Promise<void>
      cancelTask(id: string): Promise<void>
      retryTask(id: string): Promise<void>
      removeTask(id: string): Promise<void>
      getHistory(): Promise<HistoryRow[]>
      getLibrary(author?: string): Promise<MediaRow[]>
      /** 历史公开内容发现（独立弹窗；所有网络与文件操作在主进程） */
      historical: {
        listSources(): Promise<HistoricalSourceView[]>
        startRun(input: StartHistoricalDiscoveryInput): Promise<HistoricalResult<HistoricalRunView>>
        cancelRun(runId: string): Promise<HistoricalResult<null>>
        getRun(runId: string): Promise<HistoricalResult<HistoricalRunView | null>>
        listCandidates(
          query: HistoricalCandidateQuery
        ): Promise<HistoricalResult<HistoricalCandidatePage>>
        getCandidate(
          candidateId: string
        ): Promise<HistoricalResult<HistoricalCandidateDetail | null>>
        inspectCandidate(
          candidateId: string
        ): Promise<HistoricalResult<HistoricalCandidateDetail | null>>
        enqueueAssets(assetIds: string[]): Promise<HistoricalResult<HistoricalEnqueueResult>>
        importFile(target: {
          username: string
          displayName?: string
          aliases?: string[]
        }): Promise<HistoricalResult<HistoricalImportPreview | null>>
        importText(input: {
          text: string
          username: string
          displayName?: string
          aliases?: string[]
          fileName?: string
        }): Promise<HistoricalResult<HistoricalImportPreview>>
        commitImport(token: string): Promise<HistoricalResult<HistoricalImportResult>>
        exportRun(
          runId: string,
          format: 'json' | 'csv'
        ): Promise<HistoricalResult<HistoricalExportResult | null>>
        getSearchKeyStatus(): Promise<HistoricalSearchKeyStatus>
        setSearchKey(value: string | null): Promise<HistoricalResult<HistoricalSearchKeyStatus>>
      }
      /** 批量缓存图片到本地；返回 原始URL → 本地协议URL 的映射 */
      cacheImages(urls: string[]): Promise<Record<string, string>>
      getImageCacheStats(): Promise<{ files: number; bytes: number }>
      clearImageCache(): Promise<number>
      getSettings(): Promise<AppSettings>
      setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
      chooseDirectory(): Promise<string | null>
      setSessionCookie(value: string | null): Promise<void>
      hasSessionCookie(): Promise<boolean>
      igLogin(): Promise<{ ok: boolean; hasSession?: boolean; username?: string | null; avatar?: string | null; cancelled?: boolean; reason?: 'timeout' | 'incomplete' }>
      igResetAndLogin(): Promise<{ ok: boolean; hasSession?: boolean; username?: string | null; avatar?: string | null; cancelled?: boolean; reason?: 'timeout' | 'incomplete' }>
      igLogout(): Promise<void>
      igLoginStatus(): Promise<{ persisted: boolean; partition: boolean; profile: { username: string; avatar: string } | null }>
      /** 原始主题模式（'system' 交由主进程解析，保持系统跟随不被冻结） */
      setNativeTheme(mode: 'light' | 'dark' | 'system'): Promise<void>
      /** 模态遮罩开合时同步 Windows 窗口控制按钮区的底色（联动变暗/还原） */
      setChromeDim(dim: boolean): Promise<void>
      /** 主进程权威深色值广播（themeSource 切换不触发 matchMedia change 事件） */
      onNativeTheme(cb: (dark: boolean) => void): () => void
      /** 应用版本号（设置 → 关于） */
      getAppVersion(): Promise<string>
      /** 应用内更新：状态与显式动作（下载/安装均由用户点击触发） */
      update: {
        getState(): Promise<UpdateState>
        check(): Promise<UpdateState>
        download(): Promise<UpdateState>
        install(): Promise<UpdateState>
        /** 首屏就绪，启动本次启动唯一的自动检查 */
        ready(): Promise<UpdateState>
        onState(cb: (state: UpdateState) => void): () => void
      }
      /** 渲染层语言切换时同步到主进程（系统通知/对话框文案跟随） */
      setLocale(locale: 'zh-CN' | 'en'): Promise<void>
      readClipboard(): Promise<string>
      revealFile(path: string): Promise<void>
      clearHistory(): Promise<void>
      openFile(path: string): Promise<void>
      openDownloadDir(): Promise<string | null>
      openExternal(url: string): Promise<void>
      onTaskEvent(cb: (ev: TaskEventMsg) => void): () => void
      onWorkerStatus(cb: (status: 'ready' | 'down') => void): () => void
      /** 解析服务崩溃重启耗尽后手动复活（返回复活后是否就绪） */
      reviveWorker(): Promise<boolean>
      /** Python 运行环境状态（解析失败指引 / 设置 → 关于） */
      getPythonStatus(): Promise<PythonStatus>
    }
  }
}

export {}
