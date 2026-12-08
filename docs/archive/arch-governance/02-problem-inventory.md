> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 问题清单（基线 `9707e11`，重新核验）

> 状态：`CONFIRMED`（在 `9707e11` 源码/命令中确认）/ `SUSPECTED` / `FIXED-ON-MAIN`（旧 worktree 曾报告，但当前主线已修复）。
> 证据格式：`path:line` 或命令输出。

## 总览

| 编号 | 问题 | 类型 | 风险 | 目标 | 批次 |
|---|---|---|---|---|---|
| GOV-01 | 读授权矩阵四处编码，`shipments` 列表/资源曾分叉 | 安全/一致性 | 高 | T1 | BATCH-07（主线 PR-BIZ-05 已对齐可见性） |
| GOV-02 | `CaseSupport` 仍为 39 方法的宽接口 | 耦合 | 中 | T5 | 后续 |
| GOV-03 | API-Key 发货命令手工复制幂等管线 | 一致性 | 中高 | T2 | BATCH-08 |
| GOV-04 | 支付水单扫描两套近似实现 | 重复 | 低中 | T4 | BATCH-02 |
| GOV-06 | 订单脱敏两种重建实现 | 重复 | 低 | T4 | BATCH-02 |
| GOV-07 | 存储实现缺共享契约测试；投影依赖 ID 巧合 | 一致性 | 高 | T3 | BATCH-03 |
| GOV-10 | 售后终止状态集合重复 | 一致性 | 中 | T6 | BATCH-02 |
| GOV-13 | `Cart.Item.offerId()` 无调用方 | 死代码 | 低 | 清理 | BATCH-02 |
| GOV-14 | `ApiRouter` preflight 两段错误处理重复 | 重复 | 低 | 清理 | BATCH-02 |
| GOV-15 | 文档与代码漂移（计数/路径/列名） | 文档/契约 | 高 | T6 | BATCH-04/05 |
| GOV-16 | 交付门禁可被近空套件/陈旧 summary 满足 | 门禁 | 高 | T6 | BATCH-06 |
| GOV-17 | 仓库卫生：`.gitignore` 缺口、108 worktree | 工程卫生 | 中 | T6 | BATCH-04 |
| GOV-18 | 多 Agent 并行冲突面（注册表/生成物/巨型验证） | 并行开发 | 高 | T6 | 分批 |
| GOV-19 | 前端三套传输/错误映射/业务规则副本 + 死代码 | 前端重复 | 中 | T4 | BATCH-10（死代码）/ 后续 |
| GOV-20 | PR-BIZ-05（发票/对账/财务） | 业务开放项 | — | — | `FIXED-ON-MAIN`（#103） |
| GOV-21 | `LIVE_MODE=true` 下 PII 明文读取缺省 fail-open | 安全 | 高 | T1 | BATCH-11 |

## FIXED-ON-MAIN（旧 worktree 报告但已被主线修复，避免重复治理）

| 旧编号 | 结论 | 当前证据 |
|---|---|---|
| 旧 GOV-05 微信退款巡检重复 | 已抽到 `WechatCompensationJob.sweep()`，EXECUTING/UNKNOWN 共用循环 | `market-case/.../WechatCompensationJob.java:25-66` |
| 旧混批豁免/步长分裂（BIZ-013） | 已由 PR-BIZ-02 修复 | `CartCases.java:229-242`；`docs/engineering/phase2-business-audit/README.md` BIZ-013 |
| 旧 `fulfillmentState` 忽略退款（BIZ-018） | 已按净应发量计算 | `TradeOrder.java:184-195` |
| 旧微信发货死锁/多包裹（BIZ-007） | 已由 PR-BIZ-04 修复 | `WechatShippingSyncCases.java`；phase2 README BIZ-007 |

---

## GOV-01 读授权矩阵四处编码，已出现行为分叉（CONFIRMED，高）

**证据（`9707e11`）**
- `listScope(...)`：`market-case/.../ReadAccessPolicy.java:38-101`
- `authorizeResource(...)`：`:103-245`
- `platformRead(...)`：`:247-303`
- `merchantReadPermissions(...)`：`:305-361`

**已确认分叉**
- 平台列出 `shipments` 允许 `platform.order.read` **或** `platform.aftersales.decide`（`:289-292`）。
- 平台读取单个 `shipments` 只认 `platform.order.read`（或供应商成员）（`:189-197`）。
- 结果：仅有 `platform.aftersales.decide` 的仲裁员能列出包裹、却打不开单条；反向误放宽则可能泄漏。

