> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.0 全站业务验收基线与覆盖缺口盘点

> **固定基线提交（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（对应 PR `#214`，合入时间 `2026-12-04T02:29:46Z`）  
> **治理收官增量复验提交（`FINAL_MAIN_SHA`）**：`8687e1f7b06d28f7ecfb58db6ed6f55e7ee01a80`（对应 PR `#308` 合入，涵盖 `1c885b41..8687e1f7` 全部 86 提交，详见第五节与 [baseline-results.md](./baseline-results.md) §6.3）  
> **文档性质**：Phase 4.0 验收基线权威文档集（为 Phase 4.1 多角色 API 生命周期验收、Phase 4.2 全端 E2E 验收及 Phase 4.3 性能容量验证提供统一、可重复、可证伪的事实基准）  
> **审计与执行日期**：`2026-12-04`  
> **严格基线隔离声明**：本目录原基线能力盘点、角色矩阵、生命周期契约、覆盖等级与主实测章节完整保留于 `PINNED_SHA = 1c885b4128f9344e8e65358d52f170b0e5be21e3`；任务 1 治理收官后的 `FINAL_MAIN_SHA = 8687e1f7` 增量复验结果与缺陷闭环状态均在独立增量章节分别记账，**绝不篡改或混记不同提交的验收证据**。

---

## 一、任务范围、权威基准与非目标边界

### 1.1 权威依据
本验收基线严格以仓库 `1c885b41` 实际源码、SQL 迁移、OpenAPI 契约、权限定义及可执行测试为最高事实依据，并交叉对照：
- `AGENTS.md`（业务不变量、安全边界与证据诚实口径）
- `docs/HANDOFF.md`（真实入口、命令契约与可执行验证清单）
- `docs/product/00-产品现状与规划.md`（当前产品现状与首期 Mode-A 试点方向；**当前尚无已签字的正式商业 PRD**）
- `docs/baseline/06-b2b-p0-prd-vnext-dev-baseline.md`（**vNext 候选设计，非当前已承诺范围**，不计入首期缺失）
- `docs/baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md`（需求映射表，其中 16 条提案级路径标注为 vNext 非现网路由）
- `docs/sdd/SDD-000`–`SDD-016`（17 份领域架构与设计文档）

### 1.2 本阶段明确不做（专项边界）
- 不开展全仓可读性重构、不重复 DDD 架构治理（由并行治理轨道独立推进，零触碰其源码与工作树）；
- 不重复已完成的数据库百万级专项（`docs/engineering/phase3-database-audit/`）；
- 不新增全量 JMeter 压测脚本，不引入 Redis、MQ 或微服务；
- 严禁连接生产数据库或本机 3306 宿主机服务，严禁发起任何真实资金交易；
- 不扩展未经确认的产品需求，不做生产部署，不替业务方签发商业试运行验收结论。

---

## 二、文档导航（8 份交付物）

| 文档 | 定位与核心内容 |
|---|---|
| **[README.md](./README.md)**（本文件） | 固定 SHA、环境规格、核心量化基线、证据分层口径、**十节 7 大核心问题权威结论**与增量复验范围 |
| **[business-capability-matrix.md](./business-capability-matrix.md)** | 全站 80 条命令 + 36 条专用端点 + 29 个 `ReadView` + 15 个小程序页业务能力全景台账（区分已实现 / 缺验证 / 未闭环 / 候选 / 明确不支持 / 待外部与业务决策） |
| **[role-permission-matrix.md](./role-permission-matrix.md)** | 9 类真实运行时角色 × 26 项 `PermissionCatalog` × 4 域预设角色 × 资源归属 × 业务状态 × 撤权/禁用/注销行为权威校验矩阵 |
| **[lifecycle-matrix.md](./lifecycle-matrix.md)** | 9 条多角色业务生命周期（A 商家准入、B 批发采购、C 企业清仓、D 仓库/自提、E 供应商代发、F 支付对账、G 售后退款、H 发票财务、I 系统治理与可靠性）逐链源码级状态机、SQL 表变化与失败分支 |
| **[test-coverage-matrix.md](./test-coverage-matrix.md)** | 10 层验证体系实测盘点、L0–L6 覆盖等级矩阵、历史非同 SHA 证据清单、覆盖盲区与门禁漏洞 |
| **[baseline-results.md](./baseline-results.md)** | `1c885b41` 隔离环境完整执行记录（含 SHA、脱敏命令、UTC 时间、Exit Code、28 个 `*IT` 逐类台账、`acc-mysql` CLI 备份恢复与最小权限演练、本地 MySQL 8.0.31 vs CI MySQL 8.4 对照、环境阻塞及主线增量复验清单） |
| **[findings.md](./findings.md)** | 去重后的全站缺陷、潜伏风险、覆盖缺口与待业务决策事项总表（含精确源码定位、反例路径、**实证复现状态**与修复切片去向） |
| **[phase4.1-execution-plan.md](./phase4.1-execution-plan.md)** | 44 条去重、11 要素齐全的 Phase 4.1 多角色 API 生命周期可执行用例（31 P0 / 10 P1 / 3 P2，直接复用既有 Spring Boot + MySQL 8 + HTTP 夹具） |

