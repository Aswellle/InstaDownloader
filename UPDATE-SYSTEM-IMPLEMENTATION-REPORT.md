# 应用内更新系统实施报告

日期：2026-12-12  
仓库：`D:\AI\InstaDownloader\InsDown`  
当前版本：`0.6.0`  
结论：**PASS WITH KNOWN ISSUES**（本地实现、测试、构建、Windows 安装包与真实下载链路通过；签名发布、macOS/Linux 实机安装与正式 GitHub Release 尚未执行）

---

## A. 目标与验收范围

本次任务要求交付一套**可实际运行**的 GitHub Releases 应用内更新系统，而不是方案、伪代码或仅检查版本的 API。验收链路为：

1. 启动后自动检查（每次启动最多一次，不阻塞首屏）；
2. 发现新版本后显示横幅；
3. 用户点击后下载真实安装包并显示进度；
4. 下载完成后由用户确认重启安装；
5. 失败/超时/校验错误可恢复，不破坏现有下载与业务数据；
6. 覆盖 Windows NSIS、macOS DMG + ZIP、Linux AppImage 的构建与发布配置；
7. 提供单元/集成测试、构建与打包验证，并如实记录未覆盖项。

本次未修改 Instagram 解析、下载队列、SQLite 业务表结构或 Python Worker 协议；更新状态与业务数据隔离。

---

## B. 仓库审计结论（实施前）

- 仓库已有 `electron-builder` GitHub publish 配置、`latest*.yml` 与 `.blockmap` 产物，但**没有任何更新客户端**：
  - 未安装 `electron-updater`；
  - 主进程、preload、renderer 均无更新 IPC/UI；
  - 打包产物没有 `app-update.yml`；
  - macOS 只有 DMG，没有 electron-updater 需要的 ZIP；
  - `package.json` 与 `src/shared/repo.ts` 仍指向旧仓库 `Aswellle/InstaDown`。
- 现有安全边界良好：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；preload 只暴露白名单 API。
- 现有测试为 Node 环境（`vitest.config.ts` 的 `environment: 'node'`），没有 jsdom/testing-library，因此 UI 组件级测试采用**纯函数 + 真实打包应用 CDP 验收**，不引入新的测试依赖。

---

## C. 总体设计

```
Renderer (Zustand update store + UpdateBanner + Settings)
    ⇅ window.instadown.update（仅固定方法）
Preload (createUpdateApi，固定通道)
    ⇅ IPC
Main (UpdateService 状态机)
    ⇅ UpdaterAdapter
electron-updater autoUpdater（GitHub provider）
```

设计要点：

- **主进程是唯一更新权威**：渲染层不能接触 `autoUpdater`、GitHub API、安装器路径或任意 IPC。
- **显式用户动作**：`autoDownload=false`、`autoInstallOnAppQuit=false`；检查、下载、安装分离。
- **状态机单一来源**：`idle / checking / up-to-date / available / downloading / downloaded / installing / error / unsupported`。
- **可测试适配层**：`UpdaterAdapter` 窄接口把 electron-updater 隔离在 Electron 适配文件内，Node 测试可注入假实现。
- **失败可恢复**：检查超时、下载无进度、校验失败、安装器启动失败均有明确错误码与重试路径。
- **不支持环境降级**：开发模式、`win-unpacked`/`linux-unpacked`/`mac-*` 解包目录、portable、Linux 非 AppImage 均不触发真实更新，设置页给出手动下载入口。

---

## D. 代码改动清单

### 共享契约

- 新增 `src/shared/update.ts`
  - `UpdatePhase`、`UpdateSource`、`UpdateErrorCode`、`UpdateUnsupportedReason`、`UpdateState`、`UpdateRuntime`；
  - `parseVersion` / `normalizeVersion` / `compareVersions` / `isNewerVersion`：支持 `v` 前缀、预发布版本、build metadata 忽略、非法版本拒绝；
  - `getUpdateSupport`：按 `isPackaged`、平台、`APPIMAGE`、`PORTABLE_EXECUTABLE_FILE`、解包路径判定；
  - `readDismissedVersion` / `writeDismissedVersion` / `isUpdateBannerVisible`：按版本号记忆忽略；
  - `normalizeReleaseNotes`：字符串/数组兼容、控制字符清理、4000 字上限；
  - `UPDATE_CHANNELS`、`UPDATE_MANUAL_URL`、`UPDATE_DISMISS_STORAGE_KEY`。
