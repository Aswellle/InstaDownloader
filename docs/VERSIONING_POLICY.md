# InstaDownloader 渐进式语义版本管理政策

**政策标识：** `ID-VERSION-POLICY-1`  
**适用范围：** InstaDownloader 桌面应用、安装包、Git Tag、GitHub Release、自动更新元数据及所有维护分支。  
**规范优先级：** 本文定义版本语义；`IMPLEMENTATION_SPEC.md` 定义自动化实现；若 README、旧脚本或 AI Agent 指令与本文冲突，以本文为准。

## 1. 核心原则

采用标准三段式版本格式：

```text
MAJOR.MINOR.PATCH
```

正式 Git Tag 一律使用 `v` 前缀：`vMAJOR.MINOR.PATCH`。

本项目在 `0.x.y` 阶段采用 **Patch First（Patch 优先）+ Milestone Driven（Minor 里程碑驱动）** 规则。它是项目在 SemVer 2.0.0 基础上的预稳定期发布约定，不是对 SemVer 规范的重新定义。

### 必须遵守

1. 默认优先递增 Patch，Patch 序号没有个位数或数量上限。
2. 不因 `feat`、提交数量、代码行数、开发天数或模块文件数量自动升级 Minor。
3. Minor 仅用于有明确产品里程碑、重要数据/配置迁移或需要显式提示用户的阶段性变化。
4. 正式版本号只能在准备发行时更新；普通功能开发 PR 不得顺手 bump 版本号。
5. 正式 Tag 必须唯一、不可移动，并且高于上一正式版本。
6. 每个新增正式 Tag 必须与 `package.json`、`package-lock.json` 的根项目版本一致。
7. 不得通过重写旧 Tag、删除旧 Release 或倒退版本号修补历史。
8. Agent 不得自行把 Minor 作为“版本看起来更大”的默认选择；没有明确里程碑证据时，默认 Patch。

## 2. 项目处于 0.x 阶段时的递增规则

### 2.1 Patch：日常默认选项

Patch 适用于既有产品能力范围内的渐进式交付，包括但不限于：

- Bug 修复、异常恢复、超时与重试优化；
- 现有 Instagram 解析、媒体下载、历史发现、归档、媒体库能力的扩展和完善；
- 现有界面的可用性、可访问性、性能和交互改进；
- 安全加固、日志与错误分类完善；
- 数据库查询优化、非破坏性内部重构；
- 测试、CI、构建与依赖维护，只要该次变更需要形成面向用户的正式发行。

递增方式必须是同一 `MAJOR.MINOR` 线上 `PATCH + 1`：

| 当前版本 | 下一 Patch |
|---|---|
| `0.7.0` | `0.7.1` |
| `0.7.8` | `0.7.9` |
| `0.7.9` | `0.7.10` |
| `0.7.99` | `0.7.100` |

`0.7.9 → 0.7.10` 是合法且预期的递进；绝不能因为 Patch 达到两位数而强制进入 `0.8.0`。

### 2.2 Minor：有条件的产品里程碑

在 `0.x.y` 阶段，Minor 只允许递增一级并将 Patch 归零：

```text
0.7.3 → 0.8.0
0.8.6 → 0.9.0
```

满足以下至少一项，并经维护者明确确认，才可使用 Minor：

- 新增一个有独立入口、数据边界和完整使用流程的产品级模块；
- 既有产品的信息架构或核心工作流发生明显阶段性跃迁；
- 引入重要的数据结构、配置格式或归档约定迁移，需要明确提示及迁移说明；
- 某一产品能力达到可清楚描述的阶段里程碑，值得作为单独发行节点呈现；
- 在 0.x 阶段发生了值得单独提示用户的兼容性破坏或迁移要求。

不构成 Minor 理由的事项：

- 单纯新增一个按钮、筛选器、字段、来源适配器或设置项；
- 已有模块增加一种实现路径、优化核验逻辑或补充边缘情况；
- 单纯代码量大、改动文件多、包含多个 `feat` Commit；
- 为了“版本号好看”、避免 Patch 数字太大或赶进度而升级。