---

## 三、验收环境与核心量化基线（`PINNED_SHA = 1c885b41`）

### 3.1 隔离验收环境规格
| 维度 | 本地隔离验收环境（Windows） | 远端 CI 基准环境（GitHub Actions） |
|---|---|---|
| **锁定代码 SHA** | `1c885b4128f9344e8e65358d52f170b0e5be21e3` | `1c885b4128f9344e8e65358d52f170b0e5be21e3`（`Quality Gate` Run `47252009263`） |
| **JDK / Maven** | Oracle Java HotSpot(TM) `17.0.12` / `Maven 3.8.8` | Java 17 / Maven |
| **Node / Python** | `Node v22.16.0` / `npm 10.9.2` / `Python 3.11.9` | Node 22 / Python 3.11 |
| **正式后端宿主** | Spring Boot `3.5.16` fat-jar（`market-app-2.1.0-candidate.jar`，端口 `18080` / `18081`） | Spring Boot `3.5.16` fat-jar + Docker 生产硬化镜像（`LIVE_MODE=true`） |
| **真实 MySQL** | **本地 MySQL `8.0.31` 一次性隔离实例**（`--no-defaults --initialize-insecure`，仅绑定 `127.0.0.1:13306` / `13313` / `13314`，独立 `p4acc_*_test` 库与临时 datadir，跑完 `mysqladmin shutdown` 并删除；**零触碰本机 3306 与生产库**） | 官方 **`mysql:8.4`** 服务容器（`yifulu_market_test`） |
| **数据库迁移** | Flyway `11.7.2`（`V1`–`V8`，含 `V6__rebuild_catalog_history.java` JDBC 迁移） | Flyway `11.7.2` + `V1`–`V8` |
| **前端与浏览器** | `clients/admin-web`（`Vite 8.3.8 + React 19.3.1 + TypeScript 7.0.2`，编译产出嵌入 `market-app/.../static/console`；Playwright / Headless Chrome） | 同左 + Headless Chrome |
| **微信小程序** | 源码检查 `test:mp-checkjs` + Node Mock `wx` 契约/行为单测（无自动化真机/模拟器端到端流水线） | 同左 |

### 3.2 代码事实与基线实测规模（`1c885b41` 源码与运行核实）
- **接口与契约**：`116` 条 OpenAPI 3.0 路径（`80` 条 `/api/commands/*` + `36` 条专用端点）、`83` 个 `CommandId`（80 命令路径 + `WECHAT_REFUND_ABNORMAL_RESOLVE` / `ISSUE_WAYBILL` / `SUPPLIER_API_SHIP`）、`170` 个 Schema、`29` 个 `ReadView`、`26` 个 `PermissionCatalog` 权限码、`398` 个受控 `ErrorCode`（分布在 `19` 个枚举中）、`38` 个领域聚合、`9` 张业务 SQL 表 + `flyway_schema_history`、`8` 个 Flyway 迁移（`V1–V8`）、`15` 个小程序页面、`17` 份 SDD、`16` 条 vNext 提案路径（非现网）。
- **自动化验证实测**：
  - Maven Surefire（单测 + ArchUnit + 离线 225 项）：**89 个测试类文件 / 90 个 Surefire 执行套件 / `488 passed, 0 failed, 0 errors, 0 skipped`**；
  - Maven Failsafe（真实 MySQL 8.0.31 + CI MySQL 8.4）：**28 个 `*IT.java` / `74 passed, 0 failed, 0 errors, 0 skipped`**（5 个 `Assumptions.assumeTrue` IT 均核实 **0 skip**）；
  - HTTP 验收（`http_acceptance.py --spawn`，LocalServer + File，含 2 次重启）：**`H001–H074` 74/0**（覆盖 35/80 命令）；
  - 浏览器 E2E（`live-behavioral-e2e.cjs` + `SpringMySqlBrowserE2EIT`）：**`B001–B011` 11/0**（覆盖 30/80 命令）；
  - 客户端契约（`client-verification.cjs`，Mock `wx`）：**`C001–C046` 46/0**；
  - 前端行为与架构门禁（`test:fe-all`）：**125 架构模块 0 违规、`mp-checkjs` 0 错、`289/289` 行为单测通过**（另加 1 个未接入 CI 的孤儿测试 `fe-mp-ui-invoice-history-193-194.test.mjs` 实跑 `4/4` 通过）；
  - Python 工程门禁：**9 文件 `64/64` OK**；交付总门禁 `check_delivery.py`：**`185/0`**（784 观测点、98 场景、`API_DOCS_GATE_OK`）；
  - 独立 MySQL CLI 灾备演练（`acc-mysql`）：空库 Flyway `V1–V8` 8/8 + `backup_market.py`（688,473B AES-256-GCM 密文包、20/20 证据）+ `restore_verify.py` 负向拒越权账号 + 正向专用最小权限账号 `yifulu_restore_drill` 0 豁免通过（571/571 聚合、163/163 PII 密文行、20/20 SHA-256）+ `p4acc_mysql_dst_test` 全量还原与 `CatalogProjectionRebuild check` 零漂移重启供服。