**影响**：授权漂移是安全缺陷；新增视图需同步 3-4 处，遗漏不会编译失败。

**目标 T1**：单一 `AccessMatrix`；`listScope` 与 `authorizeResource` 从同一规则派生。

**验证**：全视图“列表可见 ⇔ 资源可读”等价测试；权限集合快照；跨商家/非成员/单权限负向。

**主线同步更新**：`origin/main` 的 PR-BIZ-05（#103）已将 `shipments` 单资源平台读权限与列表对齐（均允许 `platform.order.read` 与 `platform.aftersales.decide`）；本分支合并主线后在单一 `ReadAccessPolicy.matrix()` 与 `ReadAccessMatrixTest` 中同步锁定该对齐语义。

---

## GOV-02 `CaseSupport` 仍为宽接口（CONFIRMED，中）

**证据**：`market-case/.../CaseSupport.java:18-241`；39 个 public 方法，转发 `AccessPolicy` 的 20+ 授权能力，并暴露 `uow/codec/security/clock/settings/access/validation/log` 公共字段。用例仅通过 `caseSupport.xxx` 触达任意能力。

**影响**：依赖面不可见；单测需完整 `CaseSupport`；并行改动集中在同一文件。

**目标 T5**：拆为 `CommandKernel` / `Authorization` / `PolicySettings` / `EventJournal` / `Ids`，逐用例迁移。

---

## GOV-03 API-Key 发货命令手工复制幂等管线（CONFIRMED，中高）

**证据**
- 主内核：`CaseSupport.write` / `authorizedReplay` / `executeAndRecord`（`CaseSupport.java:123-208`）统一回执、现时授权、审计。
- 复制实现：`FulfillmentCases.supplierApiShip`（`market-case/.../FulfillmentCases.java:122-170`）自行算指纹/回执、认证、补偿，并直接写 `CommandReceipt`/`AuditEntry`。
- 差异：复制版审计 `requestKey` 用 `hash(externalShipmentNo)`；不写 Outbox；认证为 API-Key。

**影响**：两条管线未来可能对重放/冲突/失败补偿给出不同结果。

**目标 T2**：内核参数化“认证方式 + 幂等键来源 + 审计键”，API-Key 命令复用同一管线。

---

## GOV-04 支付水单扫描两套近似实现（CONFIRMED，低中）

**证据**：`PaymentCases.java:131-142`（`hasVoucherRecord`）与 `:144-155`（`hasSubmittedVoucher`）仅差 `state` 过滤；均按 owner 分页扫描至多 200 条/页。调用点：`:92`、`:129`、`:270`、`ReliabilityJobs.java:110`。

**影响**：重复逻辑；每笔银行支付确认/到期任务做全量扫描，数据增长后 O(总水单数)。

**目标**：合并为带谓词扫描；评估 `unique_claim` 或索引化 O(1)（需单独确认写路径）。

---

## GOV-06 订单脱敏两种重建实现（CONFIRMED，低）

**证据**：`ResourceQueryService.java:565-603`（`maskOrder`）与 `:605-630`（`maskOrderSupplierCost`）各自 `new TradeOrder(...)`；`TradeOrder` 当前含 `sellerType`，两处都必须同步。`maskOrder(order)` 又委托 `maskOrder(order,true)`。

**目标**：单一 `mask(TradeOrder, MaskOptions)`，字段新增只改一处。

---

## GOV-07 存储实现缺共享契约测试；投影依赖 ID 隐含约定（CONFIRMED，高）

**证据**
- `MemoryUnitOfWork` / `FileUnitOfWork` / JDBC 实现同一 `Repository`；查询/游标/认领各写一遍。
- 目录投影写入仍以 `InventoryItem.id()` 作为 `listing_id`（JDBC 写入侧），创建 `Listing` 时使用 `l.id()` 与 `l.targetId()`。当前 `Listing.id == lot.id/offer.id == stockId == targetId` 使“碰巧正确”。
- `docs/HANDOFF.md` §5 明确要求显式使用 `stockId`，不得依赖字符串相等。

**影响**：若 ID 解耦，库存数量会更新到不存在/错误的投影行，SQL `UPDATE` 影响 0 行不报错；三实现语义无同一套断言。