- `src/shared/repo.ts`：仓库地址更新为 `https://github.com/Aswellle/InstaDownloader`。

### 主进程

- 新增 `src/main/services/update-service.ts`
  - 状态机、事件订阅、自动检查去重、检查超时（默认 20s）、下载无进度超时（默认 90s）、安装看门狗（默认 30s）；
  - 自动检查在渲染层 `rendererReady()` 后延迟 1.5s，每次启动最多一次；
  - 手动检查/下载/安装并发守卫；
  - `downloadUpdate(CancellationToken)` 支持超时取消；
  - 错误分类：`check-failed`、`check-timeout`、`download-failed`、`install-failed`、`invalid-version`；
  - 状态回调异常被隔离，不破坏状态机。
- 新增 `src/main/services/electron-updater-adapter.ts`
  - 从 Electron 运行时构造 `UpdateRuntime`；
  - 注入单例 `autoUpdater`，并设置 `disableWebInstaller=true`，避免 NSIS web installer 在线 stub 绕过完整安装包的校验；
  - 配置 `autoDownload=false`、`autoInstallOnAppQuit=false`、`allowPrerelease=false`、`allowDowngrade=false`、logger。
- 新增 `src/main/services/update-ipc.ts`
  - 固定注册 `update:getState`、`update:check`、`update:download`、`update:install`、`update:rendererReady`；
  - 所有通道不接受渲染层参数。
- `src/main/ipc.ts`：`IpcDeps` 增加 `updater`，调用 `registerUpdateIpc`。
- `src/main/index.ts`：装配更新服务，状态变化通过 `update:state` 发送给窗口；保留原有 `before-quit` 的 worker 优雅退出。

### Preload

- 新增 `src/preload/update-api.ts`：`createUpdateApi` 只暴露 `getState/check/download/install/ready/onState`，`onState` 返回解绑函数。
- `src/preload/index.ts`：注入 `update` API。
- `src/preload/index.d.ts`：补充 `UpdateState` 与 `update` 类型。

### 渲染层

- 新增 `src/renderer/src/stores/update.ts`：状态、忽略版本、会话隐藏、检查/下载/安装动作。
- 新增 `src/renderer/src/components/UpdateBanner.tsx`：
  - `available`：版本、当前版本、更新说明、稍后/立即更新/关闭；
  - `downloading`：进度条、百分比、速度/总大小、后台进行；
  - `downloaded`：安装提示、稍后/重启并安装；
  - `installing`：安装中状态；
  - `error`：错误类别、手动下载、重试；
  - 安装前使用现有 `ConfirmDialog` 二次确认。
- `src/renderer/src/App.tsx`：订阅更新状态、首屏 `ready()`、挂载横幅。
- `src/renderer/src/components/SettingsDialog.tsx`：关于区新增手动检查、发现新版本直接下载、不支持原因与手动下载入口。
- `src/renderer/src/i18n/zh-CN.ts` / `en.ts`：新增 `update.*` 文案，保持双语言键一致。

### 构建与发布

- `package.json`
  - 新增 `electron-updater@^6.8.11`、`builder-util-runtime@^9.7.1`；
  - repository/homepage/bugs 更新为 `Aswellle/InstaDownloader`。
- `electron-builder.yml`
  - GitHub publish 显式 `owner: Aswellle`、`repo: InstaDownloader`；
  - macOS 增加 `zip` target（electron-updater 的 macOS 更新包），保留 DMG 作为手动安装入口。
- `.github/workflows/release.yml`
  - 构建/发布权限分离保留；
  - 上传与发布增加 `*.zip`；
  - Release 资产校验增加 `\.zip$`。
- `README.md` / `README_EN.md` / `AGENTS.md`：仓库 URL 与 clone 目录更新为 `InstaDownloader`。

---

## E. 安全设计