每个 Minor Tag 必须在 Annotated Tag Message 中记录：

```text
Release-Type: minor
Milestone: <简短且稳定的里程碑标识>
Release-Rationale: <为什么这次构成产品里程碑；不可为空>
```

若涉及迁移，必须同时记录 `Migration-Notes: <文档路径或说明>`；没有迁移时可填写 `Migration-Notes: none`。

### 2.3 从 0.x 进入 1.0.0

`1.0.0` 代表公开稳定承诺，不是功能数量或开发时长的奖励。建议至少确认：

- 本地归档目录与文件命名约定已经稳定；
- SQLite schema 有可验证的迁移机制，升级不会静默损坏用户数据；
- 用户配置、会话和必要本地状态有明确兼容策略；
- 导入、导出及归档 Manifest 的字段和兼容边界已说明；
- 解析、下载、媒体管理等核心工作流具备稳定回归测试；
- Windows、macOS、Linux 发布链路可重复并有发行资产验证；
- 用户文档、隐私边界、限制和故障恢复路径足以支持公开稳定使用。

从任意 `0.y.z` 进入稳定版本时，首次稳定版本必须是 `1.0.0`，不得跳到 `1.1.0` 或 `2.0.0`。Tag Message 必须包含：

```text
Release-Type: major
Release-Rationale: <稳定版发布理由>
Stable-Readiness: approved
```

`Stable-Readiness: approved` 代表维护者明确批准稳定版门槛。AI Agent 只能整理证据和提出建议，不得自行批准。

## 3. 进入 1.x 后的规则

`1.0.0` 及以后严格按 SemVer 2.0.0 语义递增：

| 改动 | 递增 | 示例 |
|---|---|---|
| 向后兼容的 Bug 修复 | Patch | `1.2.3 → 1.2.4` |
| 向后兼容的新功能 | Minor | `1.2.4 → 1.3.0` |
| 破坏已有兼容性 | Major | `1.3.0 → 2.0.0` |

1.x 阶段不能继续把所有新功能都塞入 Patch。Patch First 只适用于本项目明确规定的 0.x 预稳定阶段。

## 4. Conventional Commits 不自动决定版本

项目继续使用 Conventional Commits 风格，例如：

```text
feat(historical): 增强历史来源核验
fix(worker): 修复请求超时处理
perf(library): 优化媒体库查询
refactor(db): 整理历史发现仓储层
test(renderer): 增加查看器回归测试
```

提交类型描述变更性质，不直接决定发行级别。

- `fix` 通常支持 Patch 判断，但不能替代发行审核。
- `feat` 在 0.x 阶段仍可能是 Patch；只有达到里程碑才选择 Minor。
- `perf` 可以是 Patch。
- `refactor`、`test`、`docs`、`chore` 默认不单独构成用户发行；若需要发布构建修复，则按实际影响判断。
- `BREAKING CHANGE` 在 0.x 阶段通常需要 Minor 及迁移说明；在 1.x 阶段需要 Major。

**禁止规则：** 禁止使用“只要出现 `feat:` 就 bump minor”或“只要出现 `BREAKING CHANGE` 就在 0.x 阶段 bump major”的机械规则。

## 5. 发布版本的完整性规则

### 5.1 版本号来源

应用版本的权威值为 `package.json.version`。`package-lock.json` 顶层 `version` 和 `packages[""].version` 必须完全一致。安装包版本由 electron-builder 从项目版本取得，不应维护第二套手工版本号。

### 5.2 Tag 格式

正式发行 Tag 仅接受稳定版本格式：

```text
v0.7.1
v0.7.10
v0.8.0
v1.0.0
```

正式发行工作流不接受 `-alpha`、`-beta`、`-rc`、`+build` 等预发布或构建元数据 Tag。若未来确实需要预发布，应单独设计预发布工作流，不得让它意外进入当前正式 Release 流程。

新增正式 Tag 必须是 Annotated Tag，不得使用 Lightweight Tag。

### 5.3 Tag Message

每一个新正式 Tag 都必须声明发行类型：

```text
Release-Type: patch
```