**目标 T3**：`RepositoryContract` 共享测试；投影由单一组件生成并显式声明键关系。

**验证**：Memory、File（含重启）、MySQL（`-Pmysql-it`）共享套件；`id != stockId` 夹具。

---

## GOV-10 售后终止状态集合重复（CONFIRMED，中）

**证据**：`AfterSalesCases.java:27` 与 `IdentityCases.java:26` 各自定义 `Set.of("CLOSED","REFUNDED")`。

**影响**：新增终止态漏改一处 → 注销校验或列表过滤不一致。

**目标 T6**：状态集合归属聚合（如 `AfterSalesCase.isTerminal(state)`）。

---

## GOV-13 `Cart.Item.offerId()` 死代码（CONFIRMED，低）

**证据**：`domain/cart/model/aggregate/Cart.java:17-19` 定义 `offerId()`；全仓 grep 无调用（仅历史字段名 `offerId` 由 Upcaster 处理）。

**目标**：删除；保留历史字段迁移。

---

## GOV-14 `ApiRouter` preflight 错误处理重复（CONFIRMED，低）

**证据**：`ApiRouter.java:218-242`（upload）与 `:259-291`（reconcile）几乎逐行相同，仅认证/限流/actor 曝光方式不同；`ApiRouter` 共 944 行。

**目标**：提取统一 `guardedPreflight(...)`，保留 `actor` 在认证成功后曝光给日志的语义。

---

## GOV-15 文档与代码漂移（CONFIRMED，高）

| 文档声明 | 实际（`9707e11`） | 证据 |
|---|---|---|
| 70 命令 / 101 路径 / 87 Schema | **80 命令 / 114 路径 / 160 Schema** | `README.md:25`、`docs/api/README.md:5` vs `docs/api/*.json` |
| 小程序 13 页 | 15 页 | `README.md`、`docs/product/00:10,26` |
| 7 个命令注册表 | 9 个（+Supplier、+Invoice） | `docs/HANDOFF.md:149` vs `CommandCatalog` |
| `unique_claim(scope, claim_key, aggregate_id)` | `unique_claim(claim_namespace, claim_key, owner_id)` | `docs/sdd/SDD-000*.md:44` vs `V1` |
| 文档索引覆盖工程记录 | `docs/engineering/*` 37 个文件未索引 | `docs/README.md:23-67` |
| 基线 SHA | 文档仍引用 #44/#59 | `docs/README.md:3`、`docs/product/00:3` |

**影响**：新 Agent/工程师会按错误路径、计数和 schema 工作；CI 的宽松阈值让漂移继续通过。

**目标 T6**：机器生成“当前基线”工件（SHA、命令/路径/Schema 计数、迁移头、测试 ID、生成物哈希），CI 漂移即失败；更新 `docs/README`/`HANDOFF`/SDD 具体项。

---

## GOV-16 交付门禁可被“近空套件 + 陈旧 summary”满足（CONFIRMED，高）

**证据**
- `tools/check_delivery.py:329-336`：`core`/`http`/`client` 的 `min_passed=1`，只有浏览器要求 9。
- summary 只检查存在、`failed==0`、`passed>=min`、`mode`；**不绑定 commit SHA/时间**，`verification/results/` 被 gitignore，陈旧本地结果可通过 `--require-results`。
- `docs/HANDOFF.md` 本地验证命令缺少 `-Pmysql-it`；`CI` 运行 `check_delivery.py` 无 `--require-results`（文档称有）。

**影响**：测试套件静默缩水、旧证据冒充当前证据、文档门禁与真实 CI 不一致。

**目标 T6**：summary 写入 `commit`/`startedAt`/`finishedAt`/`expectedIds`；`check_delivery` 校验新鲜度与实际 CI 同等门槛；本地命令与 CI 对齐。

---

## GOV-17 仓库卫生（CONFIRMED，中）

- 108 个 worktree、54 个本地分支，仅 4 个是 `origin/main` 祖先（squash 合并使祖先判断失真）。
- 主工作区未跟踪 `.idea/`、`artifacts/`、`docs/learning-guide/`；`.gitignore` 未覆盖。
- 5 个生成物是高冲突面；`verification/results` 固定文件名，多 worktree 并行会互相覆盖。

**目标 T6**：补齐 `.gitignore`；清理/冻结过期 worktree（先做内容等价核对）；生成物与测试证据的并行写入协议。

---

## GOV-18 多 Agent 并行冲突面（CONFIRMED，高）