### 3.3 严格证据分层口径（L0–L6）
| 等级 | 含义 | 本基线严禁混淆的边界 |
|---|---|---|
| **L0** | 仅有设计文档 / vNext 提案 | 不计入首期功能缺失 |
| **L1** | 存在生产代码实现（含源码推导） | 源码读通 ≠ 运行验证 |
| **L2** | 存在单元 / ArchUnit / 静态或 Mock 契约测试 | 离线内存/文件仓储、Mock `wx`、合成微信 Wire 密码学 ≠ 真实 MySQL / 真实外部渠道 |
| **L3** | 经过真实 HTTP 请求验证（`LocalServer + FileUnitOfWork`） | 文件仓储 ≠ MySQL 事务隔离、行锁与 Flyway 投影 |
| **L4** | 经过真实 `Spring Boot + MySQL 8` 业务生命周期验证（细分 **L4-DB**：进程内 `JdbcUnitOfWork` 直连真实 MySQL，未走 Spring HTTP 栈；**L4**：经真实 Spring Boot HTTP 栈 + MySQL 8） | `L4-DB` 强证存储/并发/迁移正确性，但不能代替全栈 HTTP 路由鉴权+序列化+MySQL 联合验证 |
| **L5** | 经过真实用户界面操作验证（真实浏览器 / 真实小程序模拟器或真机） | Web Playwright `B001–B011` ≠ 全站页面覆盖；静态页面截图 ≠ 业务闭环 E2E |
| **L6** | 经过真实外部渠道（真实微信商户号资金、真实对公银行流水、真实快递/数电票）或实际业务方 UAT 验收 | **本基线全部 L6 为 0**；CI 全绿 ≠ 商业可上线 |

---

## 四、核心结论：回答任务第十节 7 个必答问题

### 问题 1：当前系统实际实现了哪些业务能力？
在 `PINNED_SHA = 1c885b41` 下，系统是一个完整的 **Java 17 / Spring Boot 3.5.16 七模块单体（MySQL 8 + Flyway + 异步投影）+ React 管理/商城端 + 15 页微信小程序**，已实际落地 **9 大业务域（A–I）**：
1. **商家准入与多租户经营（A）**：入驻申请/驳回重提/审核/自营或第三方类型变更/冻结恢复、店铺档案与类目管理、最多 3 个门店自提点、动态 RBAC（4 平台预设 + 3 商家预设 + 自定义角色与权限版本号立即撤权）。
2. **批发采购（B）**：单/多规格阶梯价、起批量与采购步进、同店混批策略、原子批量进货车、按单一商家+单一场景分组的服务端权威试算（`CheckoutQuote` 快照锁价）、下单扣预占与幂等防重（含前端 TX-00 ACK 丢失只读回执恢复）。
3. **企业清仓（C）**：整批（`TAKE_ALL`）与按件（`PIECE`）批次建档与成色缺陷强制披露、同商家物理资产唯一占位、现场看货预约（不锁库存）、清仓询价/报价/接受转单（一次消费不锁货）、直购下单及受控人工质检返仓（含历史存量逐件盘点核销）。
4. **公司仓与门店自提（D）**：库存行锁预占与账实守恒、快递部分/全量发货、单号更正（签收前最多 1 次）、电子面单取号与物流轨迹查询（当前仅 `SIMULATOR` 实现，真实适配器未接入）、门店 8 位 HMAC 防枚举自提码生成/反查/核销与失败限流。
5. **供应商代发（E）**：商家自建代发供应商与成员/API 密钥管理、订单自动/手动拆派至代发派单（严格剥离售价与 `supplierCostCents` 脱敏）、供应商门户发货与 ERP API 发货、代发参考成本对账与防 CSV 公式注入导出。
6. **支付与周期对账（F）**：测试支付（仅非 `LIVE_MODE`）、微信支付 APIv3 协议内核（直连/服务商签名验签与 AES-GCM 解密 + 演示模拟器）及微信发货信息上报同步、自营专属对公银行转账（24h/72h 两阶段有效期、水单上传/核验/驳回重传、无水单认领、核实未付关单、迟到款 `PAYMENT_EXCEPTION` 原路全额冲正）、外部渠道窗口对账（支持 5000 行、跨日退款、2 MiB 预检鉴权）。
7. **售后与退款（G）**：按单或按指定包裹发起仅退款/退货退款、商家审核、买家 7 天争议申诉与平台仲裁（含退货拒收再仲裁）、退货寄回与验货、双人复核（Maker-Checker）退款申请/确认/取消/微信异常退款收口、退款预算冻结与整批/非整除分币余数守恒。
8. **自营开票与财务（H）**：买家普票/专票抬头管理、自营订单开票申请（校验无冻结退款预算与剩余可开净额）、财务审核上传蓝票 PDF、退款触发强制全额红冲（`RED_FLUSH_REQUIRED` / `RED_FLUSH_PENDING_VERIFICATION` → `RED_FLUSHED`）及买家按剩余实付净额重开、多轮历史发票留痕。
9. **系统治理与可靠性（I）**：账号注册/登出/停用/自助注销（受活动义务与商家/供应商绑定保护）、请求级与命令级幂等回执、Outbox/Inbox 异步分发、多实例数据库租约调度（`SchedulerLease`）、PII 信封加密与在线密钥轮换、加密备份与最小权限恢复校验 CLI、全链路审计日志。