- 渲染层无 Node/Electron API；`window.instadown.update` 只有固定方法，不暴露通用 `invoke`。
- 更新 IPC 不接受 URL、路径、版本等渲染层参数，避免注入下载源或安装器路径。
- 更新源由打包内的 `app-update.yml` 固定为 GitHub Releases；`owner/repo` 显式写入，避免 fork/镜像构建写错地址。
- `contextIsolation`、`sandbox`、`nodeIntegration: false`、`webSecurity` 全部保持原状。
- Release notes 以纯文本渲染（React 转义），并清理控制字符、限制长度。
- 更新流程不接触 Instagram Cookie、会话、下载历史或业务 SQLite 数据；更新状态不落业务库，忽略版本仅写渲染层 `localStorage`。
- 下载校验依赖 electron-updater 的 SHA-512 校验；当前 Windows 构建未配置代码签名，无法提供 Authenticode 信任链（见已知问题）。

---

## F. 可靠性与状态恢复

| 场景 | 行为 |
| --- | --- |
| 启动自动检查 | 首屏就绪后 1.5s 触发，每次启动最多一次；StrictMode/刷新不会重复 |
| 检查挂起 | 20s 超时进入 `error/check-timeout`，可重试 |
| 检查失败/限流/DNS | 进入 `error/check-failed`，保留手动下载入口 |
| 无新版本 | `up-to-date`，不显示横幅 |
| 版本号非法 | `error/invalid-version`，不下载 |
| 下载失败/磁盘不足/校验失败 | 磁盘/校验/明确 4xx 直接 `error/download-failed`，保留版本号可手动重试 |
| 下载网络抖动/5xx/408/断流 | 自动重试 2 次（默认 2s、5s），期间保持 `downloading`；耗尽后才进入错误 |
| 下载长时间无进度 | 90s 看门狗按断流处理，可自动重试 |
| 用户取消下载 | 回到 `available` |
| 安装器启动失败 | 30s 看门狗进入 `error/install-failed`，可再次安装 |
| 不支持环境 | `unsupported` + 原因 + 手动 GitHub 下载入口 |
| 忽略当前版本 | 写入 `localStorage`，重启不再提示；下一版本重新显示 |

---

## G. UI/UX 与国际化

- 横幅位于顶栏/Worker 降级横幅之下、主内容之上，不遮挡历史/媒体库/任务坞。
- 横幅宽度由容器固定为 `w-full`，更新说明使用单行预览、超出省略；省略号后紧邻「查看更多」，不放进右侧操作按钮组，不会因某次发版的 release notes 长度改变横幅宽度。点击「查看更多」打开可滚动的完整更新内容弹窗（标题 + 右上角 × + 「我知道了」）。
- 顶栏移除 GitHub 星标快捷入口，避免与右侧语言/账号操作挤在一起；省出的宽度让 URL 输入框加宽，占位提示完整显示。星标入口仍保留在设置 → 关于。
- 使用现有语义色（`bg-app`、`surface-hover`、`text-app`、`text-muted`、`text-subtle`、`rose`、`amber`），未硬编码 `zinc-*`。
- 浅色/深色、窄窗口换行、进度条与按钮尺寸沿用现有 primitives。
- 支持键盘与焦点样式；`role="progressbar"` 提供进度语义；`aria-live="polite"` 通知状态。
- 安装二次确认框的确认按钮使用主色（`confirmVariant="primary"`），与横幅/设置页的“重启并安装”保持一致；取消后保留已下载状态。
- 中文/英文文案完整；`tests/unit/i18n-keys.test.ts` 通过。
- 全站带遮罩的弹窗/抽屉统一规则：点击遮罩不再关闭，只允许显式动作退出（右上角 ×、取消/完成/我知道了，或 Esc）。已检查并修改通用 `Dialog`、`ConfirmDialog`、历史/媒体库抽屉、全屏库帮助浮窗、媒体查看器；抽屉与媒体查看器补齐了明确的关闭按钮。
- 已在实际打包应用上完成浅色/深色、中文/英文、1180px/760px 视觉验收，截图见第 K 节。

---

## H. 构建与发布验证

