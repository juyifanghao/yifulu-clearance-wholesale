# Git 分支、提交与合并规则

本规则适用于所有业务代码、测试、文档、生成契约和运维变更。高风险业务规则仍以对应 PRD、SDD 和需求矩阵为准。

## 1. 分支

### 主线

- `main` 只接受经过 PR 的变更，不允许直接提交。
- `main` 必须始终对应最新远端：

```bash
git fetch --prune origin
git switch main
git reset --hard origin/main
```

只有在工作区干净、且已确认本地 `main` 没有未合并提交时，才允许使用上述对齐命令。

### 功能分支

从最新 `origin/main` 创建，一个分支只服务一个可验收切片：

```text
feat/pr01b-buyerref-transactions
fix/buyer-org-resource-leak
docs/git-workflow
chore/quality-gate
refactor/query-facade-cleanup
```

- 业务分支名包含正式 PR 批次或需求编号。
- 合并后删除远端和本地功能分支，不复用已合并分支继续开发。
- 评审开始后不重写已推送历史。需要同步主线时使用 merge；提交前的个人分支可使用 rebase。
- 禁止 force push 到 `main`。

### 多人与多会话并行（Worktree 隔离与 Stacked PR）

当多名开发者或多个本地 AI 会话同时作业时，必须以物理隔离代替口头协调：

- **主仓库目录永驻干净 `main`**：主目录（`yifulu-clearance-wholesale`）仅用于 `git fetch` 与派生 worktree，**禁止在主目录直接切功能分支开发**，避免其他成员或新会话基于过时/脏分支误改。
- **一任务一独立 Worktree**：通过统一脚本基于最新 `origin/main` 创建隔离工作树，并在合入后安全回收：

```bash
# 首次启用跨 worktree 共享的本地保护钩子（一次配置，全部 worktree 生效）
python tools/worktree.py setup-hooks

# 1. 基于最新 origin/main 创建独立工作树（自动校验分支名并提示并行活跃会话）
python tools/worktree.py new fix/buyer-order-exception

# 2. 查看全部工作树分类状态（主目录 / 活跃 / 已合并可回收 / detached / 缺失）
python tools/worktree.py status

# 3. 改动热点文件或合入前检查与其他活跃 worktree 的文件重叠
python tools/worktree.py overlap --all

# 4. 合并后安全回收已合入且工作区干净的旧 worktree（默认 dry-run，加 --apply 才执行）
#    对 Squash Merge 后远端已删分支的干净工作树可追加 --include-gone
python tools/worktree.py clean
python tools/worktree.py clean --apply --include-gone --prune-branches
```

- **强依赖串联任务使用 Stacked PR**：若任务 B 强依赖尚未合入的任务 A（如 `tx-01 -> tx-02 -> tx-03`），B 基于 A 建分支并将 PR Base 暂指 A（审阅人仅看增量 diff）；待 A Squash 合入 `main` 后，将 B 的 Base 切回 `main` 并执行 `python tools/worktree.py sync --mode rebase --apply`。禁止把多层无关任务长期堆在同一分支。

### 热点文件与冲突预防

多人并行时冲突高度集中在少数热点文件（`clients/admin-web/package.json`、`storefront.css`、`BuyerCenterView.tsx`、`StorefrontApp.tsx`、`errorCatalog.ts`、`verify-fe-architecture.mjs`、`docs/api/openapi.json`、`pom.xml`）：

- **新逻辑优先落独立模块**：优先新建 `domain/*.ts` 或独立子组件，大页面只保留最小接入行。
- **纯重构与业务修复错峰**：涉及拆文件/重命名的纯 `refactor` PR 应小切片快审快合；业务 `feat`/`fix` 尽量避免与同目录重构并行修改同一大文件。
- **生成物冲突只重跑生成器**：遇到 `openapi.json`、`command-registry.json`、`contracts.ts`、`commands.js` 冲突时，先解决源码冲突，再运行 `python tools/verify.py` 重新生成，禁止手工拼接生成物。

## 2. 提交粒度

一次提交必须对应一个清晰、可解释的意图，并尽量保持仓库可编译：