> **明确不支持 / vNext 候选（不计入首期缺失）**：组织主体 `Organization` 与审批流（16 条提案路由）、多商家平台代收分账（模式 B）、第三方商家线上开票、数电票税务直连、竞拍/定金锁货、自动银行流水采集、结算打款/提现、PC 端微信 Native 扫码支付。详见 [business-capability-matrix.md](./business-capability-matrix.md)。

### 问题 2：哪些能力已经具备充分的工程验证？
以下能力在 `1c885b41` 已具备 **L4（真实 MySQL 8 + Spring Boot）或 L4-DB / L5 级** 充分工程验证（本地 MySQL 8.0.31 与远端 CI MySQL 8.4 双通过，零 H2 冒充）：
1. **核心存储引擎、并发锁序与数据迁移（L4-DB + L4）**：`FlywayMySqlIT` + 空库 `V1–V8`（含 V6 Java 迁移）、`JdbcContentionIT`、`Phase2Pr01ConcurrencyIT`（RBAC/撤权并发）、`Phase2Pr02SnapshotIsolationIT`（`REPEATABLE_READ`）、`Phase2Pr03PaymentFundsConcurrencyIT`（资金并发）、`AccountDeletionConcurrencyIT`、`InvoiceClaimConcurrencyIT`、`MultiInstanceJobCoordinationMySqlIT`（多实例租约互斥）。
2. **历史兼容、目录与看板异步投影一致性（L4-DB）**：`CatalogProjectionRebuildIT`、`CatalogCutoverCounterexamplesIT`、`DashboardProjectionMySqlIT`、`DashboardQueryBenchmarkMySqlIT`（1000 订单加密态下本地 45ms / CI 16ms）、`MerchantPayeeBackfillMySqlIT`、`LegacyStockIdentityIT`、`LegacyWarehouseCountIT`、`LegacyClearanceRestockIT`、`HistoricalRefundSourceIT`、`HistoricalShipmentRefundIT`、`WechatSplitDeliveryIT`。
3. **PII 信封加密、密钥轮换与灾备恢复链路（L4-DB + 真实 CLI）**：`PiiEncryptionAndBackupIT` + `acc-mysql` 实测 `backup_market.py` + `restore_verify.py`（含负向拒越权与正向专用 `yifulu_restore_drill` 0 豁免通过）+ 独立库全量还原与重启供服。
4. **Spring Boot 正式宿主与 11 条核心浏览器 E2E（L4 + L5 Web）**：`SpringMySqlSmokeIT`、`tools/spring_mysql_smoke.py`（9/9）、`SpringMySqlBrowserE2EIT`（`B001–B011`，涵盖多角色批发履约、对公水单核验→沙箱面单发货→物流轨迹、专票开具→部分退款红冲→按净额重开、N+1 列表消除、TX-00 断网回执恢复与双标签并发防重）。
5. **契约与架构治理门禁（L2）**：`verify.py`（225 离线核心/微信/Round4 用例 + OpenAPI 116 路径 100% 中文与错误码映射门禁）、`ArchUnit` 27 项分层架构锁、前端 125 模块边界与 289 项行为单测、46 项客户端契约测试、可读性棘轮门禁。