已执行：

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 36 个测试文件、272 个测试全部通过 |
| `npm run test:py` | 48 个 Python 测试通过 |
| `npm run build` | 通过（main 约 258 kB、preload 6.81 kB、renderer 1.46 MB） |
| `npm run dist:dir` | 通过，生成 `release/0.6.0/win-unpacked` |
| `npx electron-builder --win nsis --publish never` | 通过，生成 `InstaDownloader-Setup-0.6.0.exe` + `.blockmap` + `latest.yml` |
| `npm audit --omit=dev` | 0 个生产依赖漏洞 |

打包产物核对：

- `release/0.6.0/win-unpacked/resources/app-update.yml`：
  - `owner: Aswellle`
  - `repo: InstaDownloader`
  - `provider: github`
  - `releaseType: release`
  - `updaterCacheDirName: instadownloader-updater`
- `release/0.6.0/latest.yml` 包含正确的版本、文件大小、SHA-512 与 releaseDate。
- `app.asar` 内已包含 `electron-updater` 与 `builder-util-runtime`。
- 安装器未签名（`no code signing certificate configured`），属于已知问题。

### 真实链路 E2E（Windows）

使用打包应用副本 + 本地 generic 更新源（`127.0.0.1:8765`）与 CDP 控制，未修改生产代码：

1. 启动后自动请求 `latest.yml`，识别 `0.6.1`；
2. 横幅显示「发现新版本 v0.6.1 / 当前 v0.6.0」；
3. 点击「立即更新」后真实下载 1 MiB 测试安装包；
4. 首次因测试源 SHA-512 配置错误触发 `download-failed`，横幅正确显示错误与重试；
5. 修正测试源后重试，下载完成并校验通过，横幅进入「v0.6.1 已下载」；
6. 点击「重启并安装」打开二次确认对话框，验证后取消（未执行测试安装器，避免覆盖环境）；
7. 关闭横幅后 `localStorage` 写入 `instadown.update.dismissedVersion=0.6.1`；重启不再显示；
8. 将测试源版本改为 `0.6.2` 后重启，横幅重新显示；
9. 设置页「检查更新」手动检查可用；
10. 直接从 `release/0.6.0/win-unpacked` 启动时，正确识别为「免安装目录运行不支持应用内更新」；
11. 使用会强制断开首次下载连接的本地源（`net::ERR_CONTENT_LENGTH_MISMATCH`）验证真实自动重试：第一次请求断开后约 2s 自动发起第二次请求，下载校验通过并进入「已下载」，服务端日志确认两次 `.exe` 请求，应用日志记录 `download failed; retry 1/2 in 2000ms`。

### 视觉验收 E2E（2026-12-12，最新构建）

在确认框主色按钮调整后重新执行 `npm run typecheck`、`npm test`、`npm run dist:dir` 与 NSIS 打包，并使用最新 `win-unpacked` 副本、本地 generic 源（`127.0.0.1:7801`）和 1.2 MiB 限速安装包完成视觉验收：

1. 启动后自动检查，中文浅色横幅显示「发现新版本 v0.6.1 / 当前 v0.6.0」与 release notes；
2. 760px 窄视口下横幅操作区换行，无横向溢出；
3. 设置 → 关于显示当前版本、立即更新与检查更新；
4. 点击「立即更新」后真实下载，截取 28% / 311 KB/s 的进度状态；
5. SHA-512 校验通过后进入「v0.6.1 已下载」；
6. 「重启并安装」打开确认框，确认按钮为主色；点击取消后横幅与已下载状态保留，未执行安装；
7. 关闭横幅仅隐藏本次会话；
8. 英文 + 深色下验证已下载横幅与 available 横幅；
9. 关闭 available 横幅后 `localStorage` 写入 `instadown.update.dismissedVersion=0.6.1`，重启应用不再显示；
10. 忽略横幅后设置页仍显示新版本并提供「Update now」，不会被永久藏死；
11. 使用 18 条超长 release notes 验证横幅固定宽度、单行省略与「查看更多」紧邻省略号；详情弹窗显示全部内容，点击遮罩不关闭，右上角 × 与「我知道了」均可关闭；
12. 设置、下载历史、媒体库、全屏库帮助浮窗逐一验证遮罩点击不关闭，显式 × 可关闭；
13. 顶栏星标入口移除后，URL 输入框加宽且占位提示完整显示；设置页星标入口保留。

截图与运行说明：`docs/dev/update-e2e/README.md`。

