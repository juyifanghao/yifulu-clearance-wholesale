# 多 Agent / 多分支并行工作协议

> 目标：让多个 Agent 或开发者同时修改本仓库时，冲突面、证据范围和合并顺序可预测。
> 本文件是工程协作规则，不改变业务契约；业务规则仍以 PRD/SDD 与源码为准。

## 1. 基线：永远从最新 `origin/main` 开始

```bash
git fetch --prune origin
git rev-parse --short HEAD
git rev-list --left-right --count origin/main...HEAD
```

- 新分支必须从 `origin/main` 创建，不得从本地陈旧的 `main` 创建。
- 开工前确认 `HEAD` 与 `origin/main` 的关系；若落后，先 rebase/merge 最新主线。
- 历史教训：基于落后 38 个提交的本地 `main` 做的审计与补丁，全部需要重做。

## 2. 单写者文件（高冲突面）

以下文件/目录在任何时刻只允许一个分支作为“写者”；其他分支只读，合并后由写者统一再生成或再修改：

| 文件/目录 | 原因 | 协议 |
|---|---|---|
| `docs/api/openapi.json`、`docs/api/command-registry.json`、`docs/api/baseline.json` | 由生成器/基线脚本产出 | 合并前由集成分支统一运行 `python tools/verify.py` + `python tools/generate_baseline.py --write` |
| `clients/admin-web/src/generated/`、`clients/mini-program/generated/`、`tools/legacy-operator/contracts.js` | 生成物 | 不手改；由 `python tools/verify.py` 生成 |
| `market-trigger/.../ApiRouter.java` | 944 行路由内核 | 需要改动时先合并其他路由分支，再单独改 |
| `market-case/.../Commands.java`、`market-trigger/.../CommandCatalog.java`、`market-case/.../ReadView.java` | 全局注册表 | 新增命令/视图先合并一个“契约骨架”，再并行实现 |
| `db/migration/V*.sql` | 只增不改、顺序敏感 | 新迁移必须与当前最大版本连续；合并顺序由集成分支控制 |
| `verification/java/.../CoreVerification.java`、`verification/js/client-verification.cjs`、`verification/js/live-behavioral-e2e.cjs` | 巨型验证文件，测试 ID 顺序分配 | 见 §4 |

## 3. 共享聚合与锁序

以下聚合/编排是跨切片冲突热点，修改前先确认没有其他分支正在改：

`TradeOrder`、`RefundBudget`、`RefundOrder`、`InventoryItem`、`StockReservation`、`Shipment`、`FulfillmentDispatch`、`InvoiceRequest`、`CaseSupport`。

- 保持既有全局锁序（以 `docs/engineering/phase2-business-audit/state-machines-and-concurrency.md` 与代码注释为准）；不得为局部方便反转锁序。
- 跨聚合规则优先抽到 `domain/<context>/service`，由 Case 编排；不要在 Case 里复制守恒代数。
- 修改共享聚合必须带正例 + 反例 + 并发/恢复证据（按风险）。

## 4. 测试 ID 与验证文件

- 现有 ID：`T001–T173`、`W001–W042`、`R401–R410`、`M001–M022`、`C001–C045`、`H001–H073`、`B001–B009`。
- 新增检查使用**下一个未占用 ID**，不得重编号已有 ID；并行分支合并时按 ID 升序解决文本冲突。
- 若两个分支占用同一 ID，集成分支保留语义更完整的一个并重编号另一个，同时在 PR 中记录。
- 修改验证文件后必须重新生成 summary；`check_delivery` 会校验 summary 的 `commit` 与当前 `HEAD` 一致。

## 5. 生成物与契约

- 任何命令/视图/响应字段变化：先改源码 → 运行 `python tools/verify.py` → 提交源码与生成物。CI 的 `git diff` 会阻止漂移。
- `python tools/generate_baseline.py --write` 只在命令/路径/Schema/迁移/小程序页数**有意变化**后运行；否则 `check_delivery` 会因基线或文档计数漂移失败。
- 不手改 `clients/*/dist`、`static/console`、`generated/`。

## 6. 测试库与运行时隔离

- MySQL 测试库必须以 `_test` 结尾，并设置 `ALLOW_TEST_DATABASE=true`、`MYSQL_TEST_URL`；不要指向共享/生产库。
- 每个分支/worktree 使用独立 `DATA_DIR`、独立临时库名；`FileUnitOfWork` 与 `runtime-data/` 只允许单写者。
- `verification/results/` 是本地运行态输出，不提交；并行 worktree 不要共享同一结果目录。

## 7. 合并检查清单

- [ ] 分支基于最新 `origin/main`
- [ ] 生成物由生成器更新，且 `git status` 无意外漂移
- [ ] `python tools/verify.py` 通过
- [ ] `mvn -B -ntp test` 通过（有 Spring 改动）
- [ ] 有隔离库时 `mvn -B -ntp -Pmysql-it verify` 通过
- [ ] `python tools/check_delivery.py --require-results` 通过
- [ ] summary 的 commit 与当前 HEAD 一致
- [ ] 共享聚合/锁序变更已说明反例与并发证据
- [ ] PR 说明支持范围、延后范围、回滚/前向恢复

## 8. 参考

- `docs/engineering/git-workflow.md`：分支、提交、PR、生成物与合并门禁
- `docs/engineering/agent-workflow.md`：AI 协作与 `$evidence-driven-change`
- `docs/engineering/phase2-business-audit/state-machines-and-concurrency.md`：锁序与并发矩阵
- `docs/arch-governance/`：当前架构地图、问题清单、目标与整改记录