### 问题 3：哪些完整业务链仍然缺少真实 MySQL 或端到端证据？
尽管单测和局部 `L4-DB` 扎实，但 **全站 80 条命令中有 45 条未进 `http_acceptance.py`，且 `http_acceptance.py` 仅跑在 `LocalServer + FileUnitOfWork`（L3）而非真实 `Spring Boot + MySQL`（L4）**。最关键的 7 块真实全链空白如下：
1. **链 A（商家治理与动态 RBAC）**：`merchant.suspend` / `restore` / `sellerType`、自定义角色 `role.create` / `update` / `binding` 立即撤权、以及历史遗留接口 `merchant.member` 均缺少真实 `Spring Boot + MySQL` HTTP 全链验收。
2. **链 C（企业清仓全链）**：`clearance.create(TAKE_ALL / PIECE)` → 修订重审 → `appointment.*` → `quotation.request → issue → accept → order.place`（一次消费+并发抢单）→ 退货质检手动 `inventory.adjust` 返仓，其中 `QuotationCases` 与 `AppointmentCases` **无独立 MySQL 业务 IT**，亦无浏览器或小程序 L5 闭环。
3. **链 D/E（门店并发自提 & 供应商代发全链）**：双操作员并发核销同一 8 位自提码缺真实 MySQL 并发测试；**供应商代发（链 E）从建档→派单→脱敏读→门户/ERP API 双通道发货→单号更正→签收→成本对账 CSV 导出，全程仅停留在 L2/L3，缺少任何真实 MySQL HTTP 全链（L4）与 Web 端到端（L5）**。
4. **链 F（银行收口全链与 HTTP 对账）**：`http_acceptance.py` 未覆盖 `payment.verifyBank(approve=true)`、`payment.claimBank`（无水单认领与迟到款冲正）、`payment.reverseLate` 与 `finance.reconcile`（对账仅 `L4-DB`，缺 HTTP 2 MiB 预检鉴权 + MySQL 联调）；模拟微信支付全链（预支付→关单→回调→发货同步）缺 Spring+MySQL L4 验证。
5. **链 G/H（售后完整争议仲裁 & 退款取消）**：`aftersales.dispute` → 平台仲裁（`ACCEPT_RETURN` / `REQUIRE_RESHIP`）、`refund.cancel`、`/api/wechat/refund-abnormal-resolve`、部分退款后多轮红冲与重开票的真实 Spring+MySQL HTTP 全链。
6. **链 I（Spring+MySQL 进程重启恢复 & 账号治理）**：当前仅 `LocalServer + File` 跑过 2 次进程重启（L3），**缺少真实 `Spring Boot + MySQL` 杀进程重启后恢复会话、幂等回执、在途订单、调度租约与 `identity.deleteAccount` 的自动化 L4 验证**。
7. **全端 UI（L5 缺口）**：**微信小程序 15 个页面全站仅有 L2（Node Mock `wx`）与部分页面静态渲染检查，自动化模拟器/真机端到端业务闭环证据为 0**；Web 端除 `B001–B011` 外的管理页（权限页、供应商门户、清仓审核与询价、对账导入等）缺少真实后端 L5 E2E。

### 问题 4：当前是否存在阻断验收的 P0 缺陷？
**结论：在 `PINNED_SHA = 1c885b41` 下，未发现导致资金守恒破坏、跨租户数据泄露、权限提权或生产数据损坏的 P0 级阻断缺陷（P0 = 0）。**
但本轮审计与实证复现共确认 **多处 P1（高优先级）与 P2（中优先级）真实代码缺陷**，在进入生产试点或全量业务验收前必须按独立切片清零（详见 [findings.md](./findings.md)）：
- **已实证复现（`CONFIRMED`）的后端核心 P1 缺陷（4 项；`8687e1f7` 已闭环 2 项、余 2 项 `OPEN`）**：
  1. **`Finding-G1`（P1，`8687e1f7` 已闭环）**：`IdentityCases.hasActiveBuyerObligations` 误判 `!refundOrder.isSucceeded()`，导致有过 `CANCELLED` 历史退款单的买家永久无法自助注销（`409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`）——**已由 PR `#228`（`9320b2af`）修复并在 `8687e1f7` 增量复验通过**；
  2. **`F-LC-01`（P1，`8687e1f7` 仍 `OPEN`）**：混批组 `waiveSkuMinimum=true` 且单品 `minOrderQty % purchaseStep != 0` 时，单选合法数量可结算，再勾选第 2 个 SKU 凑混批反而报 `422 INVALID_PURCHASE_STEP`（`1c885b41` MySQL 8.0.31 实证 `CONFIRMED`，当前保持原行为待产品确认）；
  3. **`F-LC-07`（P1 潜伏，`8687e1f7` 已闭环）**：同单多挂牌共享同一 `stockId` 时，`CheckoutCases.place` 用 `put` 覆盖 `StockReservation.quantities`，取消订单后 MySQL 永久泄漏 `InventoryItem.reserved`——**已由 PR `#255`（`8d7ec0c4`）修复并新增真实 MySQL `CheckoutSharedStockIdReservationIT`，在 `8687e1f7` 本地 8.0.31 与 CI 8.4 双通过**；
  4. **`FIND-DEF-01`（P1，`8687e1f7` 仍 `OPEN`）**：电子面单外呼失败后 `WaybillPending` 回执无查询/恢复/取消路径（`CommandReceiptQueryService` 未注册 `ISSUE_WAYBILL`、`WaybillPort.cancel()` 零调用），且缺省键与 Web 端确定性键在单次瞬断后永久卡死该订单取号。