---

## I. 测试覆盖

新增：

- `tests/unit/update-version.test.ts`
  - SemVer 普通/预发布/build metadata/非法版本；
  - 运行环境支持判定（开发、portable、解包目录、Linux 非 AppImage、未知平台、禁用）；
  - 忽略版本持久化、存储异常降级、横幅可见性、动作可用性、release notes 清洗。
- `tests/unit/update-service.test.ts`
  - 配置关闭自动下载/静默安装/预发布/降级；
  - 自动检查一次、手动检查优先时自动检查不重复；
  - 发现新版本、同版本/旧版本、非法版本、检查失败、检查超时、并发检查去重；
  - 下载进度、下载失败、并发下载去重、取消下载、下载无进度看门狗；
  - 网络错误自动重试成功/重试耗尽/校验失败不重试/断流重试；
  - 下载错误分类（网络/5xx/408 可重试；4xx、429、校验/签名、磁盘、取消不重试）；
  - 安装调用、安装失败重试、无版本安装空操作；
  - dispose 解绑、状态回调异常隔离。
- `tests/unit/update-ipc.test.ts`
  - 固定 IPC 通道、动作映射；
  - preload API 只走固定通道、`onState` 解绑。
- 既有 i18n 键一致性测试通过。

未覆盖/未执行：

- 未在 macOS/Linux 实机执行打包与安装；
- 未执行真实 GitHub Release 的 E2E（当前仓库未发布新 tag）；
- 未执行真实安装器覆盖安装/重启（E2E 使用测试安装包，仅验证到下载完成与确认框）；
- 未做 UI 组件级 jsdom 测试（项目当前为 Node 测试环境，避免引入新测试依赖）。

---

## 已知问题与发布前建议

1. **代码签名/公证缺失**：Windows 安装器未签名，macOS 未签名/未公证。macOS 上 electron-updater 可能因签名校验失败而无法自动安装；当前会落到错误态并提供 GitHub 手动下载。发布前应配置 Windows 代码签名证书与 Apple Developer ID + notarization。
2. **未执行真实安装/重启 E2E**：需要在真实 Release 环境用真实安装包验证 `quitAndInstall`、安装器接管、重启后版本变化与数据完整性。现有单元测试验证了调用与失败恢复，但不能替代实机安装。
3. **未在 macOS/Linux 构建**：本机为 Windows；CI 已加入 macOS ZIP 与 Linux AppImage 产物/校验，但尚未实际跑通三平台矩阵。
4. **未发布 GitHub Release**：E2E 使用本地 generic 源；正式发布需先 bump `package.json` 版本、提交并推送 `v*` tag，确保 tag、package version、`latest*.yml` 三者一致。
5. **更新源网络依赖**：electron-updater 在 `github.com` 下使用 Releases 页面/Atom 源与 `releases/download/...` 直链，不走会限流的 `api.github.com`；但仍可能受 GitHub 页面/网络波动影响。网络类失败会自动重试，明确拒绝、429、校验/签名失败不会重试，手动下载兜底。未引入 token，避免在客户端分发凭据。
6. **开发/解包/portable 明确不支持自动更新**：这是有意行为，避免在非安装环境执行安装器；设置页提供手动下载入口。

---

## J. 同类问题预防（参考 LightAlbum v0.7.3）

LightAlbum v0.7.3 的发布说明记录了两类应用内更新问题：更新包下载地址经过会限流的接口，以及网络中断后只能手动重试。本项目已做以下针对性处理：

1. **下载地址不依赖 GitHub API**
   - `electron-updater` 的 GitHub provider 在 `github.com` 下通过
     `https://github.com/<owner>/<repo>/releases/latest` 与
     `https://github.com/<owner>/<repo>/releases/download/<tag>/<file>`
     获取版本与安装包；只有自定义 `host`（GitHub Enterprise）才切到 `/api/v3`。
   - `electron-builder.yml` 的 publish 配置未设置 `host`，并显式固定
     `owner: Aswellle`、`repo: InstaDownloader`；因此安装包下载走发行页直链，
     不经 `api.github.com` 的限流接口。
   - 代码注释中已标注“不要设置 host”，避免后续维护误改。

