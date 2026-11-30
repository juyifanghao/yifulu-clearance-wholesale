# 整改执行记录

> 状态严格区分：已编码 / 已编译 / 行为测试 / 真实 MySQL / 浏览器 / 已合并 / 已部署。

## 基线（`origin/main@9707e11`）

| 项 | 命令 | 结果 | 时间 |
|---|---|---|---|
| 编译 + Spotless | `mvn -B -ntp -DskipTests verify` | BUILD SUCCESS | 2026-11-30 |
| 行为验证 | `python tools/verify.py` | **225 passed / 0 failed**（Core 173、WeChat 42、Round4 10），196 生产源文件 | 2026-11-30 |
| 生成物零漂移 | 同上后 `git status --short` | 干净 | 2026-11-30 |

验证边界：`verify.py` 使用 Memory + File（含重启）；微信为 fake Wire；**未跑 MySQL**。

## 基线更正事件

- 首次 worktree `arch-governance` 基于本地 `main@750b967`（PR #64），落后 `origin/main@9707e11` **38 个提交**。
- 该分支上的 4 个提交（guardrails、局部去重、存储契约）与审计结论基于过期代码，**不合并**，仅作证据保留。
- 本 worktree `arch-governance-v2` 从 `origin/main` 新建；所有路径/行号重新锚定。旧报告中的混批/履约态/微信退款巡检问题已在主线修复（见 `02-problem-inventory.md` FIXED-ON-MAIN）。

## 批次

### BATCH-01 架构门禁补齐（已编码 / 已编译 / 测试通过，未合并）

- **范围**
  - `market-app/src/test/java/com/yifulu/market/ArchitectureTest.java`：新增
    - `domain_is_deterministic`：domain 不得调用墙钟/随机源。
    - `domain_has_no_io_dependencies`：domain 不得依赖 SQL/网络/文件 IO。
    - `case_has_no_io_dependencies`：case 不得依赖 SQL/网络/文件 IO。
  - `market-app/src/test/java/com/yifulu/market/AggregateRegistryTest.java`：每个具体 `Aggregate` 必须有非空 `@AggregateCode`、在 `AggregateTypes.ALL` 注册；注册表无重复且 `type(code)` 可回环。
- **证据**
  - `mvn -pl market-app -am test -Dtest=ArchitectureTest,AggregateRegistryTest`：Tests run 17, Failures 0, Errors 0（ArchUnit 15 + Registry 2）。
  - `mvn spotless:apply`；`mvn -B -ntp test`：**241 tests, 0 failures, BUILD SUCCESS**。
- **行为变化**：无（仅测试）。
- **回滚**：删除两个测试文件中的新增规则。
- **剩余风险**：尚未覆盖“每个 ReadView 都有授权规则”“summary 绑定 commit”；分别计划在 BATCH-06 / BATCH-05。