- **其余关键 P1 风险/端侧缺陷（`8687e1f7` 闭环情况）**：
  - **已于 `8687e1f7` 闭环**：`F-MP-01`（PR `#220` `98ac2a99`）、`F-MP-02`（PR `#225` `12e767a8`）、`F-MP-03/04`（PR `#242` `1f12f67e`）、Web `F-FE-01`~`F-FE-09` 及 Tier A 衍生竞态/跨租户/重入/泄漏问题（14 份独立 RED→GREEN 修复 PR `#232/#252/#253/#266/#267/#270/#272/#273/#281/#283/#285/#288/#296/#298`），以及演示种子 `FIND-SEED-00/01`（PR `#215` + `#231` `0ec91e71`，已在 `8687e1f7` 实证 `BANK=false/true` 双模双跑均 `exit=0` 幂等）；
  - **截至 `8687e1f7` 仍 `OPEN`**：`FIND-DEF-04`（4 处全表扫描/N+1 随数据量退化与过期 `READY` 自提单未清理）、`FIND-DEF-08`（L4/L5/L6 覆盖缺口）以及 17 项 P2（含 `FIND-GATE-01/02`）。

### 问题 5：Phase 4.1 应该优先完成哪些具体场景？
[phase4.1-execution-plan.md](./phase4.1-execution-plan.md) 已将缺口沉淀为 **44 条 11 要素齐全、去重后的可执行多角色 API 生命周期用例（31 P0 / 10 P1 / 3 P2）+ 2 项门禁收口配套任务**，直接复用 `Spring Boot + MySQL 8` 与现有 HTTP/Failsafe 夹具分 **`WP-P0-01`–`WP-P0-09`**（以及 `WP-P1`、`WP-P2`）工作包实施，**P0 必做优先顺序**：
1. **`WP-P0-01` & `WP-P0-02`（认证、多租户隔离、商家治理与动态 RBAC — 8 条 P0）**：`RBAC-01/02/05/07` 与 `A-01/02/03`、`I-03`——伪造头拦截与 `PC_STOREFRONT_ENABLED=false` 门禁、跨商家 403/404 防枚举、自审回避（`SELF_APPROVAL_FORBIDDEN`）、自定义角色子集授权与立即撤权（含旧幂等键 403）、商家冻结放行存量履约、账号停用与并发末位 `ADMIN` 保底。
2. **`WP-P0-03`（批发混批、对公银行与微信 `UNKNOWN` 守恒 — 5 条 P0）**：`B-01`、`F-01`–`F-04`——阶梯价/同店混批（含 `F-LC-01` 回归）、对公水单驳回重传→核验放行→跨单同 `bankReference` 互斥、无水单认领与迟到款 `PAYMENT_EXCEPTION -> reverseLate -> REFUNDED_EXCEPTION`（含 `FIND-DEF-06`）、`LIVE_MODE` 禁模拟器与微信 120s 保护窗 `UNKNOWN`/并发回调。
3. **`WP-P0-04` & `WP-P0-05`（企业清仓议价返仓、公司仓并发自提与面单 `UNKNOWN` — 7 条 P0）**：`C-01/02/03` 与 `D-01/02/03/04`——`TAKE_ALL` 议价并发抢单不耗败方报价（`unique_claim("quotationUse")`）、`PIECE` 退货自动下架+受控手动返仓（`refundRestockQuota`）+非整除分币尾差（33+33+34）、留货仅退款零返仓（`F-LC-08`）、双店员并发核销同自提码+429+`F-LC-07`（子场景 `B-04b`）、双员工并发防超发、电子面单 `UNKNOWN` 卡死锁定（`FIND-DEF-01`）。
4. **`WP-P0-06` & `WP-P0-07`（供应商代发全链、售后仲裁、多轮开票红冲与 HTTP 对账 — 9 条 P0）**：`E-01/02/03` 与 `G-01/03/04`、`H-01/02`、`F-05`——代发拆派/脱敏/门户与 ERP 并发发货/对账 CSV 防注入、移出成员与停用/密钥吊销即时失效、售后退货拒收仲裁（`ACCEPT_RETURN`/`REQUIRE_RESHIP`）、`refund.cancel` 与 `Finding-G1` 回归、专票多轮蓝红冲按净额重开与并发锁序、真实 HTTP `finance.reconcile`（2 MiB 预检/跨日退款/6 类边界）。
5. **`WP-P0-08` & `WP-P0-09`（Spring+MySQL 冷重启恢复、幂等收敛与门禁防假绿收口 — 2 条 P0 + 2 项门禁任务）**：`I-01`（真实 Spring Boot + MySQL 进程冷停止重启恢复会话/撤权/回执/Outbox/租约）、`I-04`（双连接同键收敛与 `/api/command-receipts` 只读防预言机），以及配套门禁任务 `GATE-01`（将 5 个 `Assumptions.assumeTrue` MySQL IT 收口为 fail-fast，`FIND-GATE-01`）与 `GATE-02`（将孤儿测试 `fe-mp-ui-invoice-history-193-194.test.mjs` 接入 `test:fe-all` 与 CI，`FIND-GATE-02`）。

