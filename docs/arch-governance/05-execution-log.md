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

（按 BATCH-xx 追加）