- `ApiRouter` 944 行；`CommandCatalog` + 9 注册表；新增命令/视图需同步 `Commands`/`ScalarRequests`、`ReadView`、`CommandRequestMapper`/`CommandResponseMapper`/`ReadContracts`/`ResponseShape`、`PermissionCatalog`。
- 5 个生成物由单次 `verify.py` 重写，CI 零漂移。
- 巨型验证文件：`CoreVerification.java`（6.8k 行）、`client-verification.cjs`（3.4k）、`live-behavioral-e2e.cjs`（2.6k）；测试 ID 顺序分配，易冲突。
- 共享聚合（`TradeOrder`/`RefundBudget`/`RefundOrder`/`InventoryItem`/`Shipment`/`InvoiceRequest`/`CaseSupport`）是冲突热点；Phase-2 已按 5 批串行化。

**目标 T6**：注册表贡献模式/按上下文拆分、生成物单写者协议、测试 ID 分区、共享聚合锁序 ADR、CODEOWNERS。

---

## GOV-19 前端重复与死代码（CONFIRMED，中）

- admin-web 三套传输/401/错误映射：`services/api.ts`、`merchantApi.ts`、`storefrontApi.ts`；错误码映射 4 套（admin 102、merchant 61、storefront 88、mini 135，18 个同码不同文案）。
- 业务规则副本：阶梯价匹配、数量步进、混批豁免、订单展示状态、退款汇总、可用库存，均在 2-4 处重写。
- 确认死代码 11 项（`TrendChart`、`MerchantDashboard`、`SupplierEmpty`、`startingUnitPriceCents`、`buildSpecGroups`、`AFTERSALES_STATE_EXPLAIN`、`AsyncResourceState`、`loadMerchantOffersMap`、`loadMerchantClearanceLots`、`loadMerchantShipments`、`loadMerchantAfterSalesDetails`）。
- 巨型页面：`OffersPage.tsx` 4,894 行、`BuyerCenterView.tsx` 2,476、`Products.tsx` 2,276、`ShippingPage.tsx` 2,203。

**目标 T4**：单一传输/错误目录/规则模块；按已证明的 `pages/management` 模式拆页面；删除死代码。

**进展**：BATCH-10 已删除 11 项确认死代码；三套传输/错误目录/业务规则副本仍待后续。

---

## GOV-20 PR-BIZ-05（FIXED-ON-MAIN，#103）

初始盘点时 `PR-BIZ-05` 尚未合入；交付前同步 `origin/main@3d659e6` 时，PR #103（发票归档、财务隔离和补偿恢复）及 PR #104–#111（持久化基线、`payload_schema_version` 读校验、自提点统计与目录查询去重）已合入主线，OpenAPI Schema 增至 162 个，已通过 `generate_baseline.py` 对齐。

## GOV-21 LIVE_MODE 下 PII 明文读取默认值（FIXED in BATCH-11）

**现象**：`AggregateEnvelopeCipher.parseAllowPlaintextRead` 在环境变量缺省时返回 `true`，即使 `LIVE_MODE=true`；`RuntimeWiring` 因此跳过“存在未加密敏感行则启动阻断”的 cutover 检查。生产 compose 默认 `PII_ALLOW_PLAINTEXT_READ=false`，但应用层单独部署时是 fail-open。

**修复**：`fromEnvironment` 在 `LIVE_MODE=true` 且变量缺省时按 `false` 处理；显式 `true` 仍允许（受控迁移）。`forReadOnlyVerification` 保持开发默认。新增 `PiiPlaintextDefaultTest` 覆盖 live 缺省/显式、dev 缺省。

**证据**：`mvn test` 251/0；`verify.py` 225/0。

**剩余**：真实 MySQL `PiiEncryptionAndBackupIT` 未在本机运行（无测试库）。

---

## 附：INTENTIONAL（看似重复但保留）

| 位置 | 判断 |
|---|---|
| `LogisticsQueryCases.issueWaybill` 手工写 `CommandReceipt` | 外部取号必须先在事务内持久化 `WaybillPending` 意图，再在事务外调用承运商，最后写 `WaybillResult`；与 `CaseSupport` 单事务内核语义不同，保留并单独建模。 |
| `WechatCompensationJob` 的退款巡检 | 已统一 EXECUTING/UNKNOWN 循环；与命令内核职责不同（后台补偿），保留。 |