### 问题 6：哪些事项只能等待业务方确认或真实外部渠道接入？
以下事项**无法通过工程自测闭环**，必须由业务方书面拍板或外部真实资质/通道就绪后进入 L6 验收：
- **待业务方确认的 6 项规则决策**：
  1. 正式商业 PRD 签字与首期试点范围确认（`ENABLED_SCENES`、`ALLOWED_SELLER_TYPES`、`PC_STOREFRONT_ENABLED` 最终生产值）；
  2. `F-ROLE-02 / Finding-I1`：`platform.role.manage` 自定义平台角色是否维持“只读+受限代注册、仅 `ADMIN` 可写角色”并收紧前端按钮；
  3. `Finding-I2`：`platform.userStatus(enabled=false)` 停用账号时是否必须立即吊销全部已有 `Session`（恢复后强制重登）；
  4. `FIND-DEF-06`：关闭 `BANK_TRANSFER_ENABLED=false` 时对在途银行单与迟到款的收口策略（放行全部在途收口含 `claimBank` vs 统一关闭）；
  5. `F-LC-03`：入驻驳回后是否允许修改 `legalName` 或撤回申请释放 `merchantOwner` 唯一占位；
  6. `F-ROLE-04`：历史命令 `merchant.member` 保留兼容还是正式规划下线；以及 `docs/baseline/06` vNext 能力（组织主体、分账、账期）的后续排期。
- **待真实外部渠道与资质接入的 6 项 L6 门禁**：
  1. 微信支付正式商户号（`WECHAT_PAY_MODE=DIRECT|PARTNER`）、APIv3 证书/平台公钥配置及 **0.01 元真实下单→真机支付→HTTPS 回调验签→真实发货信息上报→0.01 元原路退款**全链联调；
  2. 正式微信小程序 AppID、合法 HTTPS 业务域名/上传域名备案、微信审核与 iOS/Android 真机 15 页全链实测；
  3. 真实公司对公专户开户行/账号信息配置（`LIVE_MODE=true`）与财务真实银行流水核验及对账文件格式联调；
  4. 真实快递鸟/顺丰/电子面单与物流轨迹供应商生产适配器实现与联调（当前仅 `SIMULATOR`）；
  5. 真实电子税务局开票/红冲流程试运行（当前为线下开票上传 PDF 交付，阶段 2 才规划数电 API）；
  6. 生产部署环境（Linux + MySQL 8.4 + TLS/反向代理 + 定时异地加密备份 + `yifulu_restore_drill` 最小权限定期恢复演练 + 告警值守）。