2. **网络中断自动重试**
   - 默认在 2s、5s 后各自动重试一次（`downloadRetryDelaysMs`，可配置）。
   - 自动重试仅针对网络类错误：DNS/连接重置/超时/断流、HTTP 5xx/408。
   - 以下情况**不自动重试**，避免放大问题或掩盖数据损坏：
     - HTTP 4xx（含 429 限流）——更新源明确拒绝；
     - SHA-512 校验失败、签名校验失败；
     - 磁盘满/权限/只读；
     - electron-updater 的版本/资源/配置类错误；
     - 主动取消（`CancellationError`）。
   - 重试期间保持 `downloading` 状态、重置进度并阻止重复下载；重试耗尽后才显示
     `download-failed`，用户可手动重试或前往 GitHub 下载。
   - 90s 无进度看门狗也按“断流”处理，可触发同一套自动重试。

3. **测试覆盖**
   - 新增下载错误分类单元测试与自动重试测试：网络错误重试成功、重试耗尽、
     校验失败不重试、断流重试、并发下载去重。
   - 现有 E2E 已用真实 electron-updater + 本地源验证“首次连接被强制断开 → 2s 后自动重试成功”；真实 GitHub Release 上的限流/页面波动场景仍需发布后验证。

---

## K. 视觉验收截图

完整截图与运行说明见 [`docs/dev/update-e2e/README.md`](docs/dev/update-e2e/README.md)。

| 发现新版本（中文/浅色） | 真实下载进度 |
| --- | --- |
| <img src="docs/dev/update-e2e/01-banner-available.png" width="560" alt="发现新版本" /> | <img src="docs/dev/update-e2e/03-banner-downloading.png" width="560" alt="下载进度" /> |

| 已下载 | 安装确认（主色按钮） |
| --- | --- |
| <img src="docs/dev/update-e2e/04-banner-downloaded.png" width="560" alt="已下载" /> | <img src="docs/dev/update-e2e/05-install-confirm.png" width="560" alt="安装确认" /> |

| 760px 窄视口 | 英文/深色 available |
| --- | --- |
| <img src="docs/dev/update-e2e/08-banner-available-narrow.png" width="560" alt="窄视口" /> | <img src="docs/dev/update-e2e/10-banner-available-en-dark.png" width="560" alt="英文深色" /> |

| 关闭横幅（忽略 0.6.1） | 重启后仍不打扰 |
| --- | --- |
| <img src="docs/dev/update-e2e/11-banner-dismissed-en-dark.png" width="560" alt="关闭横幅" /> | <img src="docs/dev/update-e2e/12-after-restart-no-banner-en-dark.png" width="560" alt="重启后不显示" /> |

忽略横幅只影响主动提示：设置页仍显示新版本与手动更新入口。

<img src="docs/dev/update-e2e/13-settings-about-dismissed-en-dark.png" width="720" alt="忽略后设置页仍可更新" />

超长 release notes 下横幅宽度不变，说明单行省略，「查看更多」紧邻省略号；顶栏不再放星标快捷入口，输入框加宽后占位提示完整显示：

<img src="docs/dev/update-e2e/16-topbar-wider-input-notes-link.png" width="860" alt="顶栏输入框加宽与查看更多紧邻省略号" />

> `docs/` 按 `.gitignore` 规则仅保留本机，截图是本地验收证据，不随开源仓库提交。`05-install-confirm.png` 为系统级截图（CDP 对带透明度动画的模态层可能截到未完全合成的一帧），其余为 CDP 截图。

---

## 最终结论

**PASS WITH KNOWN ISSUES**

应用内更新系统已在实际仓库中完成实现，并通过类型检查、全部 TypeScript/Python 测试、生产构建、Windows 安装包打包，以及真实打包应用的启动检查 → 横幅 → 下载 → 校验 → 已下载 → 安装确认 → 取消/会话隐藏 → 忽略持久化 → 重启验证的本地 E2E 验收；同时完成中文/英文、浅色/深色、1180px/760px 的视觉验收。剩余问题集中在**签名/公证、macOS/Linux 实机、真实 GitHub Release 与真实安装器重启**，均属于发布环境验证项，不是本地实现缺失；在这些验证完成前不应宣称三平台“完全验证通过”。