或 `minor` / `major`。Minor 和 Major 还必须包含本政策要求的里程碑/理由/稳定版审批字段。脚本必须拒绝重复、缺失或冲突的字段。

示例：

```bash
git tag -a v0.7.1 \
  -m "InstaDownloader v0.7.1" \
  -m "Release-Type: patch"
```

```bash
git tag -a v0.8.0 \
  -m "InstaDownloader v0.8.0" \
  -m "Release-Type: minor" \
  -m "Milestone: historical-archive-workflow" \
  -m "Release-Rationale: 完成独立的历史归档工作流并形成完整产品闭环。" \
  -m "Migration-Notes: docs/migrations/0.8.md"
```

```bash
git tag -a v1.0.0 \
  -m "InstaDownloader v1.0.0" \
  -m "Release-Type: major" \
  -m "Release-Rationale: 核心归档、数据迁移和跨平台发行达到稳定版门槛。" \
  -m "Stable-Readiness: approved"
```

Tag Message 是发布审计记录，不是自动升级决策器。它只能在维护者确认版本级别后创建。

### 5.4 连续性与不可变性

- 新版本必须严格高于上一个有效正式版本。
- Patch 必须恰好 `+1`；Minor 必须恰好 `+1` 且 Patch 为 `0`；Major 必须恰好 `+1` 且 Minor、Patch 为 `0`。
- 0.x 到 1.x 只允许首次稳定版本 `1.0.0`。
- 不允许跳过 Patch / Minor / Major 序号。
- 上一个有效正式 Tag 必须是新 Tag 目标 Commit 的祖先；本项目不维护并行发布主线。
- 不允许版本倒退、重复版本、用同一个版本名发布不同内容。
- 已发布 Tag 不得删除、强制移动或重新指向其他 Commit；需要修复时发布下一个版本。

政策启用基线默认设为当前已知正式 Tag `v0.7.0`。实施前 Agent 必须核实该 Tag 确实存在且对应正式 Release；若仓库当前历史已改变，应根据实际正式 Release 重新确认 `policyStartTag`，不得自行猜测或重写历史。

## 6. 发行节奏与分支约定

- 日常开发 PR：不修改 `package.json.version` 或 `package-lock.json` 的项目根版本。
- PR 合并后：保持当前正式版本号不变，允许多个功能提交累积。
- 准备发行时：先回顾自上一正式 Tag 以来的全部改动，记录版本决策及 Release Notes。
- 确认 Patch / Minor / Major 后：更新版本文件，创建一个独立的 `chore(release): vX.Y.Z` Commit，再创建对应 Annotated Tag。
- 推送 Tag：触发正式三平台构建与 GitHub Release。
- `workflow_dispatch`：仅用于手动构建/诊断，不得创建正式 Release。

## 7. 版本决策的默认算法

AI Agent 或维护者必须按以下顺序判断：

1. 这次是否需要面向用户正式发行？如果只是文档、测试或内部维护且无需发行，则不创建版本。
2. 是否存在重要兼容性破坏、数据迁移或完整产品里程碑？如果没有，默认 Patch。
3. 若属于 0.x：Patch 继续当前 Minor 线；满足明确里程碑并经维护者批准才用 Minor。
4. 若进入 1.0.0：必须满足稳定版清单并获得明确批准。
5. 若已在 1.x：向后兼容功能用 Minor，兼容 Bug 修复用 Patch，破坏兼容用 Major。
6. 运行自动校验；校验结果不得通过跳过检查、修改历史 Tag 或人工强制覆盖来规避。

不确定时不得擅自升级 Minor / Major。默认建议 Patch，并在发行说明中说明判断依据；若是否属于产品里程碑无法明确判断，应停止创建正式 Tag，提交给维护者确认。

## 8. 规范参考

- Semantic Versioning 2.0.0：<https://semver.org/spec/v2.0.0.html>
- Conventional Commits 1.0.0：<https://www.conventionalcommits.org/en/v1.0.0/>
- npm `version` 命令：<https://docs.npmjs.com/cli/commands/npm-version>
- GitHub Actions Release 工作流：<https://docs.github.com/actions>
