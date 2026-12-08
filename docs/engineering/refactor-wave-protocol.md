# 大重构波次提速协议（零质量降级 5 大机制落地手册）

本协议将“范围剪枝、规格前置、隔离并发、测试三漏斗、合并碎 PR”固化为仓库内可执行工程基础设施，用于支撑中大型重构在**不削弱任何一条测试断言、不跳过任何一道合并前门禁**的前提下，大幅压缩端到端墙钟耗时。

---

## 1. 五大机制与仓库落地位置

| 机制 | 落地工具 / 配置 | 核心收益 |
| :--- | :--- | :--- |
| **1. 范围剪枝** | [refactor-wave-plan.json](refactor-wave-plan.json) + `tools/refactor_wave.py validate` | 强制给每个切片标注 `P0_MUST` / `P1_NEXT` / `DEFERRED`；默认自动裁剪高风险低收益项，并量化节省工时 |
| **2. 规格前置** | `tools/refactor_wave.py validate`（硬拦截） | 任何活跃切片未绑定可执行 `acceptance_specs` 或未声明 `owner_paths` 白名单，直接拒绝创建分支开工 |
| **3. 隔离并发** | `tools/refactor_wave.py spawn` + `tools/worktree.py` | 开工前静态校验同波次切片目录与热点文件零交集；一键批量拉起隔离 worktree，且在 `package-lock.json` 一致时通过 `--share-node-modules` 免去重复 `npm ci` |
| **4. 测试三漏斗 + CI 并行** | `tools/pre_pr_check.py --tier l1\|l2\|l3` + `.github/workflows/quality-gate.yml` | 开发期 L1 秒级精准门禁；本地 L2/L3 按依赖 DAG 多线程并发；远端 GitHub Actions 拆成 4 路并行分片 + `quality-gate` 聚合必过门禁 |
| **5. 合并碎 PR** | `tools/refactor_wave.py rollup` | 校验所有切片无未提交改动且真实 diff 零重叠后，合批进单一 `refactor/<wave>-rollup` 分支并自动生成符合 `git_policy.py` 中文规范的 PR 正文，整个波次只排一次全量 L3 + 一次远端 CI |

---

## 2. 标准执行流程（4 条命令跑完一整波重构）

### 步骤 1：校验计划（范围剪枝 + 规格前置 + 并发无冲突预检）
```bash
python tools/refactor_wave.py validate docs/engineering/refactor-wave-plan.json
```

### 步骤 2：一键并行拉起本波次隔离 worktree
```bash
python tools/refactor_wave.py spawn docs/engineering/refactor-wave-plan.json \
  --wave wave-0-legacy-retire-and-docs \
  --share-node-modules
```

### 步骤 3：开发内循环跑 L1（秒级），切片成型跑 L2（并发 + 防越界）
```bash
# 单个 worktree 内秒级 L1 试错
python tools/pre_pr_check.py --tier l1

# 整波次多 worktree 并发跑 L1/L2，并强制检查任何切片不得越界修改 owner_paths 外的文件
python tools/refactor_wave.py verify docs/engineering/refactor-wave-plan.json \
  --wave wave-0-legacy-retire-and-docs \
  --tier l2 \
  --enforce-scope
```

### 步骤 4：合批为单一波次 PR 并跑最终全量 L3
```bash
# 合批全部切片到单一集成 worktree，并生成中文 PR 说明
python tools/refactor_wave.py rollup docs/engineering/refactor-wave-plan.json \
  --wave wave-0-legacy-retire-and-docs \
  --pr-body-out /tmp/wave-0-pr.md

# 在生成的 rollup worktree 上跑最终全量 L3 验收（无任何删减）
python tools/pre_pr_check.py --cwd "<rollup-worktree>" --tier l3
```

---

## 3. 测试三漏斗口径说明

* **L1（开发内循环，目标 ≤15s）**：只编译/检查改动涉及的 Maven 子模块（`-pl <modules> -am test-compile` + `spotless:check`）、前端 `oxlint`/`test:arch`/`test:mp-checkjs`、改动对应的 Python 单测、以及波次切片自身的 `l1` 规格命令。
* **L2（PR 成型前本地镜像，DAG 并发）**：跑全套 diff 覆盖的 CI 镜像门禁，通过依赖 DAG 并发执行无依赖步骤（支持 `-j N`，设 `-j 1` 可切回串行）。
* **L3（合并前最终全量终验）**：全量门禁 + `mvn -B -ntp clean verify` + `python tools/http_acceptance.py --spawn` + `python tools/check_delivery.py`；推送 PR 后由 GitHub Actions 四路并行分片（前端静态 / 运行时 E2E / Docker 安全冒烟 / MySQL 8.4 全量 IT）最终背书。