- 源码、测试、迁移、生成的 API/客户端契约放在同一提交，避免提交中间断裂状态。
- `verification/results/` 为本地与 CI 运行态输出目录，不纳入 Git 追踪，避免多分支并行合并冲突；里程碑发版时可按需运行 `python tools/sync_reports.py --write-docs` 刷新报告快照。
- 纯格式化、重命名和大范围机械替换单独提交。
- 不把业务实现、无关重构、依赖升级和页面样式混在一个提交。
- 不提交密码、令牌、私钥、真实个人信息或本地运行数据。
- 已应用的数据库迁移只增不改；修正必须新增迁移。

## 3. 提交信息

格式：

```text
type(scope): concise summary
```

允许的 `type`：

| type | 用途 |
|---|---|
| `feat` | 新增业务能力 |
| `fix` | 修复行为、权限或一致性错误 |
| `test` | 仅增加或调整测试 |
| `docs` | 文档、基线、验收记录 |
| `refactor` | 不改变外部行为的结构调整 |
| `chore` | 生成物、工具、CI、依赖 |
| `revert` | 明确回滚 |

推荐 `scope`：

```text
identity / catalog / inventory / order / payment / settlement
admin-web / mini-program / api / ci / docs
```

标题使用祈使语气，建议不超过 72 个字符。禁止使用：

```text
update
changes
fix bug
final
wip
```

有必要时使用正文说明：

```text
Why:
Invariant:
Verification:
Deferred:
Refs: PRD/SDD/issue
```

正文只保留审计所需信息，完整证据放在 PR 和验收报告中。

## 4. PR 切片

一个 PR 必须交付一条可验证的业务或工程能力：

- 明确支持的参与者、场景、入口和副作用。
- 明确不支持的场景，禁止用占位成功代替。
- 说明永久业务事实、版本、权限和数据兼容方式。
- 手工源码变更建议控制在约 600 行以内；生成物、图片和迁移不计入。超限时拆成独立 PR，除非拆分会导致业务状态不一致。
- Draft 状态只在实现或验证尚未完成时使用；进入 Ready 前必须同步最新 `main`。
- **中文 PR 标题与正文（`pr-governance` 强制校验）**：PR 标题采用 `type(scope): 中文简明摘要 (#issue)`（前缀保持英文小写兼容 Conventional Commits，摘要必须使用中文，Squash Merge 后作为主干提交标题）；PR 正文按 `.github/pull_request_template.md` 全中文填写。

PR 必须包含：

1. 需求 ID 和权威基线；
2. 实际调用链与受影响 API/DTO/聚合/表/UI；
3. 支持与延后范围；
4. 最关键反例或失败模式；
5. 在当前提交 SHA 上实际执行的验证；
6. 回滚或前向恢复方案；
7. 剩余风险和尚需人工签收的门禁。

## 5. 生成物

以下内容不得手改：

- `docs/api/openapi.json`
- `docs/api/command-registry.json`
- `clients/admin-web/src/generated/`
- `clients/mini-program/generated/`
- `tools/legacy-operator/contracts.js`
- `clients/admin-web/dist/`
- `market-app/src/main/resources/static/console/`

标准生成与检查：

```bash
python tools/verify.py
node verification/js/client-verification.cjs
python tools/http_acceptance.py --spawn
python tools/check_delivery.py --require-results
```

涉及后端 Java 源码时，需确保通过 Spotless 统一代码格式（CI `mvn clean verify` 强制门禁校验）：

```bash
mvn spotless:apply
mvn -B -ntp clean verify
```

涉及管理端源码时追加：

```bash
cd clients/admin-web
npm ci
npm run lint
npm run build
```

生成物与源契约必须在同一 PR 中保持一致。

## 6. 验证等级

PR 必须区分以下状态，不能相互替代：

- 已编码
- 已编译
- 单元/行为测试通过
- Mock 测试通过
- 真实 File 存储通过
- 真实 MySQL 通过
- 浏览器或小程序端到端通过
- 真实外部渠道通过
- 已合并
- 已部署
- 业务验收通过

最低要求：

