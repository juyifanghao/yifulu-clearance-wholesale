## 需求与改动范围

- 关联 Issue（`Closes #...` / `Refs #...`）：
- 需求编号 / 权威基线：
- 已核查的源码与调用链：
- 用户可见效果：

## Git 与并行协作规范

- [ ] 在基于最新 `origin/main` 的隔离工作树中开发（`python tools/worktree.py new ...`）
- [ ] PR 标题遵循 `type(scope): 中文简明摘要 (#issue)`（Squash Merge 到 `main` 时将作为主干提交标题），PR 正文全中文填写
- [ ] 单一切片可审阅（手工源码变更 <= 600 行，超出需说明不可拆分理由）
- [ ] 已检查并行工作树重叠（`python tools/worktree.py overlap`）并最小化共享热点文件改动
- [ ] 若为堆叠 PR（Stacked PR），已明确声明基准分支与合并顺序（`Base: ...`，合并于 `#...` 之后）
- [ ] 生成物仅由仓库生成器产出（`python tools/verify.py` / `build_console.py`），无手改与漂移
- [ ] 若改动 HTTP 路由、命令、错误码或 DTO 字段，已同步 `ApiOperationDocs.java` / `ApiSchemaDocs.java`、通过 `python tools/verify.py`（含 `check_api_docs.py`）并校验 `python tools/generate_baseline.py --check`（计数变化时 `--write`）
- [ ] 推送前已通过 `python tools/pre_pr_check.py` 且遵循 `docs/engineering/git-workflow.md`

## 切片边界契约

| 边界项 | 本次 PR |
|---|---|
| 支持的场景与角色 | |
| 明确延后的内容 | |
| 必须守住的业务不变量 | |
| 不支持请求的处理方式（拒绝/禁用/人工） | |
| 受影响的 API/DTO、领域、数据库、前端 | |
| 历史兼容 / 迁移 / 恢复方案 | |

## 对抗反证检查

- 首选设计及最小正确理由：
- 最可信反例或失败模式（RED→GREEN）：
- 即使评审一致失误也能抓住缺陷的独立检查：

## 本次验证记录（当前提交 SHA）

| 检查项 | 实际执行命令 / 环境 | 实测结果或未执行原因 |
|---|---|---|
| 本地构建与单测 / ArchUnit | | |
| API 契约与客户端生成物零漂移 | | |
| 真实 MySQL / 并发 / 租户隔离（如相关） | | |
| 浏览器或小程序端到端（如相关） | | |
| 支付 / WMS / 外部渠道实测（如相关） | | |

## 交付诚实口径与风险

- 证据等级（已编码 / 已构建 / Mock 通过 / 真实 MySQL 通过 / 浏览器或小程序实测 / 真实渠道验证）：
- 破坏性变更或兼容性风险：
- 未验证场景与阻塞审批项：
- 回滚或前向恢复计划（若涉及状态/数据变更）：

> CI 绿灯、本地测试通过与 PR 合并均不代表已部署上线、业务验收或真实资金就绪。
