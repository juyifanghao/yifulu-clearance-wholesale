# 运维值班手册、备份恢复、PII 密钥轮换与验证证据准则

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@ee9ffd85` · 部署架构：[阿里云生产化部署架构](01-aliyun-production-deployment.md)

本文档为日常运维、发布回滚、加密备份恢复、PII 在线密钥轮换及本地/CI 分层验证的统一操作手册。

---

## 1. 日常健康巡检与监控告警基线

| 巡检面 | 检查入口 / 信号 | 正常判据 | 异常处置要点 |
|---|---|---|---|
| 应用存活与就绪 | `GET /api/health`、`/actuator/health/readiness` | HTTP `200`，数据库、磁盘与调度健康正常；生产环境 `wechatPaySimulator` 必为 `false`、`testPayments` 必为 `false` | 单节点就绪失败时由 SLB 摘流，排查容器 OOM（`-XX:+ExitOnOutOfMemoryError`）或 RDS 连接池耗尽 |
| Outbox / 微信发货同步 / 补偿任务 | `outbox_event`、`wechat_shipping_sync`、`scheduler_lease` 指标与日志 | 死信（`DEAD`）增量为 0、租约按期续约 | 检查外部通道超时与重试次数；未知态（`UNKNOWN`）严禁人工直接改库放货或退库，须先向渠道查单核实 |
| 资金与对账异常 | `payment_order`、`refund_order`、`reconciliation_mismatch` | 对账无未解释金额差异、无长期滞留 `CLOSING` / `ABNORMAL` | 异常退款须走双人复核（Maker-Checker）并留存真实银行回单流水号（`bankReference`） |
| 敏感字段加密巡检 | `GET /api/admin/pii-encryption-status`（仅平台超级管理员 `ADMIN`） | `unencryptedCount = 0`、`staleKeyCount = 0`、`fullyEncrypted = true`、`allowPlaintextRead = false` | 发现未加密行或旧密钥行时立即按第 3 节执行在线轮换，严禁在生产长期开启 `PII_ALLOW_PLAINTEXT_READ=true` |

---

## 2. 发布、优雅停机与回滚 SOP

### 2.1 标准发布步骤

1. **发版前门禁**：确认 CI `Quality Gate` 全绿（含契约零漂移、ArchUnit、真实 MySQL 8 集成测试、前端 653 项单测与静态安全检查）。
2. **环境配置预检**：在目标部署机执行 `python tools/check_prod_env.py --app-env /etc/yifulu/app.env`（如需同步核验独立备份环境可追加 `--backup-env /etc/yifulu/backup.env`；宿主机/裸机回环反代场景显式追加 `--allow-loopback-proxy`）与 `docker compose -f compose.prod.yaml --env-file /etc/yifulu/app.env config > /dev/null`，确认零缺失必填密钥且配置合法。
3. **发布与滚动重启**：
   - 先停旧实例（`docker compose -f compose.prod.yaml --env-file /etc/yifulu/app.env stop app`），确认 30 秒内平滑排空在途请求、无 `502` 抖动；
   - 启动新版实例并等待 `/api/health` 与 `/actuator/health/readiness` 连续通过。
4. **数据库迁移红线**：Flyway 仅执行前向增量迁移（`db/migration-v2/V*`），**绝不手工改写已应用脚本或使用 `flyway repair` 掩盖校验和漂移**。

### 2.2 应急回滚原则

- **应用代码回滚**：直接回切上一个经验证的不可变镜像标签（`<git-sha>`），并逐台滚动重启 `app-1` / `app-2`。
- **数据库回滚红线**：严禁对已上线生产库执行 `DROP TABLE` 或破坏性回退；任何结构变更必须前向兼容（先加列/加表，确认新旧两版兼容后再切写与清理）。若发生严重数据误写，必须基于第 4 节的**离机备份 + Binlog 时间点恢复（PITR）**先恢复到隔离临时库完成金额/库存/权限三类守恒核对后，再由运维与财务联合签收切换。

---

## 3. PII 在线密钥轮换 SOP（`k1 -> k2`）

`mysql-v2` 关系型引擎由 `RelationalEngineFactory.resolveFieldCipher()` 装配 `FieldCipher`，并内置 `RelationalPiiRotationService`（详见 [阶段 2 后端架构](../architecture/01-backend-relational-v2.md) §4）。由于 `FieldCipher.decrypt()` 在读到未注册密钥 ID 的密文时会立即 fail-closed 抛出 `UNKNOWN_KEY_ID`，**双实例零停机轮换必须严格分两阶段滚动发布（禁止在同一轮重启中同时下发 `k2` 与切换 `PII_ACTIVE_KEY_ID=k2`）**：

1. **阶段 A（分发新密钥，保持 `k1` 为写主密钥）**：在 KMS 生成新的 256-bit 密钥 `k2`，在**全部实例**的环境配置中将 `PII_KEYS` 更新为同时包含 `k1` 与 `k2`（`PII_KEYS=k1:<old_key>,k2:<new_key>`），**同时保持 `PII_ACTIVE_KEY_ID=k1` 不变**。执行第一轮滚动重启：先重启 `app-1` 并确认 `GET /api/health` 连续返回 `200`，再重启 `app-2` 并确认 `GET /api/health` 连续返回 `200`。此阶段结束后，确保全部运行实例均已加载 `k2` 并具备解密 `k2` 密文的能力，且尚无任何实例写出 `k2` 密文。
2. **阶段 B（切换 `k2` 为新写入主密钥）**：保持 `PII_KEYS=k1:<old_key>,k2:<new_key>` 不变，将全部实例的 `PII_ACTIVE_KEY_ID` 更新为 `k2`，执行第二轮滚动重启（先 `app-1` → 验证 `GET /api/health`，再 `app-2` → 验证 `GET /api/health`）。此后双实例新写入一律采用 `k2` 加密，且双方均可无故障解密 `k1` 与 `k2` 密文。
3. **阶段 C（在线分批重加密与状态核验）**：使用平台超级管理员（`ADMIN`）凭证调用 `POST /api/admin/reencrypt-pii`（可选通过 query 或 JSON body 传入 `batchLimit`，默认 `200`，上限 `1000`）分批将存量 `*_enc` 列的 `k1` 密文重加密为 `k2`（更新时通过 `updated_at = updated_at` 严格保真历史业务时间戳，不破坏订单/售后时间排序）。循环执行直至剩余待轮换数为 0，并调用 `GET /api/admin/pii-encryption-status`（仅 `ADMIN`）核验确认 `activeKeyId = "k2"`、`staleKeyCount = 0`、`unencryptedCount = 0` 且 `fullyEncrypted = true`。
4. **下线旧密钥 `k1`**：仅在阶段 C 确认零存量 `k1` 行且无在途回滚窗口后，方可在最终滚动发布窗口将配置收敛为 `PII_KEYS=k2:<new_key>` 与 `PII_ACTIVE_KEY_ID=k2`，并逐台滚动重启 `app-1` → 验证 `GET /api/health` → 滚动重启 `app-2` → 验证 `GET /api/health`。
5. **安全隔离红线**：`PII_BLIND_INDEX_KEY` 必须独立于 `PII_KEYS` / `PII_MASTER_KEY` 与 `BACKUP_ENCRYPTION_KEY`，变更盲索引密钥需专门迁移窗口全量重算 `*_bidx`，不可与普通数据密钥轮换混为一谈。

---

## 4. 数据库加密备份与恢复演练

- **密钥物理隔离**：`BACKUP_ENCRYPTION_KEY` 仅配置在独立备份机/定时作业的 `.env.backup` 中（模板见 `.env.backup.example`），**严禁注入在线 `app-1`/`app-2` 容器环境变量**（已由 `tools/check_delivery.py` 强制门禁）。
- **定期恢复演练（上线前必做、上线后按月复演）**：
  1. 拉取最近一次全量物理/逻辑加密备份至隔离验证库（`RESTORE_VERIFY_JDBC_URL`，库名须与线上库物理隔离）；
  2. 解密还原并按需重放 Binlog 至指定时间点；
  3. 核验 `flyway_schema_history`、订单总金额守恒、库存三量守恒（`on_hand >= reserved >= 0`）及 PII 解密采样完整，留存演练记录与耗时（RTO/RPO）。

---

## 5. 本地与 CI 标准校验命令

| 场景 | 执行命令 |
|---|---|
| 一键本地全角色演示（非生产沙箱） | `python tools/run_demo.py`（操作剧本见 [混合 B2B 双板块演示手册](../演示手册-混合B2B双板块.md)） |
| 离线静态与契约门禁 | `python tools/check_delivery.py` |
| Python 治理/规格/协作单测 | `python -m unittest discover -s verification/python -p "test_*.py" -v` |
| 非 Spring 裸 `javac` + 领域/微信单测 + OpenAPI 同步 | `python tools/verify.py` |
| 前端构建、架构守卫与全量 653 项单测 | `python tools/build_console.py --skip-install` + `npm --prefix clients/admin-web run test:fe-all` |
| Maven 全量编译与单测 | `mvn -B -ntp clean verify`（格式校验：`mvn -B -ntp spotless:check`） |
| 真实 MySQL 8 集成与 EXPLAIN 门禁 | 设置 `ALLOW_TEST_DATABASE=true` 与 `MYSQL_TEST_*`（库名须以 `_test` 结尾）后运行 `mvn -B -ntp -Pmysql-it verify` |
| 本地推前全量编排 | `python tools/pre_pr_check.py` |

---

## 6. 诚实证据分级准则（强制遵守）

任何研发交付、评审报告或上线签收中，以下验证层级**彼此独立、严禁互相冒充或降格替代**：

| 证据等级 | 含义与可证明范围 | 绝不能等同于 |
|---|---|---|
| `coded` | 代码已编写完成 | 构建通过或运行正确 |
| `build` | 编译、打包、静态语法/格式/契约检查通过 | 业务行为正确 |
| `unit` | 纯内存/本地单测、架构守卫、静态规格门禁通过 | 真实数据库事务并发正确 |
| `mock` | 模拟微信/物流/短信/文件存储行为测试通过 | 真实外部通道或真实资金闭环 |
| `real MySQL` | 真实 MySQL 8 InnoDB 迁移、并发锁与 `EXPLAIN` 实测通过 | 生产多实例容量或云主机环境通过 |
| `headless Chrome` | 无头 Chromium Playwright 交互 E2E 或 112 张视觉基线比对通过 | 微信开发者工具、真机审核或人工全流程 UAT |
| `real funds` | 真实微信商户号 0.01 元付款、退款、对账与真实对公水单闭环通过 | 未经经营/财务/法务签收的全面放量 |
| `not verified` | 本次明确未执行验证的边界，必须如实声明 | 禁止静默省略或模糊表述为“已全部通过” |
