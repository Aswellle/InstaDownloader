<div align="center">


<img src="build/icon-256.png" width="120" alt="InstaDownloader logo" />

# InstaDownloader

**把 Instagram 媒体完整地归档在你自己的硬盘上。**

[![Release](https://img.shields.io/github/v/release/Aswellle/InstaDownloader?label=Release&color=brightgreen&logo=github)](../../releases)
[![Downloads](https://img.shields.io/github/downloads/Aswellle/InstaDownloader/total?label=Downloads&color=0d9488&logo=github)](../../releases)
[![CI](https://github.com/Aswellle/InstaDownloader/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Aswellle/InstaDownloader/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-blue?logo=electron)](#下载)
[![License](https://img.shields.io/badge/License-MIT-8b5cf6)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-ff69b4)](#参与贡献)

*粘贴链接 → 预览多图 → 批量下载 → 永久归档。全程本地完成，无需登录。*

[下载](#下载) · [功能亮点](#功能亮点) · [工作原理](#工作原理) · [参与贡献](#参与贡献)

[简体中文](README.md) | [English](README_EN.md)

</div>

---

> [!IMPORTANT]
> **无登录优先**：公开内容一律匿名获取，你的 Instagram 账号不进入任何请求路径。
> 仅 Stories 等 IG 机制上必须由账号查看的内容才经由会话，且执行前显式提醒。
> 详见 [FAIR_USE.md](FAIR_USE.md)。

## 为什么是 InstaDownloader

Instagram 的 CDN 链接几小时就过期，收藏的帖子会随时间消失；而市面工具要么要求你交出账号 Cookie 全程携带（风控风险极高），要么只是个网页在线解析器（有隐私顾虑、无法批量）。

InstaDownloader 的答案是三个设计承诺：

| 承诺 | 做法 |
|------|------|
| 🔒 **账号安全第一** | 会话按端点分级——公开内容**绝不**携带你的 Cookie；需要账号的功能先匿名尝试、被拒才用，且执行前弹窗提醒并提供回退 |
| 📁 **本地优先** | 解析、预览、下载、管理全部在本机完成，不上传任何数据；文件按 `用户名/日期/类型` 自动归档 |
| 🖼️ **所见即所得的库** | 图片缓存到本机（CDN 过期后依然可见）；全屏媒体库支持按作者/类型/关键字检索与批量下载 |

## 功能亮点

<div align="center">
  <img src="assets/screenshots/light-grid.jpg" width="820" alt="解析结果网格" />
  <p><sub>粘贴链接即得预览网格 —— 类型角标、分辨率与拍摄日期一目了然</sub></p>
</div>

**解析与预览**
- 帖子 / Carousel 多图 / Reels / Stories / 用户主页，支持直接输入用户名
- 多图帖子完整解析（老帖 contextJSON 缺失时自动走多层回退）
- Apple Photos 式多选网格：单击选、Shift 连选、Ctrl 点选、全选

<div align="center">
  <img src="assets/screenshots/profile-search.jpg" width="820" alt="用户名直达主页归档" />
  <p><sub>输入用户名直达主页归档 —— 资料概览、作品网格与可控分页</sub></p>
</div>

**应用内闭环**（不跳系统浏览器）

<div align="center">
  <table>
    <tr>
      <td><img src="assets/screenshots/light-selection.jpg" alt="多选批量下载" /></td>
      <td><img src="assets/screenshots/light-viewer.jpg" alt="应用内查看器" /></td>
    </tr>
    <tr>
      <td align="center"><sub>Shift 连选 + 悬浮批量操作栏</sub></td>
      <td align="center"><sub>应用内查看器：翻页 / 元信息 / 一键下载</sub></td>
    </tr>
  </table>
</div>

- 图片/视频查看器：左右翻页、`Enter` 下载、悬停显示快捷键
- 下载历史直接读本地文件在应用内查看（含视频拖动进度条），不拉起系统看图器
- 主页归档分页浏览：每次"再加载 10 条"，节奏可控

**下载引擎**
- 并发 1–6 可调、断点续传（Range + `.part`）、失败自动重试（1s/4s/16s 退避）
- 暂停/恢复/取消/重试、任务持久化、重启自动恢复

**媒体管理**
- 全屏媒体库：真实缩略图网格 + 作者/类型/关键字检索 + 四种排序 + 批量下载
- 下载历史带缩略图，一眼认出每项是什么
- 头像与缩略图本地缓存（自定义 `instadown-img://` 协议），链接过期不再是占位符

<div align="center">
  <table>
    <tr>
      <td><img src="assets/screenshots/light-library.jpg" alt="全屏媒体库（浅色）" /></td>
      <td><img src="assets/screenshots/dark-library.jpg" alt="全屏媒体库（深色）" /></td>
    </tr>
    <tr>
      <td align="center"><sub>浅色主题</sub></td>
      <td align="center"><sub>深色主题</sub></td>
    </tr>
    <tr>
      <td><img src="assets/screenshots/library-filter.jpg" alt="筛选抽屉：作者与排序" /></td>
      <td><img src="assets/screenshots/library-select.jpg" alt="库内多选批量下载" /></td>
    </tr>
    <tr>
      <td align="center"><sub>筛选抽屉：按作者过滤 + 四种排序一键切换</sub></td>
      <td align="center"><sub>库内多选：Ctrl/Shift 点选，批量下载所选</sub></td>
    </tr>
    <tr>
      <td><img src="assets/screenshots/media-panel.jpg" alt="媒体库侧栏" /></td>
      <td><img src="assets/screenshots/history-panel.jpg" alt="下载历史" /></td>
    </tr>
    <tr>
      <td align="center"><sub>媒体库侧栏：按作者检索，展开全屏网格</sub></td>
      <td align="center"><sub>下载历史：缩略图 + 体积一目了然，本地文件应用内回看</sub></td>
    </tr>
  </table>
</div>

**桌面体验**
- 简体中文 / English 双语界面：右上角地球图标一键切换，默认跟随系统语言
- 浅色 / 深色 / 跟随系统三态主题（浅色默认），Windows 窗口控制按钮区同步跟随
- 剪贴板智能分类检测：帖子链接、主页链接、用户名各有差异化提示
- 破坏性操作（清空历史/缓存、退出登录）全部二次确认

**历史公开档案（独立弹窗）**
- 从 CSV / JSON / TXT 或粘贴文本导入历史帖子线索；也可查询公开搜索 API 与 Wayback
- 候选与证据分开展示：发现、归属核验、媒体可访问性、保存许可互不混淆
- 只对许可明确且文件可公开访问的资产提供下载；下载完成后才生成 SHA-256 与来源 manifest
- 第三方目录页面默认待审核；审核通过前不会自动读取或抓取媒体

## 下载

| 平台 | 获取方式 |
|------|----------|
| **Windows** | [Releases](../../releases) 下载 `InstaDownloader-Setup-x.x.x.exe`（NSIS 安装器） |
| **macOS / Linux** | [Releases](../../releases) 下载 `.dmg` / `.AppImage`，由 CI 自动构建 |

### 运行要求（普通用户）

**无需安装 Python，也无需任何开发环境。** 发行版安装包内置独立的 Python
运行时（CPython 3.12，随包分发、不写入系统），下载安装后开箱即用：

- 系统要求：Windows 10+ (x64) / macOS 12+ (Apple Silicon 或 Intel) / 主流
  Linux 发行版 (x64)
- 磁盘空间：安装包约 130–180 MB（含内置运行时），另需媒体归档空间
- 网络：仅访问 Instagram 公开端点；不连接任何第三方服务器

若解析功能提示 Python 不可用（横幅会给出指引），通常是安装包不完整或
系统 Python 版本低于 3.11 且内置运行时缺失 —— 重新下载完整发行版即可；
也可自行安装 [Python 3.11+](https://www.python.org/downloads/) 后在应用内
点击「重试」。

### 构建要求（开发者）

从源码构建才需要以下环境：

- **Node ≥ 22**（CI 使用 Node 22）
- **Python ≥ 3.11**（worker 零 pip 依赖；环境变量 `INSTADOWN_PYTHON` 可
  指定解释器）
- 打包发行版前先执行 `npm run prepare:python` 下载内置运行时（默认走
  npmmirror 镜像，回退 GitHub Releases；可用 `PB_RUNTIME_URLS` 指定镜像；
  `INSTADOWN_NO_BUNDLED_PYTHON=1` 仅限本地调试跳过）

## 快速开始

1. 打开应用，直接**粘贴** Instagram 链接（或输入用户名）——剪贴板有链接时会自动提示
2. 在网格中**选择**想要的媒体（Shift 连选最快）
3. 点击**下载所选**（或 `Ctrl+Enter`），文件自动归档到 `图片/InstaVault/{用户名}/{日期}/`
4. 左上角「媒体库」随时回看已归档内容——支持全屏网格视图

无需注册、无需登录即可使用上述全部功能。

**切换界面语言**：主窗口右上角的地球图标（语言菜单）→ 选择 简体中文 / English；
默认跟随系统语言，选择会记住，也可选「跟随系统」恢复自动。系统通知与
原生对话框的文案随界面语言一起切换。

## 工作原理

```
┌─────────────────────────────────────────────┐
│  Renderer (React 19 + Zustand + Tailwind 4)  │
│         ↕ contextBridge（最小 IPC 面）         │
│  Main (Electron 44)                          │
│   ├─ SQLite (node:sqlite, WAL)  任务/媒体/历史 │
│   ├─ 下载引擎  断点续传 · 重试 · 并发限流        │
│   └─ 图片缓存  instadown-img:// 自定义协议      │
│         ↕ JSON-RPC over stdio                 │
│  Python Worker（零第三方依赖）                  │
│   └─ 公开 embed 解析 · 多层回退 · 会话分级       │
└─────────────────────────────────────────────┘
```

- **解析路径**：公开 embed 元数据（IG 官方为嵌入场景提供）→ oEmbed → 页面渲染结果，多层回退保证成功率
- **会话分级**：公开路径绝不携带 Cookie；`media_info` 等端点先匿名、被登录墙拒绝才作为最后手段重试；Stories 显式声明使用会话
- **隐私**：所有解析与下载在本机完成，会话 Cookie 经 safeStorage 加密仅存本机

## 开发

```bash
npm install          # Electron 二进制受限时: ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
npm run dev          # 开发模式（HMR）
npm test             # Vitest 单元 + 集成测试（含真实 Python Worker 进程）
npm run test:py      # Python Worker 测试（纯标准库 unittest）
npm run typecheck    # TS 类型检查
npm run dist:dir     # 打包（目录级，验证用）
npm run dist         # 打包发布版（win nsis / mac dmg / linux AppImage）
```

要求见上方[构建要求（开发者）](#构建要求开发者)。`npm run dist` 打包时
afterPack 钩子会把 `python-runtime/` 里的内置运行时复制进安装包；缺运行时
会直接构建失败，不会产出解析不可用的残缺包。

测试覆盖：队列状态机、断点续传、URL 分类、多图回退、会话分级、selector 稳定性等；当前测试状态见顶部 CI 徽章。真实网络联调用例默认跳过，设置 `INSTADOWN_LIVE_IG=1` 后可运行。

依赖安全：GitHub Actions 已固定到提交 SHA，避免可移动 tag 带来的供应链漂移；`npm audit` 尚未纳入 CI，升级依赖前需人工检查公告与 lockfile，不在构建过程中自动执行 `audit fix`。

## 发布流程

版本规则见 [docs/VERSIONING_POLICY.md](docs/VERSIONING_POLICY.md)：`0.x` 阶段默认 **Patch First**，只有经维护者确认的产品里程碑才升级 Minor；从 `1.0.0` 起按严格 SemVer 执行。`feat` 提交本身不构成 Minor 的依据。

```bash
# 1. 在发布提交中同步 package.json 与 package-lock.json 的根版本
# 2. 运行版本清单检查
npm run version:check

# 3. 提交版本变更
git add package.json package-lock.json
git commit -m "chore(release): vX.Y.Z"

# 4. 创建带类型元数据的 Annotated Tag 并推送
git tag -a vX.Y.Z -m "InstaDownloader vX.Y.Z" -m "Release-Type: patch"
git push origin main
git push origin vX.Y.Z
```

Minor 版本还需在 Tag Message 中写入 `Milestone`、`Release-Rationale`、`Migration-Notes`；从 `0.x` 首次进入 `1.0.0` 还需 `Stable-Readiness: approved`。完整规则、字段格式和版本连续性要求见政策文档。PR 中禁止提前修改版本号，CI 会拒绝。

本机验证：`npm run dist:dir`（目录级）或 `npm run dist`（安装器）。

## Instagram 数据获取说明

仅使用公开网页端点与公开 App 头（与浏览器访问一致），不做任何鉴权绕过。
未登录受限（多数数据中心 IP 会遇到）时，应用给出明确引导：可在应用内打开
Instagram 官方登录窗口完成登录（凭据直接提交给 Instagram，本应用不接触密码），
或粘贴你自己已登录浏览器的会话 Cookie（`sessionid=…`），该值仅经加密保存在本机。

**账号安全设计**：公开内容一律匿名获取（默认不带任何会话），需要账号的功能
（Stories、私密内容）才会经由会话且执行前显式提醒——最小化账号暴露。

## 负责任使用

> 完整的项目边界与合规说明见 [FAIR_USE.md](FAIR_USE.md)。

- 仅归档**你有权访问**的内容：自己的账号、公开内容、或已获授权的内容
- **不要**用于批量抓取、监控他人、二次分发出他人内容，或任何侵犯他人
  隐私与著作权的行为
- 内置 1.5 秒请求间隔节流，请勿移除或绕过；高频访问既触发 IG 风控
  （你的账号可能被临时限制），也不符合本项目的使用意图
- 私密账号内容一律拒绝解析（应用内建限制，非可选项）

## 免责声明

1. 本项目与 Instagram / Meta Platforms 无任何关联，也未经其认可。
2. Instagram 服务条款禁止未经授权的自动化数据收集。使用本工具即表示你
   理解并自行承担由此产生的一切风险与责任，包括但不限于账号受限。
3. 本软件按"现状"提供（MIT 许可证），作者不对使用方式或 IG 平台政策
   变化导致的任何后果负责。
4. 如你代表 Instagram / Meta 认为本仓库内容存在问题，请通过 Issue 联系，
   会在 24 小时内响应处理。

## 参与贡献

欢迎 Issue 与 PR！约束见 [FAIR_USE.md](FAIR_USE.md#给贡献者的约束)：
不接受增加批量采集、绕过限流、绕过登录墙能力的改动。

```bash
git clone https://github.com/Aswellle/InstaDownloaderloader.git
cd InstaDownloader && npm install && npm run dev
```

提交前请确保 `npm test`、`npm run test:py`、`npm run typecheck` 全部通过。

如果这个项目对你有用，欢迎点一个 ⭐ Star —— 这是对独立开发者最实在的鼓励，
也能让更多需要它的人看到。


## License

[MIT](LICENSE)