| 变更类型 | 必须检查 |
|---|---|
| 文档/生成文本 | 静态检查、对应契约检查 |
| 普通 UI | TypeScript 构建、相关浏览器路径 |
| 普通 Case/API | 生产源码编译、正/反例、HTTP 路由 |
| 身份/权限/租户 | 上述检查 + 跨租户/撤权/管理员绕过反例 |
| 持久化/事务/并发 | 上述检查 + File 恢复；条件满足时必须真实 MySQL |
| 计价/库存/资金 | 上述检查 + 精度、边界、幂等、失败恢复与守恒 |
| 支付/WMS/外部渠道 | 明确区分模拟协议与实际渠道，不能以 Mock 替代实跑 |

## 7. 合并条件

以下任一情况禁止合并：

- PR 仍是 Draft；
- 与 `main` 有冲突或 `mergeable_state != clean`；
- 必需检查未通过；
- 源码/生成物不一致；
- 新增业务行为没有相应测试；
- 高风险变更缺少负向、并发或恢复验证；
- 使用 Mock 结果宣称真实数据库、支付或外部渠道通过；
- 未说明不支持范围、兼容性或上线门禁。

建议在 GitHub 仓库设置与 CI 中启用双保险（兼容 GitHub Free 私有库）：

- **GitHub 仓库合并设置（所有计划可用）**：仅开启 `Squash merging`（关闭 Merge Commit 与 Rebase Merge，Squash 标题取 PR 标题），开启 `Automatically delete head branches`。
- **远端 CI 门禁**：
  - `PR Governance`（`.github/workflows/pr-governance.yml`）：秒级校验 PR 标题符合 Conventional Commits、分支命名合规、禁止提交运行态/构建产物/密钥文件，并在 Job Summary 自动标注高危区、热点文件与手工代码行数预算（同时覆盖 Stacked PR）；
  - `Quality Gate`（`.github/workflows/quality-gate.yml`）：全量编译、契约一致、真实 MySQL 并发、无头浏览器 E2E、生产 Docker 镜像真实构建与硬化容器冒烟、失败诊断报告归档，以及 `main` 门禁通过后的 Apifox 自动同步。
    - 运行机器：PR 与 push 一律使用 GitHub 托管机器（`ubuntu-latest`）。仅在手动触发（Actions 页面 Run workflow，或 `gh workflow run quality-gate.yml -f runner=thinkpad`）并显式选择 `thinkpad` 时，才派发到本地自托管 Runner（标签 `thinkpad-e565`，超时 90 分钟）；该 Runner 离线时任务会排队等待，不会自动回落到托管机器。
- **本地 Git Hooks（`.githooks/`，弥补 GitHub Free 私有库无服务端 Branch Protection）**：运行 `python tools/worktree.py setup-hooks` 后自动生效：
  - `pre-commit`：拦截直接向 `main` 提交，拦截误入库的 `runtime-data/`、`verification/results/`、`static/console/`、`dist/`、`.env`、`*.key`/`*.pem` 等文件，并提醒不在主目录直接做功能提交；
  - `commit-msg`：按本规范校验 Conventional Commits 标题并拦截 `wip`/`fix bug` 等无效标题；
  - `pre-push`：拦截直接推送或强推 `main`（紧急场景仅允许显式 `ALLOW_MAIN_PUSH=1`）。
- 若仓库升级至 GitHub Pro/Team 或转为公开库，再追加服务端 Branch Protection / Merge Queue 强制绑定 `Quality Gate` 与 `PR Governance`。

## 8. 冲突与延期

- 冲突必须基于最新 `main` 解决并重新运行受影响检查。
- 不允许为了消除冲突而回滚已合并权限修复或业务不变量。
- 延期能力必须在 PR 中显式列出；不得保留一个看似成功但不会持久化的按钮或接口。
- 被阻塞的验证应记录原因、缺少的环境和下一步负责人，而不是填入推测结果。

## 9. 提交前自检

推分支或提 PR 前，优先运行本地一键快检（按改动范围自动镜像 `PR Governance` 与 `Quality Gate` 快速项）：`python tools/pre_pr_check.py`（高风险/全栈改动加 `--all` 或 `--full`）。

```text
分支是否基于最新 main？
变更是否只服务一个切片？
是否有无关格式化或清理？
生成物是否由生成器更新？
测试是否在当前提交上实际执行？
是否清楚说明 coded/tested/merged/deployed 的区别？
是否包含 secrets、真实用户数据或本地 runtime-data？
回滚或前向恢复是否明确？
```