### 问题 7：当前系统距离工程验收、演示验收及生产验收分别还有什么差距？
| 验收阶段 | 当前就绪度 | 已达标项 | 剩余明确差距（放行前提） |
|---|---|---|---|
| **1. 工程验收**（Engineering Acceptance） | **接近达标（治理增量复验已通过，差 Phase 4.1 与余下 2 项代码 P1）** | `1c885b41` 基线与 **`8687e1f7` 增量全集复验双绿**（564 Surefire + 29 `*IT` 75 MySQL + 466 FE + 68 Python + 194 交付门禁 + CLI 备份恢复 + 远端 CI Run `47303238471` 21/21），已清零 `Finding-G1`/`F-LC-07`/`F-MP-01~04`/Web `F-FE-01~09` 及 Tier A 竞态 | ① 修复剩余 2 项可编码 P1 缺陷（`F-LC-01` 待产品确认、`FIND-DEF-01` 电子面单恢复）；② 落地 Phase 4.1 的 **31 条 P0 真实 Spring+MySQL HTTP 生命周期用例**；③ 完成 `WP-P0-09` 收口 5 个 `assumeTrue` IT 为 fail-fast 并接入孤儿小程序测试 |
| **2. 演示验收**（Demo / Pilot-Staging Acceptance） | **基本具备（种子双模幂等已闭环，局部小修后可演示）** | Web 管理端+商城端 `B001–B011`、Spring Boot + MySQL 8 + 沙箱演示路径跑通；`FIND-SEED-01`（`#231`）与前端竞态已闭环并通过 `8687e1f7` 双模双跑实证 | ① 修复 `F-ROLE-01`（审核员无法看未上架待审商品图）与 `F-LC-02`（新商家权限页无预设角色且预设角色误显编辑按钮）；② 补齐微信小程序 15 页在真实微信开发者工具模拟器上的完整主链演示与留证 |
| **3. 生产验收**（Production / Commercial Go-Live） | **尚未就绪（缺全套 L5 小程序 + L6 外部渠道 + 业务签字 + 性能治理）** | 存储架构、安全门禁（`LIVE_MODE` 硬阻断沙箱、PII 加密、最小权限恢复）骨架已具备 | ① 完成工程验收与演示验收全部项；② 解决 `FIND-DEF-04` 四处全表扫描/N+1 退化与 `FIND-DEF-07` 多实例限流/过期自提单清理（并完成 Phase 4.3 生产形态容量验证）；③ 补齐 Web 非 `B001–B011` 页面与小程序 15 页真机 L5 验收（Phase 4.2）；④ 完成全部 6 项 L6 真实外部渠道实单/0.01 元实付联调、业务方 6 项规则拍板与正式 PRD/UAT 签字；⑤ 生产环境 MySQL 8.4 + Docker 硬化部署与首次真实备份恢复演练通过 |

---

## 五、`PINNED_SHA` 之后治理收官全量增量复验结论（`1c885b41 → 8687e1f7`）

任务 1 全仓可读性治理专项（Wave 0–Wave 4）已随 PR `#308` 正式收官于 **`FINAL_MAIN_SHA = 8687e1f7b06d28f7ecfb58db6ed6f55e7ee01a80`**（`1c885b41..8687e1f7` 共合入 **86 个提交**，`OPEN_PRS = 0`）。本基线完整保留 `1c885b41` 原始实证，并已在 `8687e1f7` 上完成全量增量复验（完整命令、时间戳与原始输出见 [baseline-results.md](./baseline-results.md) §6.3）：

| 复验维度 | `1c885b41` 原基线 | **`8687e1f7` 增量复验实测** | 结论 |
|---|---:|---:|---|
| **OpenAPI 契约与迁移锁** | `80/116/170/V1–V8/15/17` | `80/116/170/V1–V8/15/17`（0 漂移） | **零契约破坏** |
| **可读性棘轮基线（GUARD-21~26）** | `189` 项（0 failures） | **`66` 项（0 failures；3 项指标归零）** | **单向收紧 -65.1%** |
| **Java Surefire 单测与 ArchUnit** | 89 文件 / 90 套件 / `488/0/0/0` | **115 文件 / 116 套件 / `564/0/0/0`** | **+76 用例，0 回归** |
| **Java Failsafe 真实 MySQL IT** | 28 `*IT` / `74/0/0/0`（5 `assumeTrue` 0 skip） | **29 `*IT` / `75/0/0/0`**（新增 `CheckoutSharedStockIdReservationIT` 闭环 `F-LC-07`，5 `assumeTrue` 0 skip） | **本地 8.0.31 & CI 8.4 双通过** |
| **前端架构与行为单测（`test:fe-all`）** | 125 模块 / `289/289`（+ 孤儿 4/4） | **254 模块 / `466/466`**（+ 孤儿 4/4 仍未入 CI） | **+177 用例，0 违规** |
| **Python / 客户端契约 / HTTP / 浏览器 E2E** | `64/64` / `46/0` / `74/0` / `11/0` | **`68/68` / `46/0` / `74/0` / `11/0`** | **全绿无回归** |
| **`seed_demo.py` 双模双跑 + CLI 备份恢复** | `BANK=true` 失败（`FIND-SEED-00`） | **`BANK=false`（14/14）与 `BANK=true`（16/16）双跑全 `exit=0` 幂等 + `backup_market` & `restore_verify` 正负向最小权限全过** | **`FIND-SEED-00/01` 彻底闭环** |
| **全栈交付门禁 & 远端 `main` CI** | `185/0` / Run `47252009263` 21/21 | **`194/0` / Run `47303238471` 21/21 `SUCCESS`（含 `DOCKER_SMOKE_OK` 12/0）** | **工程基线绿灯，可直接进入 Phase 4.1** |
