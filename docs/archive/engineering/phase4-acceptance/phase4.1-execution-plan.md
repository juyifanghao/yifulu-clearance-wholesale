> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.1 多角色 API 生命周期可执行验收计划（Execution Plan）

> **编制固定基准 SHA（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（`origin/main`）  
> **目标**：直接承接 Phase 4.0 覆盖缺口盘点（见 [test-coverage-matrix.md](test-coverage-matrix.md) 与 [findings.md](findings.md)），形成可直接落地的 **P0 / P1 / P2 多角色 API 生命周期工作包**，补齐当前全站最核心的 **真实 Spring Boot + MySQL 8 全栈（L4）** 与多连接并发/进程重启/隔离安全空白。  
> **证据诚实声明**：本计划中全部 HTTP 状态码、受控 `ErrorCode`、业务状态与 SQL 断言均为基于 `PINNED_SHA=1c885b41` 源码推导并经全仓枚举表交叉校对的**预期验收断言（非已执行通过结果）**；实际执行时须按代码 SHA 落盘运行证据。

---

## 1. 复用现有框架与执行硬约束（零新框架）

严格遵循专项要求：**不引入 RestAssured、Testcontainers、JMeter、Redis、MQ 或任何新测试框架**，全部用例复用仓库现有 3 套验证载体：

| 载体编号 | 复用现有模板 / 工具 | 运行栈与数据库 | 适用工作包 |
|---|---|---|---|
| **Carrier-A（Spring + MySQL HTTP 全栈）** | `SpringMySqlSmokeIT.java`（repackaged `market-app-2.1.0-candidate.jar` + `java.net.http.HttpClient` + `ServerSocket(0)` 动态端口 + 临时 `DATA_DIR` + JDBC SQL 断言）及可扩展的 `tools/http_acceptance.py` | 真实 Spring Boot 3.5.16 MVC + `BrowserSecurityFilter` + HikariCP + Flyway `V1–V8` + MySQL 8，支持进程冷停止/重启恢复 | 全部全链路 API 生命周期与进程重启工作包 |
| **Carrier-B（MySQL 多连接并发 / 故障桩 IT）** | `Phase2Pr01/02/03ConcurrencyIT.java` + `IsolatedFulfillmentDatabase.java`（`RuntimeWiring` + `ApiRouter` + `CyclicBarrier` 多连接并发 + 可控 `WechatPayPort`/`WaybillPort` 测试桩） | 真实 MySQL 8 InnoDB 行锁/唯一键并发 + 完整鉴权/编解码链路 + 外部超时/5xx/404 `UNKNOWN` 确定性故障注入 | 并发抢购/双核销/并发撤权/并发开票退款/外部 `UNKNOWN` 守恒 |
| **Carrier-C（代表体量容量采样 IT）** | `DashboardQueryBenchmarkMySqlIT.java`（`IsolatedFulfillmentDatabase` + 500–2,000 级批量造数 + `Com_select`/扫描行数/延迟计时） | 真实 MySQL 8 独立 `*_test` 库 | 量化 `FIND-DEF-04` 四处扫表/N+1 热点与 V8 投影守恒 |

### 强制安全与可重复性铁律（全部用例共用）
1. **禁止 `Assumptions.assumeTrue` 静默跳过**：所有 Phase 4.1 新增 `*IT.java` 须与 `SpringMySqlSmokeIT` 一致，缺少 `ALLOW_TEST_DATABASE=true` 或 `MYSQL_TEST_URL` 不匹配 `*_test` 时立即 `IllegalArgumentException` fail-fast。
2. **独立隔离库与零残留清理**：每条用例使用独立库 `p4acc_p41_<case>_<8hex>_test`（`utf8mb4_unicode_ci`）+ 独立临时 `DATA_DIR` + 随机本地回环端口；所有用户/商家/商品/流水号均带随机后缀现造，不依赖共享种子库；`try / finally` 无条件停止自启子进程（`destroy()` + `waitFor(10s)`）、`DROP DATABASE IF EXISTS` 并递归删临时目录。
3. **禁止触碰生产库与真实资金**：严禁连非 `*_test` 数据库；严禁发起任何真实微信支付/退款/外部承运商请求（真实外部渠道全部划归 `L6` 门禁，不在 Phase 4.1 伪造）。
4. **避免重复现有强覆盖**：不重复 `CommandActorMatrixTest`（784 观测点）、`Legacy*IT`（17 项存量清仓返仓并发）、`SpringMySqlBrowserE2EIT`（B001–B011 Web E2E）已覆盖的同路径测试。

---

## 2. 工作包排期与覆盖总览（44 条业务用例：31 P0 + 10 P1 + 3 P2；另含 `WP-P0-09` 2 项门禁收口配套任务）

| 优先级 | 工作包 | 用例 / 任务编号 | 覆盖不变量与核心缺口 | 复用载体 |
|---|---|---|---|---|
| **P0** | **WP-P0-01 认证、多租户隔离与脱敏** | `RBAC-01`, `RBAC-02`, `RBAC-05`, `RBAC-07` | 伪造头/登出/`PC_STOREFRONT_ENABLED=false`、跨商家 403/404 防枚举、自审回避与 Maker-Checker、看板物理缺席与 PII/成本脱敏 | Carrier-A |
| **P0** | **WP-P0-02 商家准入、动态 RBAC 与账号治理** | `A-01`, `A-02`, `A-03`, `I-03` | 入驻驳回重提/唯一收款户、动态子集授权/并发撤权/旧幂等键 403、商家暂停放行存量履约、账号停用/并发末位 `ADMIN` 保底 | Carrier-A + B |
| **P0** | **WP-P0-03 批发混批、银行对公与微信 UNKNOWN** | `B-01`, `F-01`, `F-02`, `F-03`, `F-04` | 阶梯价/混批/改价锁价（含 `F-LC-01`）、对公水单≠到账/核验/跨单流水互斥、`claimBank`+迟到款冲正（含 `FIND-DEF-06`）、`LIVE_MODE` 禁模拟器、微信 120s 保护窗 `UNKNOWN` 与并发回调 | Carrier-A + B |
| **P0** | **WP-P0-04 企业清仓议价抢购与返仓守恒** | `C-01`, `C-02`, `C-03` | `TAKE_ALL` 议价转单+双买家并发抢单不耗败方报价、`PIECE` 退货自动下架+返仓配额+33+33+34 分币守恒、留货仅退款零返仓（`F-LC-08`） | Carrier-A + B |
| **P0** | **WP-P0-05 公司仓、自提并发与面单 UNKNOWN** | `D-01`, `D-02`, `D-03`, `D-04` | 分批发货/单次改单号/累计签收、双店员并发核销同码+429+`extendPickup`+`F-LC-07`（子场景 `B-04b`）、双员工并发防超发、面单 `UNKNOWN`+`FIND-DEF-01` | Carrier-A + B |
| **P0** | **WP-P0-06 供应商代发全链与并发隔离** | `E-01`, `E-02`, `E-03` | 混合单自动拆派/门户与 ERP 发货/脱敏隔离/对账 CSV、门户 vs ERP 并发抢发与退款互斥、移出成员/停用/轮换吊销密钥与 429 | Carrier-A + B |
| **P0** | **WP-P0-07 售后仲裁、多轮开票红冲与对账** | `G-01`, `G-03`, `G-04`, `H-01`, `H-02`, `F-05` | `RETURN_REFUND` 验货拒收/申诉/双仲裁、`refund.cancel`+`Finding-G1` 回归、多池并发与尾差、多轮蓝红冲+撤权禁下 PDF、开票/退款锁序并发、`finance.reconcile` 双模式与 6 类边界 | Carrier-A + B |
| **P0** | **WP-P0-08 进程冷重启与幂等恢复基线** | `I-01`, `I-04` | **Spring Boot + MySQL 进程冷停止重启恢复**（Session/撤权/密钥吊销/回执/Outbox/微信发货/租约）、并发同键收敛与 `/api/command-receipts` 只读恢复 | Carrier-A + B |
| **P0（配套）** | **WP-P0-09 门禁防假绿与孤儿测试收口** | `GATE-01`, `GATE-02` | `FIND-GATE-01`（5 个 `Assumptions.assumeTrue` MySQL IT 收口为 fail-fast）与 `FIND-GATE-02`（孤儿测试 `fe-mp-ui-invoice-history-193-194.test.mjs` 正式接入 `test:fe-all` 与 CI） | Failsafe / npm 门禁 |
| **P1** | **WP-P1 扩展边界、运维与容量采样** | `A-04`, `C-04`, `D-05`, `E-04`, `G-05`, `G-06`, `H-04`, `I-05`, `I-06`, `PERF-01` | Mode-A 全开关矩阵、清仓修订与预约（含 `F-LC-06`）、微信拆单发货重试、代发退款对账、微信 `ABNORMAL` 线下收口、双 7 天超窗、两步红冲 `Finding-H1`、双实例租约/`Finding-I3`/回调防伪、PII 轮换与备份恢复、`FIND-DEF-04` 千级容量基线 | Carrier-A + B + C |
| **P2** | **WP-P2 已知缺陷/待决策锁定锚点** | `RBAC-12`, `RBAC-13`, `RBAC-14` | 锁定 `F-ROLE-01`（待审商品图）、`F-ROLE-03`（供应商探测预言机）、`F-ROLE-02`（`platform.role.manage` 待业务拍板），修复后翻转断言 | Carrier-B |

---

## 3. P0 可执行验收用例明细（31 条，均含 11 项必填要素）

> **统一前置与清理说明**：除特殊环境变量外，所有用例均在 `p4acc_p41_<id>_<8hex>_test` 独立 MySQL 8 库经 Flyway `V1–V8` 冷迁移运行，并在 `try/finally` 中停服、删库、删临时 `DATA_DIR`（以下各用例“清理与重复执行策略”仅额外注明特有清理项）。

### WP-P0-01：认证、多租户隔离与脱敏

#### `RBAC-01`（P0 | Carrier-A）匿名伪造身份头拦截、会话登出失效与商城关闭代注册门禁
- **对应业务规则**：仅认服务端 `Session` Bearer Token，忽略伪造头；登出立即吊销；`PC_STOREFRONT_ENABLED=false` 时关闭公开注册，仅允许 `ADMIN`/`platform.role.manage`/`merchant.staff.manage` 代建。
- **测试前置数据**：隔离库冷启动；引导 `admin`、普通买家 `buyer1`、活跃商家店主 `ownerA(merA)`。
- **参与身份及作用域**：游客（匿名）、`buyer1`（个人买方）、`ownerA`（`MERCHANT:merA`）、`admin`（`PLATFORM:ADMIN`）。
- **完整 API 请求序列**：1) 游客带伪造头 `X-User-Id`/`X-Role: ADMIN` 调 `GET /api/me`、`GET /api/query?view=orders&scope=platform`、`POST /api/commands/platform.roles`；2) 游客带短 Token(<40 字符)及随机 64 位 Token 调 `/api/me`；3) 游客调公开 `/api/health`、`/api/categories`、`/api/catalog`；4) `buyer1` 登录得 `tok1` → `/api/me` → `POST /api/auth/logout` → 复用 `tok1` 调 `/api/me` 与 `cart.change`；5) 切 `PC_STOREFRONT_ENABLED=false` 重启：游客/`buyer1`/`ownerA`/`admin` 分别调 `POST /api/auth/register`。
- **HTTP 状态及错误码断言**：步 1–2 全 `401 UNAUTHORIZED`；步 3 `200`；步 4 登出 `200`，复用 `tok1` 全 `401 UNAUTHORIZED`；步 5 游客与 `buyer1` `403 PC_STOREFRONT_DISABLED`，`ownerA` 与 `admin` `200`。
- **业务状态断言**：`Session.revoked=true`；失败注册零新增账号；受控代注册新账号无后台角色。
- **数据库与业务不变量断言**：`aggregate_snapshot(Session)` 对应 `SHA2(tok1,256)` 载荷 `revoked=true`；失败注册前后 `UserAccount` 与 `unique_claim(login)` 行数不变；`401` 路径 `CommandReceipt` 新增 0 行。
- **幂等及并发要求**：`logout` 二次调用返 `401`；双线程并发同登录名 `register` 仅 1 成功、另 1 返 `422 LOGIN_ALREADY_EXISTS` 或 `409 UNIQUE_CLAIM_CONFLICT`。
- **清理与重复执行策略**：通用策略（每次重启回收前序 JVM）。
- **对应源码及历史证据**：`PublicRouteHandler.java:85-87,153-192`、`IdentityCases.java:95-199`；现有 L2 `DedicatedHttpContractTest`、L3 File `http_acceptance.py`，缺 MySQL 下 `PC_STOREFRONT_ENABLED=false` 全路径验收。

#### `RBAC-02`（P0 | Carrier-A）跨商家全链路多租户隔离（写/列表 403 vs 单资源/凭证/面单防枚举 404）
- **对应业务规则**：商家域写操作与列表跨店恒返 `403 FORBIDDEN`；单资源/凭证/订单图/轨迹/面单跨店恒返 `404 NOT_FOUND` 防枚举；禁引用他店供应商与自提点。
- **测试前置数据**：两家独立活跃商家 `merA`（含商品 `offA`、自提点 `ppA`、供应商 `supA`、已付单 `ordA`、包裹 `shipA`、售后 `asA`、售后凭证 `evAsA`、已开发票 `invA` + PDF `evInvA`）与 `merB`（`ownerB`、自提点 `ppB`）。
- **参与身份及作用域**：`ownerA`（`MERCHANT:merA`）、`ownerB`（`MERCHANT:merB`）、`buyer1`。
- **完整 API 请求序列**：由 `ownerB` 攻击 `merA`：1) 跨店写 `merchant.storefront`/`pickupPointCreate`/`pickupPointUpdate`/`wholesale.create`/`reprice`/`listing.suspend`/`inventory.adjust`/`shipment.create`/`/api/pickup-code/lookup`/`shipment.pickup`/`correctTracking`/`aftersales.review`/`refund.request`/`supplier.create`/`setMembers`/`/api/suppliers/{supA}/api-key`/`role.create`/`merchant.member`；2) `ownerB` 建品引 `supplierId=supA`；买家买 `merA` 引 `pickupPointId=ppB`；3) 跨店读 `/api/query?scope=merchant&merchantId=merA`（9 视图）、`/api/dashboard?scope=merchant&merchantId=merA`、`/api/reports/supplier-reconciliation?merchantId=merA`；4) 跨店读 `/api/resources/*`（8 类）、`/api/evidence/{evAsA,evInvA}`、`/api/order-media/ordA/*`、`/api/shipments/shipA/tracking`、`POST /api/waybills/issue(merchantId=merB, orderId=ordA)`。
- **HTTP 状态及错误码断言**：步 1 与步 3 全 `403 FORBIDDEN`；步 2 引他店供应商 `422 SUPPLIER_MERCHANT_MISMATCH`、引他店自提点 `422 PICKUP_POINT_MERCHANT_MISMATCH`；步 4 全 `404 NOT_FOUND`。
- **业务状态断言**：`merA` 全聚合 `version`/`state` 零变更；`supA` 密钥未轮换。
- **数据库与业务不变量断言**：攻击前后 `merA` 全部 `aggregate_snapshot(aggregate_type,aggregate_id,version)` 100% 相同；`CommandReceipt`/`AuditEntry` 零新增 `ownerB -> merA` 提交。
- **幂等及并发要求**：`ownerB` 同幂等键重复越权仍返 `403` 且不落回执。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`AccessPolicy.java:98-153`、`ReadAccessPolicy.java:230-326`、`EvidenceCases.java:170-290`；现有 L2 `CommandActorMatrixTest`/`ScopedResponseContractTest`，缺真实 Spring+MySQL 跨店全矩阵。

#### `RBAC-05`（P0 | Carrier-A）自审回避与 Maker-Checker 双人复核全链路矩阵
- **对应业务规则**：商家成员兼任平台角色禁自审商家/商品（`403 SELF_APPROVAL_FORBIDDEN`）；商家员禁对自己买家单报价/审售后/验货/发起退款（`403 SELF_APPROVAL_FORBIDDEN`）；平台仲裁员涉买卖双方禁仲裁（`403 SELF_ARBITRATION_FORBIDDEN`）；财务禁处理本人买/卖单且退款确认禁止由 `refund.request` 同一人执行（`403 MAKER_CHECKER_REQUIRED`）。
- **测试前置数据**：自营商家 `merA(ownerA)`；双重冲突账号 `dualRev(REVIEWER+merA)`、`dualSup(SUPPORT+merA)`、`dualFin(FINANCE+merA)`；独立财务 `fin1`、`fin2`；买家 `buyer1`。
- **参与身份及作用域**：上述全部 7 账号。
- **完整 API 请求序列**：1) `dualRev` 调 `merchant.suspend`/`listing.review`/`listing.suspend(平台路径)`；2) `ownerA` 以买家对 `merA` 发起清仓询价并自调 `quotation.issue`，下单后自开售后并自调 `aftersales.review`/`inspect`/`refund.request`；3) `buyer1` 升级 `DISPUTED` 后 `dualSup` 调 `aftersales.review(DISPUTED)`；4) `buyer1` 下 `BANK` 单传水单，`dualFin` 调 `verifyBank`/`claimBank`/`closeUnpaid`（均拒），`fin1` 核验放行；5) `buyer1` 申票，`dualFin` 调 `invoice.issue`/`reject`（均拒），`fin1` 开票；6) 售后批准后 `fin1` 调 `refund.request` → `fin1` 自调 `refund.confirm`（拒）→ `fin2` 调 `refund.confirm`（过）；7) 模拟微信单 `fin1` 发起 `refund.request` → `fin1` 自调 `/api/wechat/refund`（拒）→ `fin2` 调 `/api/wechat/refund`（过）。
- **HTTP 状态及错误码断言**：步 1–2 `403 SELF_APPROVAL_FORBIDDEN`；步 3 `403 SELF_ARBITRATION_FORBIDDEN`；步 4–7 冲突操作全 `403 MAKER_CHECKER_REQUIRED`，独立合法操作 `200`。
- **业务状态断言**：仅独立第二人操作推进支付/开票/退款状态。
- **数据库与业务不变量断言**：`RefundOrder` 落库 `requestedBy == fin1 && authorizedBy == fin2`；全部 `403` 路径零 `CommandReceipt`/`unique_claim` 新增。
- **幂等及并发要求**：`fin2` 确认退款后被加入 `merA`，重放旧 `refund.confirm` 幂等键仍经 `receiptGuard` 拦 `403 MAKER_CHECKER_REQUIRED`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`MerchantOnboardingCases.java:161,222`、`AfterSalesRefundFlow.java:151-170`、`PaymentCases.java:244,301`、`InvoiceCases.java:183`；现有 L2 `Round4TradeAuthVerification`，缺 Spring+MySQL HTTP 全链。

#### `RBAC-07`（P0 | Carrier-A）防枚举 404 vs 403 精确矩阵、看板未授权键物理缺席与角色脱敏
- **对应业务规则**：买家 B 访问买家 A 12 类自有资源/写入口恒返 `404 NOT_FOUND`；`/api/dashboard` 按实时权限物理裁剪键（键缺席非 `null`）；`ResourceMaskingPolicy` 对买家/`SUPPORT` 隐 `supplierCostCents`，对纯 `FINANCE` 脱敏收货人/地址/手机号/供应商编号为 `***`。
- **测试前置数据**：买家 A（含代发+自提已付单、发票 PDF、水单、售后单）、买家 B、`REVIEWER`/`FINANCE`/`SUPPORT`/`ADMIN`、商家 `CATALOG`/`FULFILLMENT`/`AFTERSALES`。
- **参与身份及作用域**：上述 9 类身份。
- **完整 API 请求序列**：1) 买家 B 请求买家 A 12 类单资源与写入口（`/api/resources/*`、`/api/pickup-code/*`、`/api/order-media/*`、`/api/evidence/*`、`/api/orders/{id}/aftersales-pools`、`/api/shipments/{id}/tracking`、`payment.create/voucher`、`aftersales.open`、`invoice.request`、`/api/wechat/prepay`）；2) 买家 B 查 10 个后台 `view` 与 `/api/dashboard`；3) 4 类平台角色查 `/api/dashboard?scope=platform&window=30d`；4) 3 类商家员工查 `/api/dashboard?scope=merchant&merchantId=merA`；5) 买家 A、`SUPPORT`、`FINANCE`、商家 `FULFILLMENT` 读同一代发订单检查脱敏字段。
- **HTTP 状态及错误码断言**：步 1 全 `404 NOT_FOUND`；步 2 全 `403 FORBIDDEN`；步 3–5 `200 OK` 且均含 `Cache-Control: no-store`。
- **业务状态断言**：`REVIEWER` 看板不含财务/订单/售后键；`SUPPORT` 不含财务金额键；`FINANCE` 不含审核键；买家 A 与 `SUPPORT` `supplierCostCents==null`；纯 `FINANCE` 见 `receiver=="***"`/`address=="***"` 但因持 `platform.reconciliation.read` 可见成本。
- **数据库与业务不变量断言**：全流程纯只读，`aggregate_snapshot` 零写入。
- **幂等及并发要求**：重复查询零跨角色缓存污染。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`ReadAccessPolicy.java:39-342`、`ResourceMaskingPolicy.java:41-194`、`DashboardQueryService.java:77-250`；现有 L2 `ReadAccessMatrixTest`/`PlatformReadContractTest`，缺全角色 Spring+MySQL HTTP 实测。

---

### WP-P0-02：商家准入、动态 RBAC 与账号治理

#### `A-01`（P0 | Carrier-A）商家入驻驳回重提、唯一收款主体绑定与经营配置全链
- **对应业务规则**：单用户独占一商家（`unique_claim(merchantOwner)`）；审核驳回仅允许 `REJECTED -> merchant.resubmit`（不可传 `legalName`，锁定 `F-LC-03`）；审核通过绑定唯一归一化 `payeeRef`（`unique_claim(merchantPayee)`）并建 `Storefront`；公开店铺仅显启用自提点（锁定 `F-LC-04` `logoRef` 不可公开读现状）。
- **测试前置数据**：引导 `admin`、`reviewer(REVIEWER)`、`ownerA`、`ownerB`、`buyer`；允许全板块全卖家类型。
- **参与身份及作用域**：`admin`、`reviewer`（`PLATFORM`）、`ownerA`/`ownerB`（买方→`MERCHANT`）、`buyer`、游客。
- **完整 API 请求序列**：1) `ownerA` 上传 `qual1`/`qual2`(`QUALIFICATION`) 与 `logoImg`(`PRODUCT`) → `merchant.apply(k_apply)` 得 `merA`；2) 同 `k_apply` 同体重放、异体重放、新键二次申请；3) `reviewer` 驳回 `merA` → `REJECTED` 态调 `merchant.storefront`（拒）→ `ownerA` 带 `qual2` 调 `merchant.resubmit`（另测传 `legalName` 拒）→ `reviewer` 批准（`payeeRef=" ACCT-A01 "`）；4) `ownerB` 申请 `merB`，`reviewer` 用 `"acct-a01"` 批准（拒）；5) `reviewer` `merchant.sellerType(SELF_OPERATED)`；`ownerA` 调 `merchant.storefront(logoRef=logoImg)`、`pickupPointCreate`×2 + `pickupPointUpdate(停用第2个)`；6) 游客 `GET /api/shops/{merA}`、`buyer` `GET /api/evidence/{logoImg}`（锁定 `F-LC-04`）。
- **HTTP 状态及错误码断言**：同体 `200 replayed=true`；异体 `409 IDEMPOTENCY_CONFLICT`；二次申请与重复 `payeeRef` `409 UNIQUE_CLAIM_CONFLICT`；`REJECTED` 改店 `422 MERCHANT_NOT_ACTIVE`；传未知字段 `legalName` `422 UNKNOWN_FIELD`；`buyer` 读 `logoImg` `404 NOT_FOUND`。
- **业务状态断言**：`Merchant(merA): APPLIED -> REJECTED -> APPLIED -> ACTIVE(MERCHANT) -> ACTIVE(SELF_OPERATED)`；公开店铺仅见 1 启用网点。
- **数据库与业务不变量断言**：`aggregate_snapshot(Merchant,merA)` `state='ACTIVE', version=4`；`Storefront` 1 行；`unique_claim(merchantOwner/merchantPayee)` 唯一归属 `merA`；`ReviewRecord >= 3`。
- **幂等及并发要求**：`merchant.apply` 同键复放不递增 `version`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`MerchantOnboardingCases.java:105-390`、`MerchantPayeeBindings.java:30-75`；现有 `http_acceptance.py` 缺 `reject->resubmit` 与 `storefront`。

#### `A-02`（P0 | Carrier-A + B）商家动态 RBAC 授权、子集防提权、商品改价重审与并发即时撤权（合并 `RBAC-03`）
- **对应业务规则**：动态 `role.{create,update,binding}` 仅允本作用域 `PermissionCatalog` 码；非店主严格子集授权防提权且禁自绑；改预设角色拒 `422 PRESET_ROLE_IMMUTABLE`；`wholesale.reprice` 强转 `PENDING_REVIEW`；`listing.review` 校验 `expectedContentVersion` 防 TOCTOU；撤权递增 `PermissionRevision`，旧 Token 立即失效且**优先拦截历史成功 `Idempotency-Key` 重放与 `/api/command-receipts`**；多连接并发撤权与写命令线性一致零死锁。
- **测试前置数据**：活跃商家 `merA(ownerA)`、员工 `staffMgr`、`staffOps`、审核员 `reviewer`、`admin`。
- **参与身份及作用域**：`ownerA`/`staffMgr`/`staffOps`（`MERCHANT:merA`）、`reviewer`/`admin`（`PLATFORM`）。
- **完整 API 请求序列**：1) 锁定 `F-LC-02` 现状：`GET /api/query?view=roles&scope=merchant&merchantId=merA` 返回 `[]`；`admin` 改预设 `REVIEWER`（拒）；2) `ownerA` 建 `roleMgr([merchant.staff.manage, merchant.wholesale.create, merchant.wholesale.edit, merchant.inventory.adjust])`、`roleOps([merchant.wholesale.create])`、`roleHigh([merchant.wholesale.create, merchant.aftersales.review])`；测跨作用域权限码与跨店建角；3) 绑 `staffMgr -> roleMgr`；`staffMgr` 试自绑（拒）、试绑超集 `roleHigh` 给 `staffOps`（拒）、绑子集 `roleOps` 给 `staffOps`（过）；4) `staffOps` 调 `wholesale.create(k_ws)` 得 `off1(v0)` → `reviewer` 错版本 `99` 审（拒）→ 正版本 `0` 批准 → `staffOps` 缺 `merchant.wholesale.edit` 调 `listing.suspend`/`wholesale.reprice`（拒）；5) `ownerA` 调 `wholesale.reprice`（`PUBLISHED -> PENDING_REVIEW, v1`，公开目录立隐）→ `reviewer` 正版本 `1` 复审 → `staffMgr` 下架 → `revise(v2)` → `resubmit` → 复审；6) `ownerA` 调 `role.binding(staffOps, enabled=false)` → `staffOps` 持旧 Token 调新 `wholesale.create`、重放旧 `k_ws`、查 `/api/command-receipts?command=wholesale.create&key=k_ws`、查列表与单资源；7) **Carrier-B 并发撤权（`CyclicBarrier(2)`×10 轮）**：`ownerA` 解除 `staffMgr` 绑定 vs `staffMgr` 调 `inventory.adjust`。
- **HTTP 状态及错误码断言**：改预设 `422 PRESET_ROLE_IMMUTABLE`；越域权限 `422 ROLE_PERMISSION_SCOPE_MISMATCH`；自绑 `403 SELF_ROLE_BINDING_FORBIDDEN`；提权 `403 PRIVILEGE_ESCALATION_FORBIDDEN`；错版本 `409 CONTENT_VERSION_CONFLICT`；撤权后新写/重放旧 `k_ws`/回执查询/列表全 `403 FORBIDDEN`，单资源 `404 NOT_FOUND`；并发 10 轮零死锁 500，撤权后必 `403`。
- **业务状态断言**：`Listing`: `PENDING_REVIEW(0)->PUBLISHED(0)->PENDING_REVIEW(1)->PUBLISHED(1)->SUSPENDED(1)->PENDING_REVIEW(2)->PUBLISHED(2)`；`PermissionRevision` 单调递增。
- **数据库与业务不变量断言**：`catalog_projection` 状态与价格与 `Listing`/`WholesaleOffer` 实时同步；撤权后重放零修改 `CommandReceipt`、零新增 `AuditEntry`。
- **幂等及并发要求**：`role.binding` 同键重放不建重复行；重码建角 `409 ROLE_CODE_CONFLICT`；10 轮 `CyclicBarrier(2)` 并发撤权无未收敛死锁。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`AuthorizationCases.java:48-243,457-478`、`ListingLifecycleCases.java`、`CaseSupport.java:318-323,402-412`；补齐动态 RBAC + 撤权回执守卫真实 MySQL L4 空白。

#### `A-03`（P0 | Carrier-A）商家冻结与恢复边界隔离（阻断新品/新单、放行存量履约与解绑，合并 `RBAC-09`）
- **对应业务规则**：`merchant.suspend` 后立即隐藏公开店铺与目录并阻断建品/改价/调库/新自提点/加员工/加供应商/新下单（`422 MERCHANT_NOT_ACTIVE`），**但必须保留存量已付订单发货/自提核销/售后审核/店铺公告编辑/解绑员工/吊销供应商密钥能力**；收款户占位保留不释放；`merchant.restore` 后恢复。
- **测试前置数据**：活跃商家 `merA` 含上架品 `offPub`、待审品 `offPend`、已付待发单 `ordPaid`、已付自提备货单 `shipPick`、待审售后 `asOpen`、供应商 `supA`。
- **参与身份及作用域**：`reviewer(REVIEWER)`、`ownerA(MERCHANT:merA)`、`buyer`、游客。
- **完整 API 请求序列**：1) `reviewer` 调 `merchant.suspend(merA)`；2) 验证游客 `GET /api/shops/merA`(404)、`/api/catalog?merchantId=merA`(空)、`buyer` 预览下单(422)、`ownerA` 调 `wholesale.create`/`reprice`/`inventory.adjust`/`pickupPointCreate`/`supplier.create`/`role.binding(true)` 全部被拒；3) 锁定 `F-LC-05`：`reviewer` 调 `listing.review(offPend, approve=false)`；4) 存量保留项验证：`ownerA` 对 `ordPaid` 发货+`buyer` 签收完单、`shipment.pickup(shipPick)`、`aftersales.review(asOpen)`、`merchant.storefront`、`role.binding(false)`、`supplier.revokeApiKey(supA)` 全部成功；5) `reviewer` 调 `merchant.restore(merA)` → 公开目录、新下单与 `listing.review(offPend)` 恢复。
- **HTTP 状态及错误码断言**：步 2 全 `422 MERCHANT_NOT_ACTIVE`（公开店铺 `404`）；步 3 修复 `F-LC-05` 前 `422 MERCHANT_NOT_ACTIVE`；步 4–5 全 `200`。
- **业务状态断言**：`Merchant`: `ACTIVE->SUSPENDED->ACTIVE`；存量 `ordPaid` 在暂停期间 `ACTIVE->COMPLETED`。
- **数据库与业务不变量断言**：暂停后 `catalog_projection.merchant_state` 全为 `'SUSPENDED'`，恢复后全 `'ACTIVE'`；`unique_claim(merchantPayee)` 暂停期保持不释。
- **幂等及并发要求**：`suspend`/`restore` 同键幂等；已 `SUSPENDED` 新键再暂停返 `422 INVALID_MERCHANT_STATE`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`MerchantState.java:46-56`、`MerchantOnboardingCases.java:277-370`、`ListingLifecycleCases.java:108-109`。

#### `I-03`（P0 | Carrier-A + B）账号停用/恢复、末位 `ADMIN` 并发保底与买家自助注销全链（合并 `RBAC-04`）
- **对应业务规则**：`platform.userStatus` 仅 `ADMIN`，禁自停（`403 SELF_DISABLE_FORBIDDEN`）、禁改他 `ADMIN`（`422 ADMIN_CANNOT_BE_CHANGED_HERE`）；停用立即使旧 Session 返 `403 ACCOUNT_DISABLED`（重密码登 `401 INVALID_CREDENTIALS`、微信登 `403 ACCOUNT_DISABLED`）；末位 `ADMIN` 不可解绑或注销（`409 LAST_ADMIN_CANNOT_BE_REMOVED`）；自注销须无活跃义务（`409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`）且非商家/供应商成员（`409 MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE`），匿名化并释放 `login`/`wechatOpenId`。
- **测试前置数据**：`admin1`、`admin2`、`bActive`(待付单)、`bClean`(已完成单无挂起义务)、`mStaff`(活跃商家成员)。
- **参与身份及作用域**：上述 5 账号。
- **完整 API 请求序列**：1) `admin1` 尝试停用自己（拒）、停用 `admin2`（拒）、`platform.roles(admin2,[])`（拒）；2) `admin1` 用 `role.binding(admin2, ADMIN, false)` 解绑后，尝试自解绑及自注销（均拒）；3) `admin1` 停用 `bClean` → `bClean` 持旧 `tok1` 调 `/api/me`/写命令（拒）与密码重登（拒）；4) **观测 `Finding-I2`**：`admin1` 恢复 `bClean(enabled=true)`，记录 `tok1` 恢复可用现状；5) `bActive` 与 `mStaff` 调 `identity.deleteAccount(DELETE)`（均拒）；`bClean` 错确认词（拒）→ 正确认词 `DELETE` 注销成功 → `tok1` 失效 `401` → `admin1` 试恢复已注销账号（拒）→ 原登录名重新 `register` 得新 `userId`（查旧单 404）；6) **Carrier-B 并发末位保底（`CyclicBarrier(2)`）**：复绑 `admin2` 后两管理员并发互相解绑 `ADMIN`。
- **HTTP 状态及错误码断言**：自停 `403 SELF_DISABLE_FORBIDDEN`；改他 `ADMIN` `422 ADMIN_CANNOT_BE_CHANGED_HERE`；末位管理员 `409 LAST_ADMIN_CANNOT_BE_REMOVED`；停用旧会话 `403 ACCOUNT_DISABLED`；密码重登 `401 INVALID_CREDENTIALS`；有义务 `409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`；商家成员 `409 MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE`；错确认词 `422 INVALID_CONFIRMATION`；并发互解绑至多 1 成功、另 1 `409 LAST_ADMIN_CANNOT_BE_REMOVED` 或 `403 FORBIDDEN`。
- **业务状态断言**：活跃 `ADMIN` 始终 `>= 1`；注销后 `login="deleted_<id>"`、`Session.revoked=true`、`InvoiceProfile=DELETED`、`Cart` 清空。
- **数据库与业务不变量断言**：`unique_claim(login)` 释放并绑定新 `userId`；历史订单归属旧 `bClean` 不被篡改。
- **幂等及并发要求**：`RoleDefinition(ADMIN)` 行锁串行化双解绑零死锁。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`IdentityCases.java:201-355`、`AuthorizationCases.java:184-188,480-502`；补齐 `platform.userStatus` + 并发双解绑 + HTTP 自注销空白。

---

### WP-P0-03：批发混批、银行对公与微信 UNKNOWN

#### `B-01`（P0 | Carrier-A）批发阶梯价、同店混批、进货车原子批量与权威计价（含 `B-01b` 锁定 `F-LC-01`）
- **对应业务规则**：服务端权威计价（拒未知字段 `422 UNKNOWN_FIELD` 与浮点 `422 FLOATING_POINT_NOT_ALLOWED`）；一单限一商一板块；批发不支持议价（`checkout.preview` 带 `quotationId` 返 `422 WHOLESALE_QUOTATION_NOT_SUPPORTED`）；`cart.batchChange` 整批原子回滚；改价后旧 `CheckoutQuote` 返 `409 CHECKOUT_CHANGED_REPREVIEW`；`B-01b` 锁定 `F-LC-01`（`MOQ=5, step=2` 遇 `waiveSkuMinimum=true` 凑混批被拒现状）。
- **测试前置数据**：`merA` 配混批 `mixQty(QUANTITY, min=10, waiveSkuMinimum=true, "件")` 与 `mixAmt(AMOUNT, min=20000, waive=false)`，上架 `sku1(MOQ=6,step=2,tiers={1:1200,10:1000},fee=500)`、`sku2(MOQ=6,step=2,price=1500,fee=800)`、`skuOdd(MOQ=5,step=2,mixQty)`、`skuAmt(mixAmt)`、`lotC`(清仓)；`merB` 上架 `skuB`。
- **参与身份及作用域**：`buyer`、`buyerOdd`、`ownerA`、`reviewer`。
- **完整 API 请求序列**：1) 负向：`checkout.preview` 注入 `unitPriceCents:1` / 浮点 `quantity:1.5` / 跨店 `sku1+skuB` / 跨板块 `sku1+lotC` / 批发带 `quotationId` / 低于 MOQ / 错步进 / 未达混批门槛；2) `cart.batchChange([{sku1,+4},{sku2,+6}])`（同键重放不翻倍）+ 混入下架 SKU 测整批回滚；3) `GET /api/cart` 校验 `canCheckout=true` 与合并运费 `max(500,800)=800` → `checkout.preview(fromCart=true)` 得 `quote1(14600)`；4) `ownerA` `wholesale.reprice(sku1 -> {1:1100,10:950})` + `reviewer` 审核 → 用旧 `quote1` 调 `order.place`（拒 `409`）→ 重新预览 `quote2(14200)` → `order.place` 得 `ordB1` 并验证购物车扣减与阶梯价跃迁（`sku1×10 @ 950`）；5) **`B-01b`（`F-LC-01` 锚点）**：`buyerOdd` 加 `skuOdd×7` 单选可结算 → 再加 `sku2×2` 混批调 `/api/cart` 与 `checkout.preview`（修复前记录 `422 INVALID_PURCHASE_STEP`，修复后翻转断言 `200`）。
- **HTTP 状态及错误码断言**：未知字段 `422 UNKNOWN_FIELD`；浮点 `422 FLOATING_POINT_NOT_ALLOWED`；跨店 `422 ONE_MERCHANT_PER_ORDER`；跨板块 `422 ONE_SCENE_PER_ORDER`；批发询价 `422 WHOLESALE_QUOTATION_NOT_SUPPORTED`；门槛不足 `422 MIXED_THRESHOLD_NOT_MET`；旧报价 `409 CHECKOUT_CHANGED_REPREVIEW`。
- **业务状态断言**：`ordB1(PENDING_PAYMENT, goodsCents=13400, freightCents=800, totalCents=14200)`；`Cart` 对应已成交行清零。
- **数据库与业务不变量断言**：`InventoryItem(sku1/sku2)` 精确预占 `4/6`；`catalog_projection.available_qty` 同步扣减；`unique_claim(checkoutQuote)` 唯一；`dashboard_order_fact` 写入 `PENDING_PAYMENT`。
- **幂等及并发要求**：`order.place` 同键复放不双占库；新键复用 `quote2` 返 `409 UNIQUE_CLAIM_CONFLICT`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`WholesaleOffer.java:122-145`、`MixedBatchPolicy.java:25-65`、`CheckoutCases.java:85-350,470-568`、`RecordJsonCodec.java`。

#### `F-01`（P0 | Carrier-A）对公银行转账全闭环：自营限定、水单≠已付、驳回重传、双人核验、流水互斥与 `closeUnpaid`（合并 `B-02`）
- **对应业务规则**：`BANK` 仅 `SELF_OPERATED`；上传水单不置已付；核验须独立财务（禁自核）且校验金额/收款主体/到账时间；流水号大小写归一化跨单互斥（`unique_claim(paymentProvider)`）；买家中途取消入 `CLOSING` 不释库，须 `payment.closeUnpaid` 核实未收款后释放。
- **测试前置数据**：`BANK_TRANSFER_ENABLED=true`；自营 `merSelf(payeeRef="SELF-BANK-001")` 与工厂 `merFac`；订单 `ordFac`、`ordOk(10500)`、`ordDup(10500)`、`ordClose(10500)`。
- **参与身份及作用域**：`buyer`、`ownerSelf`(兼授 `FINANCE` 测防自核)、`fin1`、`fin2`。
- **完整 API 请求序列**：1) 对 `ordFac` 调 `payment.create(BANK)`（拒）；2) 对 `ordOk` 建 `BANK` 单 → 传水单 `v1` → 断言订单仍 `PENDING_PAYMENT` 且发货被拒（`422 ORDER_NOT_FULFILLABLE`）；3) `ownerSelf` 自核（拒）→ `fin1` 驳回 `v1` → `buyer` 重传两张水单 `v2`/`v3`；4) `fin1` 错金额 `10499` / 错收款户 / 未来时间核验（均拒）→ 正参数 `bankReference="CMB-2026-001"` 核验 `v2` 通过（`v3` 自动 `CLOSED`）；5) 对 `ordDup` 传水单并用 `"  cmb-2026-001  "` 核验（拒）；6) 对 `ordClose` 传水单 → `buyer` 调 `order.cancel`（`CLOSING` 锁库）→ `fin1` 调 `payment.closeUnpaid` 释库关单。
- **HTTP 状态及错误码断言**：非自营 `422 BANK_SELF_OPERATED_ONLY`；自核 `403 MAKER_CHECKER_REQUIRED`；错金额/户 `422 PAYMENT_FACT_MISMATCH`；未来时间 `422 INVALID_BANK_RECEIVED_TIME`；跨单大小写流水 `409 UNIQUE_CLAIM_CONFLICT`。
- **业务状态断言**：`v1=REJECTED`, `v2=VERIFIED`, `v3=CLOSED`, `ordOk=ACTIVE/PAID`, `ordDup=PENDING_PAYMENT`, `ordClose=CANCELLED`。
- **数据库与业务不变量断言**：`unique_claim(paymentProvider)` 仅绑 `pay_ordOk`；`InventoryItem` 精准扣减 `ordOk`、保留 `ordDup` 预占、释放 `ordClose` 预占；`dashboard_{order,payment}_fact` 与主聚合一致。
- **幂等及并发要求**：`verifyBank` 同键重放 `replayed=true` 不双扣库；新键再审 `v2` 返 `422 VOUCHER_ALREADY_REVIEWED`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`PaymentCases.java:80-282,377-465`；`http_acceptance.py` 此前未测 `verifyBank(approve/reject)`。

#### `F-02`（P0 | Carrier-A）无水单 `payment.claimBank`、迟到款 `PAYMENT_EXCEPTION` 立即释库与双人 `payment.reverseLate` 冲正（合并 `G-02`）
- **对应业务规则**：无待审水单时独立财务可 `claimBank`（有待审水单拒 `422 VOUCHER_REVIEW_REQUIRED`）；已取消/超时单迟到实收转 `PAYMENT_EXCEPTION / CAPTURED_EXCEPTION` 且立即释放预占绝不扣货；财务 1 调 `payment.reverseLate` 建 `late_<orderId>` → 财务 2 调 `refund.confirm` 冲正归零转 `CANCELLED / REFUNDED_EXCEPTION`；同步观测 `FIND-DEF-06`（关 `BANK_TRANSFER_ENABLED` 报 `422 BANK_CHANNEL_DISABLED`）。
- **测试前置数据**：自营 `merSelf` 3 笔订单：`ordNoVouch`(无支付单)、`ordHasVouch`(有待审水单)、`ordLate`(已 `order.cancel` 转 `CANCELLED`)。
- **参与身份及作用域**：`buyer`、`ownerSelf`、`fin1`(Maker)、`fin2`(Checker)。
- **完整 API 请求序列**：1) `fin1` 对 `ordHasVouch` 调 `claimBank`（拒）；2) `fin1` 对 `ordNoVouch` 调 `claimBank` 通过 → 换新流水再认领同单（拒）；3) `fin1` 对已 `CANCELLED` 的 `ordLate` 调 `claimBank` → 断言 `ordLate(PAYMENT_EXCEPTION / CAPTURED_EXCEPTION)` 且库存不扣、不可常规 `aftersales.open`、不可 `shipment.create`；4) `fin1` 调 `payment.reverseLate(ordLate)` 得 `late_<ordLate>` → `fin1` 自调 `refund.confirm`（拒）→ `fin2` 错金额（拒）→ `fin2` 全额 `refund.confirm` 通过。
- **HTTP 状态及错误码断言**：待审互斥 `422 VOUCHER_REVIEW_REQUIRED`；同单异号 `422 SECOND_PAYMENT_NEEDS_RECONCILIATION`；异常单开售后 `422 ORDER_NOT_PAID`；异常单发货 `422 ORDER_NOT_FULFILLABLE`；自核退款 `403 MAKER_CHECKER_REQUIRED`；错额 `422 REFUND_FACT_MISMATCH`。
- **业务状态断言**：`ordLate: CANCELLED -> PAYMENT_EXCEPTION(CAPTURED_EXCEPTION) -> CANCELLED(REFUNDED_EXCEPTION)`，净资金留存严格为 `0`。
- **数据库与业务不变量断言**：`StockReservation(ordLate)=RELEASED`；`InventoryItem.onHand` 与 `sold` 不因迟到款扣减或退款虚增；`dashboard_payment_fact` 与 `dashboard_refund_fact` 抵消为 `0`、`GMV` 不计异常取消单。
- **幂等及并发要求**：双财务不同键并发 `payment.reverseLate` 收敛同 `late_<ordLate>` 不双开。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`PaymentCases.java:283-350,403-421`、`AfterSalesCases.java:320-359`；此前 L3/L4 HTTP 为 0 覆盖。

#### `F-03`（P0 | Carrier-A）`LIVE_MODE` 物理禁模拟器、模拟微信支付全链、关单适配器强约束与重启恢复（合并 `B-03a`）
- **对应业务规则**：`LIVE_MODE=true` 启动期物理阻断 `TEST` 与一切模拟器；`/api/wechat/prepay` 不置已付；模拟器拒收外部 `/api/wechat/notify/*`（`422 WECHAT_SIMULATOR_NOTIFICATION_REJECTED`）；微信 `CLOSING` 严禁走 `payment.closeUnpaid`（`422 CHANNEL_CLOSE_ADAPTER_REQUIRED`），必须走 `/api/wechat/close`。
- **测试前置数据**：子检查 A（启动门禁 2 组 `LIVE_MODE=true` 冲突配置）；子检查 B（`LIVE_MODE=false, WECHAT_PAY_SIMULATOR_ENABLED=true, TEST_PAYMENTS_ENABLED=false`），两笔订单 `ordPay`、`ordCancel`。
- **参与身份及作用域**：`buyer`、`otherBuyer`、`fin1`。
- **完整 API 请求序列**：1) 验证 `LIVE_MODE=true` 叠加 `TEST` 或 `WECHAT_PAY_SIMULATOR_ENABLED=true` 均启动非 0 退出；2) 正常沙箱栈：`GET /api/health` 核实 `wechatPaySimulator=true, wechatPayments=false`；匿名发 `POST /api/wechat/notify/default`（拒）；3) `ordPay`：`payment.create(WECHAT)` → `/api/wechat/prepay`(`signType="SIMULATED"`, 仍 `PENDING_PAYMENT`) → `otherBuyer` 调 `/api/wechat/simulator/pay`（`404`）→ `buyer` `FAIL`（仍待付）→ `SUCCESS`×2（幂等，审计含演示标记）→ 已付再 `FAIL`（拒）；4) `ordCancel`：`prepay` → `order.cancel`（`CLOSING` 仍锁库）→ `fin1` 调 `payment.closeUnpaid`（拒）→ `/api/wechat/close` 释库关单；5) 冷重启 fat-jar 后复查与 `/api/wechat/query` 一致。
- **HTTP 状态及错误码断言**：外部回调 `422 WECHAT_SIMULATOR_NOTIFICATION_REJECTED`；越权 `404 NOT_FOUND`；已付再败 `422 WECHAT_ORDER_PAID`；错用关单 `422 CHANNEL_CLOSE_ADAPTER_REQUIRED`。
- **业务状态断言**：`ordPay=ACTIVE/PAID`，`ordCancel=PENDING_PAYMENT->CLOSING->CANCELLED`。
- **数据库与业务不变量断言**：`unique_claim(wxPayment)` 与 `unique_claim(paymentProvider)` 唯一；`StockReservation(ordPay)=CONFIRMED`, `(ordCancel)=RELEASED`。
- **幂等及并发要求**：`simulator/pay`、`/api/wechat/query`、`/api/wechat/close` 重复调用幂等。
- **清理与重复执行策略**：通用策略（同步清理临时 `DATA_DIR/wechat-pay-simulator.json`）。
- **对应源码及历史证据**：`WechatPaymentCases.java:125-330`、`WechatPaySimulator.java`、`RuntimeWiring.java:299-317`。

#### `F-04`（P0 | Carrier-B）微信支付外部结果 `UNKNOWN`（120s 保护窗）、异步补偿与回调/查单并发入账（合并 `B-03b`）
- **对应业务规则**：非模拟器模式下 `prepayRequestedAt + 120s` 保护窗内查单 404 调 `/api/wechat/close` 必抛 `422 PAYMENT_RESULT_UNKNOWN` 严守 `CLOSING` 不释库；超时后双 404 安全释库；网关超时返回 `422 WECHAT_RESULT_UNKNOWN` 交 `WechatCompensationJob.sweep` 补偿；迟到 `SUCCESS` 转 `PAYMENT_EXCEPTION` 立即释库；回调与主动查单并发到达仅入账一次。
- **测试前置数据**：`IsolatedFulfillmentDatabase` 真实 MySQL 8 + 非模拟器可控 `WechatPayPort` 桩 + 可控 `Clock`；4 笔绑定 `openId` 的微信订单 `ordGuard`、`ordComp`、`ordLateWx`、`ordConcWx`。
- **参与身份及作用域**：`buyer`、`fin1`、`system:wechat`、`WechatCompensationJob`。
- **完整 API 请求序列**：1) `ordGuard`：`prepay(t0)` → `order.cancel(CLOSING)` → 桩返 404 → `t0+60s` 调 `/api/wechat/close`（被拒锁库）→ 推进至 `t0+125s` 调 `/api/wechat/close`（安全释库关单）；2) `ordComp`：桩抛超时 → `query` 失败留 `PENDING_PAYMENT` → 桩改 `SUCCESS` → `sweep()` 自动置 `ACTIVE/PAID`；3) `ordLateWx`：推进超 `expiresAt` 后 `sweep()` 得 `SUCCESS` → 转 `PAYMENT_EXCEPTION` 且 `StockReservation` 立即 `RELEASED`；4) **并发回调+查单（`CyclicBarrier(2)`×5 轮）**：对 `ordConcWx` 并发触发 `notification(SUCCESS)` 与 `query(SUCCESS)`。
- **HTTP 状态及错误码断言**：`t0+60s` `422 PAYMENT_RESULT_UNKNOWN`；故障期 `422 WECHAT_RESULT_UNKNOWN`；并发两路均成功且绝不报 `SECOND_PAYMENT_NEEDS_RECONCILIATION` 或 `500`。
- **业务状态断言**：`ordGuard` 窗内守 `CLOSING`/`RESERVED`，过窗转 `CANCELLED`/`RELEASED`；`ordLateWx` 转 `PAYMENT_EXCEPTION`/`RELEASED`；`ordConcWx` 仅扣一次库存。
- **数据库与业务不变量断言**：`ordConcWx` 的 `OutboxEvent(ORDER_PAID)` 与 `AuditEntry(WECHAT_PAYMENT_VERIFIED)` 均严格 `= 1`；库存扣减总计严格等于 `ordComp + ordConcWx`。
- **幂等及并发要求**：`CyclicBarrier(2)` 真实 MySQL 双连接 5 轮验证；篡改金额/`payerOpenId` 均返 `422 PAYMENT_FACT_MISMATCH`/`PAYMENT_PAYER_MISMATCH` 零写入。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`WechatPaymentCases.java:206-330`、`WechatCompensationJob.java`；此前 L4 MySQL 为 0 覆盖。

---

### WP-P0-04：企业清仓议价抢购与返仓守恒

#### `C-01`（P0 | Carrier-A + B）清仓整批（`TAKE_ALL`）披露建档、议价转单与多买家并发抢购最后 1 批
- **对应业务规则**：同商家 `assetRef` 忽略大小写全局唯一（`unique_claim(physicalAsset)`）；清仓禁入进货车、`TAKE_ALL` 数量恒为 1（总价不乘台数）；`quotation.issue` 禁商家成员自报（`403 SELF_APPROVAL_FORBIDDEN`）；**`quotation.accept` 不锁库存**；双买家并发 `order.place` 抢最后 1 批恰 1 胜出并写 `unique_claim(quotationUse)`，败方 `409 OUT_OF_STOCK` 且其报价保持 `ACCEPTED` 不被误消耗。
- **测试前置数据**：`ENABLED_SCENES=CLEARANCE,WHOLESALE`；活跃商家 `merA(ownerA, staffQuote)`、`reviewer`、`fin1`、`buyer1`、`buyer2`。
- **参与身份及作用域**：`ownerA`/`staffQuote`、`reviewer`/`fin1`、`buyer1`/`buyer2`。
- **完整 API 请求序列**：1) 建 `TAKE_ALL` 批 `lot1`（`assetRef="EQ-2026-001", qty=10台, price=500000, negotiable=true`）→ 重复 `" eq-2026-001 "`（拒）→ `reviewer` 审核上架；2) 负向：`cart.change(lot1)`（拒）、`preview(qty=2)`（拒）、`staffQuote` 自询自报（拒）、`buyer2` 越权接受 `buyer1` 报价（拒）；3) `buyer1`/`buyer2` 分别询价 → 商家分别报价 `420000`/`430000` → 双方均 `quotation.accept` → 断言 `InventoryItem.reserved==0, catalog.available==1`；4) **双买家并发抢购（`CyclicBarrier(2)`）**：各自 `checkout.preview(quotationId)` 后并发 `order.place` → 校验恰 1 胜出（`Quotation=CONSUMED`）、1 败（`409 OUT_OF_STOCK` 且 `GET /api/resources/quotes/{qLose}` 仍 `ACCEPTED`）；5) 胜方再复用 `qWin` 预览（拒）→ 完成付款发货签收。
- **HTTP 状态及错误码断言**：重资产 `409 UNIQUE_CLAIM_CONFLICT`；入车 `422 CLEARANCE_DIRECT_BUY_ONLY`；`qty=2` `422 TAKE_ALL_REQUIRES_ONE_LOT`；自报 `403 SELF_APPROVAL_FORBIDDEN`；越权接单 `404 NOT_FOUND`（`QuotationCases.java:149` 经 `authorization.owner` 防 ID 枚举；另 `checkout.preview` 误用他人报价返 `422 QUOTE_NOT_OWNED`）；并发 `{200, 409 OUT_OF_STOCK}`；复用已耗报价 `422 QUOTE_EXPIRED_OR_UNAVAILABLE`。
- **业务状态断言**：成交价按议价单而非标牌价且不乘 10 台；`InventoryItem` 终态 `onHand=0, reserved=0, sold=1`。
- **数据库与业务不变量断言**：`TradeOrder` 仅 1 行；`unique_claim(quotationUse)` 仅绑定胜方 `qWin -> ordWin`；`catalog_projection.available_qty == 0`。
- **幂等及并发要求**：`CyclicBarrier(2)` 真实 MySQL 行锁串行化零死锁。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`ClearanceListingFlow.java`、`QuotationCases.java:50-190`、`CheckoutCases.java:215-259,510-540`；此前全仓 0 条 `QuotationCases` 独立 MySQL 业务 IT。

#### `C-02`（P0 | Carrier-A）清仓按件（`PIECE`）`RETURN_REFUND` 自动下架、返仓配额核验再审与非整除分币尾差守恒
- **对应业务规则**：`PIECE` 仅单项同质资产；`RETURN_REFUND` 实退后：① `onHand` 不增，仅 `refundRestockQuota += qty`；② 清仓 `Listing` 自动 `PUBLISHED -> SUSPENDED`；③ `inventory.adjust(+delta)` 不得超 `refundRestockQuota`，合法返仓后须经 `listing.resubmit` + 独立 `listing.review` 再上架；④ 3 件总价 `100` 分议价按件分 3 次退款，实退严格 `33+33+34=100` 分。
- **测试前置数据**：自营商家 `merA(ownerA)`、`reviewer`、`fin1`、`fin2`、`buyer`。
- **参与身份及作用域**：上述 5 账号。
- **完整 API 请求序列**：1) **主路径 2A**：试建 2 项资产 `PIECE`（拒）→ 建单项 5 件 `lotPiece` 上架 → 买 5 件付款发货签收 → 申请 `RETURN_REFUND(2件)` → 商家通过 → 买家 `aftersales.return` → 验货前试 `refund.request`（拒）→ 商家 `aftersales.inspect(true)` → `fin1` `refund.request` → `fin1` 自确认（拒）→ `fin2` `refund.confirm(2000)` → 断言公开目录 404（已自动 `SUSPENDED`）、`inventory.adjust(+3)` 被拒 → `inventory.adjust(+2)` 成功 → `listing.resubmit` → `reviewer` 复审恢复上架；2) **子路径 2B**：3 件议价总价 `100` 分，串行 3 笔各 1 件退款并核验实退额严格为 `33 / 33 / 34` 分、订单转 `CLOSED`，第 4 笔被拒。
- **HTTP 状态及错误码断言**：非同质 `422 PIECE_REQUIRES_HOMOGENEOUS_ASSET`；未验货申退 `422 AFTERSALES_NOT_APPROVED`；自核 `403 MAKER_CHECKER_REQUIRED`；超额返仓 `422 CLEARANCE_CANNOT_REPLENISH`。
- **业务状态断言**：`AfterSalesCase`: `APPLIED->RETURN_REQUIRED->RETURN_IN_TRANSIT->APPROVED->REFUNDING->REFUNDED`；`Listing`: `PUBLISHED->SUSPENDED->PENDING_REVIEW->PUBLISHED`；`InventoryItem`: `(0,5,quota=0)->(0,5,quota=2)->(2,3,quota=0)`。
- **数据库与业务不变量断言**：实退后 `catalog_projection.listing_state='SUSPENDED', available_qty=0`，复审后 `'PUBLISHED', 2`；始终满足 `onHand + sold == 5`；子路径 2B `SUM(dashboard_refund_fact.amount_cents) == 100`。
- **幂等及并发要求**：`refund.confirm` 同流水跨单 `409 UNIQUE_CLAIM_CONFLICT`，同键重放不双叠配额；`inventory.adjust` 旧版本 `409 VERSION_CONFLICT`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`AfterSalesRefundFlow.java:181-290`、`InventoryItem.java:170-214`、`RefundBudget.java`。

#### `C-03`（P0 | Carrier-A）清仓留货仅退款零返仓守恒 & 未发货仅退款只加配额（锁定 `F-LC-08` 真相）
- **对应业务规则**：已签收留货 `REFUND_ONLY` 严禁增加 `refundRestockQuota` 或 `onHand`（防一物二卖）；未发货 `REFUND_ONLY` 实代码仅递增 `refundRestockQuota` 而不改 `onHand`（核实 `F-LC-08` 源码真相）。
- **测试前置数据**：商家 `merA` 上架 2 个 3 件 `PIECE` 批 `lotKeep`（签收后退 1 件）与 `lotUnship`（未发退 3 件）。
- **参与身份及作用域**：`buyer`、`ownerA`、`fin1`、`fin2`。
- **完整 API 请求序列**：1) `lotKeep` 全买→付→发→签收→1 件 `REFUND_ONLY` 退款确认 → `ownerA` 调 `inventory.adjust(+1)`（必拒）；2) `lotUnship` 全买→付（不发）→3 件 `REFUND_ONLY` 退款确认 → 查 `InventoryItem` 断言 `onHand==0, sold==3, refundRestockQuota==3` → 调 `inventory.adjust(+4)`（拒）→ 调 `inventory.adjust(+3)` 成功（`onHand==3, sold==0, quota==0`）。
- **HTTP 状态及错误码断言**：留货返仓与超配额补货均 `422 CLEARANCE_CANNOT_REPLENISH`。
- **业务状态与数据库断言**：`aggregate_snapshot(InventoryItem, lotKeep)` 严格 `onHand==0, refundRestockQuota==0`；`lotUnship` 调整前 `onHand==0, refundRestockQuota==3`。
- **幂等及并发要求**：`refund.confirm` 重放不双加配额。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`AfterSalesRefundFlow.java:207,264-266`、`ClearanceRefundStockConservationTest`（L2）。

---

### WP-P0-05：公司仓、自提并发与面单 UNKNOWN

#### `D-01`（P0 | Carrier-A）公司仓分批发货、单号单次更正、收货累计幂等与进程重启恢复
- **对应业务规则**：未付禁发（`422 ORDER_NOT_FULFILLABLE`）；分批发货禁超发（`422 OVERSHIP`）；签收前限改单号 1 次（二次 `422 TRACKING_CORRECTION_LIMIT_REACHED`，签收后 `422 SHIPMENT_TRACKING_LOCKED`）；`shipment.receive` 仅买家本人（他买家 `404 NOT_FOUND`），累计值幂等、禁回退/超收；冷重启后回执不双发。
- **测试前置数据**：自营 `mer1` 批发品 `L1(stock=10)`，买家 `buyer` 下单 6 件。
- **参与身份及作用域**：`buyer`、`otherBuyer`、`staffShip(merchant.order.ship)`、`fin1`、`admin`。
- **完整 API 请求序列**：1) 未付试发（拒）→ `TEST` 支付确认；2) 首批 `shipment.create(k_ship1, qty=2)` 得 `S1` + 同键重放；3) `correctTracking(S1)` 第 1 次过、第 2 次拒；4) 试超发 5 件（拒）→ 发余量 4 件得 `S2`；5) `otherBuyer` 调 `shipment.receive(S1)`（404）与读 `S1`（404）；6) `buyer` 签 `S1`：`1 -> 1(幂等) -> 0(拒) -> 3(拒) -> 2(RECEIVED)`；7) 签收后试改 `S1` 单号（拒）；8) 签 `S2(4)` → `O1=COMPLETED`；9) 冷重启 fat-jar 后重放 `k_ship1` 验证不双发。
- **HTTP 状态及错误码断言**：未付 `422 ORDER_NOT_FULFILLABLE`；超发 `422 OVERSHIP`；二次改单 `422 TRACKING_CORRECTION_LIMIT_REACHED`；签收后改单 `422 SHIPMENT_TRACKING_LOCKED`；他买家收货/查单 `404 NOT_FOUND`；回退 `422 INVALID_RECEIPT_QUANTITY`；超收 `422 OVER_RECEIPT`；重启重放 `200 replayed=true`。
- **业务状态与数据库断言**：`InventoryItem(onHand=4, reserved=0, sold=6)`；`Shipment` 严格 2 行；`dashboard_order_fact(COMPLETED, PAID, pending_shipment=0)`。
- **幂等及并发要求**：`shipment.create` 同键异载 `409 IDEMPOTENCY_CONFLICT`；重启后 `CommandReceipt` 持久保留。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`FulfillmentCases.java:132-270`、`Shipment.java:136-285`、`AccessPolicy.java`（owner 404）。

#### `D-02`（P0 | Carrier-A + B）门店自提快照冻结、429 限流、双店员并发核销、延期与 `F-LC-07` 锚点（合并 `B-04`）
- **对应业务规则**：自提 `freightCents=0` 且冻结网点快照；预览后停用网点阻断下单；8 位码仅存哈希，跨店反查拒且连错 8 次 `429 RATE_LIMITED`；双店员不同幂等键并发核销同一提货码须串行仅 1 胜出（`READY -> RECEIVED`）；支持 `extendPickup`；子场景 `B-04b` 锁定 `F-LC-07`（共享 `stockId` 预占覆盖反例）。
- **测试前置数据**：`mer1` 网点 `PP1`/`PP2`、核销员 `clerkA`/`clerkB`；`mer2(PP_M2, clerkM2)`；自提订单 `O_CONC(4件)`、`O_PART(分2批各2件)`。
- **参与身份及作用域**：`buyer`、`owner1`、`clerkA`/`clerkB`、`clerkM2`。
- **完整 API 请求序列**：1) 选 `PP_M2`（拒）与停用 `PP2` 后旧报价下单（拒）；2) 选 `PP1` 下单（`freight=0`）→ 改 `PP1` 地址 → 备货 `S_CONC`（验证快照不变）→ `buyer` 取 8 位码 `CODE1`（`clerkM2` 取码 `404`；`buyer` 调 `shipment.receive` 拒）；3) `clerkM2` 跨店反查 `CODE1`（拒）+ 错码至第 9 次触发 `429`；4) **Carrier-B 双店员并发核销（`CyclicBarrier(2)`×5 轮）**：`clerkA(kA)` 与 `clerkB(kB)` 并发 `shipment.pickup(S_CONC, CODE1)`；5) `O_PART` 分批核销 + `shipment.extendPickup` + 过期核销被拒；6) **子场景 `B-04b`（Carrier-B 锁定 `F-LC-07`）**：构造两 `Listing` 共享同 `stockId` 同单购买 `2+3` 后取消，目标不变量 `reserved==0`（修复前暴露 `reserved==2` RED 反例）。
- **HTTP 状态及错误码断言**：跨店网点 `422 PICKUP_POINT_MERCHANT_MISMATCH`；停用网点 `422 PICKUP_POINT_DISABLED`；自提走签收 `422 PICKUP_REQUIRES_HANDOVER`；爆破 `429 RATE_LIMITED`；并发双核销 `{200, 422 PICKUP_ALREADY_USED_OR_UNAVAILABLE 或 409 VERSION_CONFLICT}` 恰 1 胜；过期 `422 PICKUP_CODE_EXPIRED`。
- **业务状态与数据库断言**：`S_CONC` 终态 `RECEIVED`、`version=1`、载荷不含明文码；`O_CONC.received==4`（绝不为 8）；`OutboxEvent(GOODS_HANDED_OVER)` 仅 1 条。
- **幂等及并发要求**：`CyclicBarrier(2)` 5 轮零双核销；胜方同键复放 `200 replayed=true`。
- **清理与重复执行策略**：通用策略（独立实例隔离内存限流桶）。
- **对应源码及历史证据**：`PickupHandoverFlow.java:120-260`、`CheckoutCases.java:518-522`。

#### `D-03`（P0 | Carrier-B）双员工并发 `shipment.create` 防超发竞争与在途售后冻结发货
- **对应业务规则**：`TradeOrder FOR UPDATE` 保证并发发货 `sum(shipped) <= ordered`；在途售后 `refundBudget.held > 0` 阻塞新发货（`422 AFTERSALES_BLOCKS_NEW_SHIPMENT`）。
- **测试前置数据**：已付订单 `O_RACE(6件)`、`O_AS(6件，已发2件+未发2件在途售后)`。
- **参与身份及作用域**：`staffA`/`staffB`（`merchant.order.ship`）、`buyer`。
- **完整 API 请求序列**：1) **并发抢发（`CyclicBarrier(2)`×5 轮）**：两员工不同键并发对 `O_RACE` 发 6+6 件及 4+4 件；2) 对 `O_AS` 试发 2 件（拒）→ `buyer` `aftersales.withdraw` 后发货成功。
- **HTTP 状态及错误码断言**：步 1 每轮恰 1 `200` + 1 `422 OVERSHIP`；步 2 冻结 `422 AFTERSALES_BLOCKS_NEW_SHIPMENT`，撤回后 `200`。
- **业务状态与数据库断言**：每轮 `O_RACE` 仅 1 条 `Shipment` 且 `shipped==6`；`InventoryItem` 零二次扣减。
- **幂等及并发要求**：5 轮真实 MySQL 双连接并发无死锁。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`FulfillmentCases.java:148-215`、`TradeOrder.java:144-154`；此前缺 MySQL 并发防超发 IT。

#### `D-04`（P0 | Carrier-B）电子面单外部网关 `UNKNOWN`、撤权阻断与默认键卡死反例（锁定 `FIND-DEF-01`）
- **对应业务规则**：外呼 `WaybillPort` 前先落 `CommandReceipt(WaybillPending)`；外部异常返 `422 WAYBILL_OUTCOME_UNKNOWN`（`txOutcome="UNKNOWN"`）且同键重放不二次外呼；撤权优先于回执复用；锁定 `FIND-DEF-01`（省 `Idempotency-Key` 卡死且 `/api/command-receipts` 不可查）。
- **测试前置数据**：已付单 `O1` + 可控 `WaybillPort` 桩（`SF` 正常/`LOST` 超时/阻塞 `CountDownLatch`）。
- **参与身份及作用域**：`owner1`、`staffShip`、`otherMerchant`。
- **完整 API 请求序列**：1) `otherMerchant` 越权取号（403/404）；2) 显式 `k_lost` 调 `LOST` → `422 WAYBILL_OUTCOME_UNKNOWN`（重放 2 次，外呼次数恒 `=1`）；3) **锁定 `FIND-DEF-01`**：省略 `Idempotency-Key` 调 `LOST` → 恢复桩健康再不带 key 重试 → 仍卡 `422 WAYBILL_OUTCOME_UNKNOWN`，查 `/api/command-receipts` 不可恢复；4) 阻塞态并发同键（`422 WAYBILL_OUTCOME_UNKNOWN`）、同键异载（`409`）、在途撤权（`403` 不泄面单）、复权后重放（`200 replayed=true`，外呼 `=1`）。
- **HTTP 状态、业务与数据库断言**：见上；`CommandReceipt(k_lost).resultType == "WaybillPending"`；`O1.shipped == 0`；外呼严格 `= 1`。
- **幂等及并发要求**：`CountDownLatch` 覆盖在途并发与撤权窗口。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`LogisticsQueryCases.java:161-225`、`WaybillIdempotencyIT`（补齐 HTTP 信封与 `FIND-DEF-01` 锁定）。

---

### WP-P0-06：供应商代发全链与并发隔离

#### `E-01`（P0 | Carrier-A）混合订单自动拆派、门户 vs ERP 发货、脱敏隔离、对账导出与重启恢复（合并 `RBAC-06` 核心）
- **对应业务规则**：付款同事务按 `(orderId, supplierId)` 经 `unique_claim(orderSupplierDispatch)` 拆出 `FulfillmentDispatch(PENDING)`；供应商仅见本厂脱敏派单（`supplierCostCents==null`、无成交价），严禁读 `TradeOrder`/资金/他厂派单（`404`）及 `view=orders`/对账报表（`403`）；门户写 `SUPPLIER_PORTAL`、ERP 写 `SUPPLIER_API`（按 `externalShipmentNo` 幂等）；对账 CSV 含 UTF-8 BOM 与公式注入防护。
- **测试前置数据**：商家 `mer1` 建 `SupA`(门户 `supOpA`) 与 `SupB`(ERP `keyB`)；3 品：`L_WH`(公司仓 1000)、`L_DA`(SupA 成本 1100 售 1800)、`L_DB`(SupB 成本 1300 售 2200)。
- **参与身份及作用域**：`buyer`、`owner1`、`supOpA`、`SupB-ERP`、`fin1`。
- **完整 API 请求序列**：1) 合并下单 `L_WH×1 + L_DA×2 + L_DB×3` 并付款确认；2) `supOpA` 查 `view=dispatches&scope=supplier`（仅见 `DispA` 且无成本/售价）、攻 `orders/payments/DispB`（404）、攻 `view=orders` 与 `/api/reports/supplier-reconciliation`（403）；3) `supOpA` 调 `dispatch.ship(DispA)` + 改单号 1 次（第 2 次拒）；4) `SupB-ERP` 错密钥（401）、跨发 `DispA`（404）、正常 `externalShipmentNo="ERP-001"` 发 `DispB`（重放同返回、异载 `409`）；5) 商家发 `L_WH` → 买家全签收 → 商家导出对账 JSON/CSV（校验 `shippedQty=5, cost=6100`）；6) 冷重启 fat-jar 后复查与重放 ERP 不双发。
- **HTTP 状态、业务与数据库断言**：`unique_claim(orderSupplierDispatch)` 严格 2 行；`FulfillmentDispatch` 2 行均为 `SHIPPED`；`Shipment` 严格 3 行；供应商列表永不含 `apiKeyHash`。
- **幂等及并发要求**：`dispatch.ship` 与 `/api/supplier-api/shipments` 双重幂等验证。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`SupplierDispatchSettlement.java`、`SupplierDropshipFlow.java:36-134`、`SupplierReconciliationQueryService.java`；此前 L4 = 0。

#### `E-02`（P0 | Carrier-B）门户 `dispatch.ship` vs ERP API 并发抢发与代发-未发退款并发竞态
- **对应业务规则**：同派单门户与 ERP 并发发货经 `TradeOrder -> FulfillmentDispatch` 锁序串行不超发；代发发货与买家未发 `REFUND_ONLY` 并发严格互斥，绝不双成。
- **测试前置数据**：`SupA` 同时配门户 `supOpA` 与 ERP `keyA`；两笔已付代发单 `O_DUAL(4件)`、`O_REF(4件)`。
- **参与身份及作用域**：`supOpA`、`SupA-ERP`、`buyer`。
- **完整 API 请求序列**：1) `CyclicBarrier(2)`×5 轮：门户与 ERP 并发对 `Disp1` 各发 4 件；2) `CyclicBarrier(2)`×5 轮：ERP 发 `Disp2(4件)` vs `buyer` 申请 `REFUND_ONLY(4件)`。
- **HTTP 状态及错误码断言**：步 1 每轮恰 1 `200` + 1 `422 OVERSHIP/DISPATCH_NOT_SHIPPABLE`；步 2 必落入互斥合法态（售后先胜则发货 `422 AFTERSALES_BLOCKS_NEW_SHIPMENT`）。
- **业务状态与数据库断言**：步 1 `Shipment == 1`、`shipped == 4`；步 2 恒满足 `shipped + unshippedRefunded <= ordered`。
- **幂等及并发要求**：5 轮双连接 MySQL 并发零死锁。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`SupplierDropshipFlow.java`、`FulfillmentCases.java`；全仓此前 L4 = 0。

#### `E-03`（P0 | Carrier-A）供应商移出成员、停用、API Key 轮换/吊销、429 爆破与禁自提/禁混装（合并 `RBAC-06` 撤权）
- **对应业务规则**：移出成员即时 `403 FORBIDDEN`；轮换/吊销密钥旧 key 即时 `401 UNAUTHORIZED`；停用即时 `403 SUPPLIER_DISABLED`；ERP 错密钥 15 次/5min 触发 `429 RATE_LIMITED`；代发禁 `PICKUP`、包裹禁混装不同履约主体。
- **测试前置数据**：`mer1`、`SupA(supOpA, keyA1)`、混合已付单 `O1`、`otherUser`。
- **参与身份及作用域**：`owner1`、`supOpA`、`SupA-ERP`、`otherUser`。
- **完整 API 请求序列**：1) 建代发品含 `PICKUP`（拒）；同包混发 `L_WH+L_DA` 或 `L_DA+L_DB`（均拒）；2) `supOpA` 发 1 件(`k1`) → 移出成员 → `supOpA` 调新发/重放 `k1`/查列表（均 `403`）、读单资源（`404`）；3) 轮换得 `keyA2` → `keyA1` 报 `401` → `keyA2` 发 1 件 → `revokeApiKey` → `keyA2`（含重放）报 `401`；4) 停用 `SupA` → `supOpA` 与新密钥 `keyA3` 均报 `403 SUPPLIER_DISABLED`；5) 错密钥连发 15 次 → 第 16 次 `429 RATE_LIMITED`。
- **HTTP 状态、业务与数据库断言**：见上；`Supplier.apiKeyHash` 吊销后清空；`AuditEntry` 不落明文 `supk_*`。
- **幂等及并发要求**：撤权/吊销后重放旧幂等键绝不放行。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`SupplierCases.java:91-173`、`ApiRateLimiters.java:80-134`；此前 L4 = 0。

---

### WP-P0-07：售后仲裁、多轮开票红冲与对账

#### `G-01`（P0 | Carrier-A）退货退款 → 商家拒收 → 买家申诉 → 平台双仲裁（`ACCEPT_RETURN`/`REQUIRE_RESHIP`）→ 实退与清仓自动下架返仓
- **对应业务规则**：`RETURN_REFUND` 限已签收量；`RETURN_IN_TRANSIT` 禁撤回；验货拒收后 7 天内可 `dispute`；平台 `REQUIRE_RESHIP` 清空运单重算 7×24h，`ACCEPT_RETURN` 直转 `APPROVED`；实退后清仓自动下架且仅加 `refundRestockQuota`。
- **测试前置数据**：自营 `mer1` 2 件按件清仓（`saleMode="PIECE"`, `priceCents=10000`, `freight=500`）；`buyer1` 付款签收 2 件。
- **参与身份及作用域**：`buyer1`、`buyer2`、`owner1`、`support1(SUPPORT)`、`fin1`。
- **完整 API 请求序列**：1) 查 `/api/orders/{id}/aftersales-pools`(`postAvailable=2`)；2) 开 `as1(RETURN_REFUND, 1件)` → 负向：超开 2 件（拒）、初审传 `returnDisposition`（拒）、平台越权审 `APPLIED`（拒）；3) 商家批准 → `RETURN_REQUIRED` → 买家 `aftersales.return` → 在途试 `withdraw`（拒）→ 商家 `inspect(false)` → `REJECTED` → 买家 `dispute` → `DISPUTED`；4) 分支 A：`support1` `REQUIRE_RESHIP` → `RETURN_REQUIRED` → 买家重寄 → 商家 `inspect(true)` → `APPROVED`；5) 分支 B：对第 2 件 `as2` 走至拒收申诉 → `support1` `ACCEPT_RETURN` → 直转 `APPROVED`；6) `owner1` `refund.request(as1)` → `owner1` 试 `refund.confirm`（拒）→ `fin1` `refund.confirm(10000)` → 验证清仓下架 + `inventory.adjust(+2)` 拒、`+1` 过。
- **HTTP 状态及错误码断言**：超量 `422 REFUND_QUANTITY_EXCEEDED`；初审处置 `422 INVALID_RETURN_DISPOSITION`；越权审 `403 FORBIDDEN`；在途撤回 `422 AFTERSALES_CANNOT_WITHDRAW`；`buyer2` 查 `as1` `404`；超配额 `422 CLEARANCE_CANNOT_REPLENISH`。
- **业务状态与数据库断言**：`as1` `timeline` 完整 10 节点；`Listing=SUSPENDED`；`InventoryItem(onHand=0, sold=2, quota=1)`；`unique_claim(refundProvider)` 与 `dashboard_refund_fact` 一致。
- **幂等及并发要求**：`aftersales.review`/`refund.confirm` 同键复放 `replayed=true`，撤权后复放 `403`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`AfterSalesCases.java:94-246`、`AfterSalesReturnFlow.java:80-205`；此前 L3/L4 HTTP 为 0 覆盖。

#### `G-03`（P0 | Carrier-A + B）`refund.cancel` 预算释放重开售后 + 锁定 `Finding-G1`（买家注销缺陷回归）
- **对应业务规则**：仅独立财务可取消 `REQUESTED` 或微信 `ABNORMAL(CLOSED)` 退款单；取消后 `AfterSalesCase=CLOSED` 且释放预算可重开售后；全部义务终结的买家应允许 `identity.deleteAccount`。
- **测试前置数据**：买家 `buyer1` 已完成 1 笔银行付款订单 `O1`，无其他活跃义务。
- **参与身份及作用域**：`buyer1`、`owner1`、`fin1`。
- **完整 API 请求序列**：1) 走至 `refund.request` 得 `ref1(REQUESTED)`；2) 负向：`buyer1`/`owner1` 调 `refund.cancel`（`403`）、`buyer1` 撤回 `REFUNDING`（`422 AFTERSALES_CANNOT_WITHDRAW`）；3) `fin1` 调 `refund.cancel(ref1)` → 断言 `ref1=CANCELLED, as1=CLOSED, held=0`；4) `buyer1` 重开售后并 `withdraw` → 全单终态；5) **锁定 `Finding-G1`**：`buyer1` 调 `identity.deleteAccount(DELETE)`（基线 `1c885b41` 实证 RED 返 `409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`，独立修复 PR 合并后翻转 GREEN 返 `200`，同时对照含非终态退款单仍必返 `409`）；6) **Carrier-B 并发**：`refund.cancel` vs `refund.confirm` 并发抢 `ref1` 仅 1 胜出。
- **HTTP 状态、业务与数据库断言**：见上；`dashboard_refund_fact(ref1)` 标 `CANCELLED` 不计退款额；并发零双成。
- **幂等及并发要求**：`TradeOrder -> RefundOrder` 锁序串行 `cancel` vs `confirm`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`AfterSalesRefundFlow.java:105-149`、`IdentityCases.java:327-331`（`Finding-G1` 根因点）。

#### `G-04`（P0 | Carrier-A + B）多包裹/多来源池并发售后抢占、发货签收互锁与非整除议价尾差
- **对应业务规则**：多池必选 `refundPool`、多在途包裹必选 `shipmentId`；并发申请不超可退池；在途售后阻断新发货与新签收；非整除行串行防并发（`422 NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS`）且末笔吸收尾差。
- **测试前置数据**：订单 A（10 件：SH1 3 件已签、SH2 3 件在途、SH3 2 件在途、2 件未发）；订单 B（3 件议价 100 分）。
- **参与身份及作用域**：`buyer1`、`owner1`、`fin1`。
- **完整 API 请求序列**：1) 查 `/aftersales-pools` 校验各池数值；2) 省 `refundPool`（拒）、`PRE_RECEIPT` 申 3 件省 `shipmentId`（拒）；3) **Carrier-B `CyclicBarrier(2)`**：双线程并发申 `POST_RECEIPT` 2 件（共 4 > 3）→ 恰 1 胜 1 拒；4) 在途态试发余 2 件（拒）、试签 `SH2`（拒）；5) 订单 B 在途再申第 2 件（拒），串行 3 笔确认 `33+33+34=100` 转 `CLOSED`。
- **HTTP 状态及错误码断言**：`422 AFTERSALES_POOL_REQUIRED`、`422 REFUND_SHIPMENT_REQUIRED`、`422 REFUND_QUANTITY_EXCEEDED`、`422 AFTERSALES_BLOCKS_NEW_SHIPMENT`、`422 AFTERSALES_BLOCKS_RECEIPT`、`422 NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS`。
- **业务状态与数据库断言**：恒守 `shipped+unshippedRefunded<=ordered`、`received+inTransitRefunded<=shipped`、`held+refunded<=totalCents`。
- **幂等及并发要求**：双连接并发零死锁。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`RefundTargetPolicy.java:83-203`、`RefundBudget.java:194-227`。

#### `H-01`（P0 | Carrier-A）自营订单多轮部分退款、专票蓝/红冲重开、撤权禁下 PDF 与唯一索赔防串票
- **对应业务规则**：仅自营已付单开票；个人禁专票；`%PDF-` 魔数校验；退款同事务置 `RED_FLUSH_REQUIRED`；全额红冲后按剩余净额重开；`history` 留历轮 PDF 且财务撤权后立即返 `404`；`taxInvoiceNo`/`taxInvoiceFile`/`taxInvoiceContent` 全局唯一。
- **测试前置数据**：自营单 `O_SELF(30000)`、工厂单 `O_FAC`；`buyer1`、`buyer2`、`fin1`、`admin`。
- **参与身份及作用域**：上述 4 账号。
- **完整 API 请求序列**：1) 负向：个人专票（拒）、`O_FAC` 申票（拒）、买家传 `INVOICE`（拒）、PNG 伪装 PDF（拒）；2) 建企业专票抬头 → 申请 `inv1(30000)` → 财务传 `pdf_b1` 开蓝票 `BLUE-R1`（试复用 `pdf_b1` 给他单拒 `409`）；3) 退 10000 分 → 自动 `RED_FLUSH_REQUIRED` → 传 `pdf_r1` 登记红冲 `30000` → `RED_FLUSHED`；4) 重开第 2 轮 `20000` → 开 `BLUE-R2(pdf_b2)` → 再退 20000 分（全退）→ 红冲 `RED-R2(pdf_r2, 20000)` → 第 3 轮申票（拒）；5) `buyer1` 下全 4 份 PDF（`200 application/pdf`）、`buyer2` 全 `404`、撤 `fin1` 角色后 `fin1` 下 `pdf_b1` 立即 `404`。
- **HTTP 状态及错误码断言**：个人专票 `422 SPECIAL_INVOICE_REQUIRES_ENTERPRISE`；非自营 `422 INVOICE_SELF_OPERATED_ONLY`；伪 PDF `422 UNSUPPORTED_FILE_TYPE`；串票 `409 UNIQUE_CLAIM_CONFLICT`；净额 0 `422 INVOICE_AMOUNT_INVALID`；撤权下载 `404 NOT_FOUND`。
- **业务状态与数据库断言**：`history` 含 4 文档；`unique_claim(taxInvoiceNo/File/Content)` 各 4 条全属 `inv1`；磁盘 4 `.bin` SHA-256 匹配。
- **幂等及并发要求**：`issue`/`markRedFlushed` 同键复放幂等，撤权复放 `403`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`InvoiceCases.java:53-288`、`InvoiceDocumentBindings.java:32-95`、`EvidenceCases.java:130-217`。

#### `H-02`（P0 | Carrier-B）待开票（`REQUESTED`）与退款确认/发起售后真实 MySQL 锁序并发竞态
- **对应业务规则**：`InvoiceCases.issue` 与 `AfterSalesRefundFlow` 均按 `TradeOrder -> InvoiceRequest` 锁序加锁，防死锁且严守 `NOT(ISSUED && invoiceAmount > netPaid)`。
- **测试前置数据**：自营已付单 `O1(20000)` 含 `InvoiceRequest(REQUESTED, 20000)`。
- **参与身份及作用域**：`buyer1`、`fin1`、`fin2`。
- **完整 API 请求序列**：`CyclicBarrier(2)`×5 轮：竞态 1 `invoice.issue` vs `aftersales.open`；竞态 2 `invoice.issue` vs `refund.confirm(10000)`。
- **HTTP 状态及错误码断言**：售后先胜则开票 `422 REFUND_IN_PROGRESS_BLOCKS_INVOICE`；退款先胜则发票自动 `REJECTED` 且开票 `422 INVOICE_NOT_REQUESTED`/`INVOICE_AMOUNT_STALE`；零未收敛 1213 死锁。
- **业务状态与数据库断言**：5 轮后绝不出现 `ISSUED(20000)` 与 `refunded=10000` 并存。
- **幂等及并发要求**：双连接 5 轮验证锁序安全。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`InvoiceCases.java:180-191`、`AfterSalesRefundFlow.java:219,391-406`。

#### `F-05`（P0 | Carrier-A）财务周期对账 `finance.reconcile` 双模式、跨日退款、6 类边界与限流防护（合并 `H-03`）
- **对应业务规则**：需 `platform.reconciliation.read`（preflight 前置拦截）；支持 Legacy 汇总与 Windowed Ledger 模式，产出 `ReconciliationStatus = MATCHED | MISMATCH_DETECTED`；`REPEATABLE_READ` 读；限制窗口 `<=35d`、行数 `<=5000`、体积 `<=2MiB`、无重复/越窗/串渠道/串收款方行、限流 `30/min/user`。
- **测试前置数据**：商家 `mer1` Day1 有 2 笔实收（银行+微信）与 1 笔迟到异常 `PAYMENT_EXCEPTION`，Day2 有 1 笔退款。
- **参与身份及作用域**：`fin1(platform.reconciliation.read)`、`buyer1`、`owner1`。
- **完整 API 请求序列**：1) 权限负向：`buyer1`/`owner1` 调 `finance.reconcile`（`403`）；2) Day1 窗匹配账单 → 检出 `MISMATCH_DETECTED(PAYMENT_EXCEPTION)`；Day2 窗匹配退款账单 → `MATCHED`；篡改金额/漏单/多余单 → `MISMATCH_DETECTED` 精确差异码；3) 6 类边界：36 天窗、单边窗、越窗时间、串渠道/收款户、重复行、5001 行、>2MiB 请求体；4) Legacy 汇总模式 + 读回 `GET /api/query?view=reconciliation&scope=platform`；5) 连续 >30 次/分测限流 `429`。
- **HTTP 状态及错误码断言**：`403 FORBIDDEN`、`422 INVALID_RECONCILIATION_WINDOW`/`STATEMENT_ROW_OUT_OF_WINDOW`/`STATEMENT_CHANNEL_MISMATCH`/`STATEMENT_PAYEE_MISMATCH`/`DUPLICATE_STATEMENT_ROW`/`STATEMENT_ROW_LIMIT`、`413 REQUEST_TOO_LARGE`、`429 RATE_LIMITED`。
- **业务状态与数据库断言**：仅合法批次落 `aggregate_snapshot(Reconciliation)`（加密）并写 `RECONCILIATION_PASSED`/`RECONCILIATION_MISMATCH_DETECTED` Outbox，零修改支付/退款单版本。
- **幂等及并发要求**：同键重放不重复落库，同键异行 `409 IDEMPOTENCY_CONFLICT`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`ReconciliationCases.java:67-374`、`ApiRouter.java:234-241`；此前 L3/L4 HTTP 为 0 覆盖。

---

### WP-P0-08：进程冷重启与幂等恢复基线

#### `I-01`（P0 | Carrier-A）真实 Spring Boot + MySQL 8 进程冷停止重启全链恢复（合并 `RBAC-08`）
- **对应业务规则**：Session、撤权、`PermissionRevision`、账号停用、供应商密钥吊销、`CommandReceipt`、未投递 `OutboxEvent`、`WechatShippingSync` 与过期 `SchedulerLease` 均持久化于 MySQL，进程冷停止再重启后 100% 恢复且零重复写。
- **测试前置数据**：固定临时 `DATA_DIR` + 独立库 `p4acc_p41_i01_<8hex>_test`；实例 1 暂缓自动调度（`market.jobs.delay=600000`）以捕获未投递 Outbox 现场。
- **参与身份及作用域**：`admin`、`owner1`、`buyerActive`、`buyerLoggedOut`、`staffRevoked`、`userDisabled`、`supRevoked`。
- **完整 API 请求序列**：1) 重启前：下单 `O1(k_ord)` → 模拟微信付款 → 发货 `SH1`（留 `OutboxEvent=NEW`）；登出 `buyerLoggedOut`；授并撤 `staffRevoked`（留 `k_rev`）；停用 `userDisabled`；签并吊销 `supRevoked` 密钥；记录 `PermissionRevision`；2) **`SIGTERM` 停止实例 1 并确认端口释放**；3) 同库同 `DATA_DIR` 启动实例 2（`market.jobs.delay=2000`），待 `/api/health` 与 `/actuator/health` 均 `200 UP`；4) 重启后验证：`buyerActive` 旧 Token 读 `O1` 与重放 `k_ord` 均 `200 replayed=true`；`/api/command-receipts` 返 `COMMITTED`；`buyerLoggedOut` `401`；`staffRevoked` 调新写/重放 `k_rev` `403`；`userDisabled` `403 ACCOUNT_DISABLED`；`supRevoked` 旧 key `401`；`PermissionRevision` 与重启前一致；自动调度或 `run-jobs` 将残留 `OutboxEvent` 投递至 `SENT`、`WechatShippingSync` 同步至 `SYNCED`、接管过期 `SchedulerLease`。
- **HTTP 状态、业务与数据库断言**：见上；`TradeOrder` 严格 1 行；`InboxEntry` 零重复；Flyway 历史无重复失败；`dashboard_*_fact` 版本一致。
- **幂等及并发要求**：重启前后跨进程幂等一致。
- **清理与重复执行策略**：`finally` 销毁全部 JVM、删库删目录。
- **对应源码及历史证据**：`RuntimeWiring.java`、`JdbcUnitOfWork.java`、`MarketConfiguration.java`；**填补 Spring Boot + MySQL 进程冷重启业务恢复 0 覆盖的 P0 空白**。

#### `I-04`（P0 | Carrier-A + B）并发同幂等键收敛、409 冲突与 `/api/command-receipts` 只读恢复防预言机
- **对应业务规则**：写命令必带 `Idempotency-Key`；并发同键同体由唯一约束走只读恢复收敛为单次提交；同键异体 `409 IDEMPOTENCY_CONFLICT`；`/api/command-receipts` 只读零写且特权命令先验权防存在性预言机。
- **测试前置数据**：上架品 `L1(stock=10)`、`buyer1`、`buyer2`、`fin1`。
- **参与身份及作用域**：`buyer1`、`buyer2`、`fin1`。
- **完整 API 请求序列**：1) 缺 `Idempotency-Key` 调 `order.place`（拒）；2) **HTTP 2 线程并发同 `K1` 同 `quoteId` 调 `order.place`** → 均 `200` 返回同一 `orderId`（1 个 `replayed=false`、1 个 `replayed=true`）；3) 同 `K1` 换 `quoteId2` → `409 IDEMPOTENCY_CONFLICT`；4) `buyer1` 查 `/api/command-receipts?command=order.place&key=K1&quoteId=...`（`COMMITTED`）、查未知键（`NOT_FOUND` + `quoteStatus`）；5) `buyer2` 查 `K1`（`NOT_FOUND`，因键哈希含 `actorId`）；6) `buyer1` 查特权命令 `command=invoice.issue`（`403 FORBIDDEN`，绝不返 `NOT_FOUND`）。
- **HTTP 状态、业务与数据库断言**：`CommandReceipt` 密文落库；`TradeOrder` 与 `AuditEntry(order.place)` 严格 1 行，库存仅预占 1 次。
- **幂等及并发要求**：真实 MySQL 双连接并发同键收敛不误报 `409`。
- **清理与重复执行策略**：通用策略。
- **对应源码及历史证据**：`CaseSupport.java:306-418`、`CommandReceiptQueryService.java:111-250`。

---

### WP-P0-09：门禁防假绿与孤儿测试收口（配套 P0 治理任务，2 项）

- **`GATE-01`（`FIND-GATE-01` — 5 个 `Assumptions.assumeTrue` MySQL IT 收口为 fail-fast）**：
  - **目标文件**：`DashboardProjectionMySqlIT`、`DashboardQueryBenchmarkMySqlIT`、`MerchantPayeeBackfillMySqlIT`、`MultiInstanceJobCoordinationMySqlIT`、`RepositoryContractMySqlIT`（`market-app/src/test/java/`）。
  - **要求与验证**：移除静默 `Assumptions.assumeTrue(...)`，统一复用与其余 23 个 `*IT` 一致的 fail-fast 环境守卫（缺 `ALLOW_TEST_DATABASE=true` 或 `MYSQL_TEST_URL` 非 `*_test` 时直接抛异常失败）；先在无环境变量状态下跑 `-Pmysql-it` 复现 RED（此前静默 `Skipped`），改造后无环境变量明确 FAIL、配齐隔离 MySQL 环境变量后 5/5 PASS 且 `Skipped: 0`。
- **`GATE-02`（`FIND-GATE-02` — 孤儿小程序测试正式接入 `test:fe-all` 与 CI）**：
  - **目标文件**：`verification/js/fe-mp-ui-invoice-history-193-194.test.mjs`（实测 4/4 PASS），经 `clients/admin-web/package.json`（与共享热点负责人协调）或现有小程序聚合单测入口正式纳入 `npm --prefix clients/admin-web run test:fe-all` 及远端 `Quality Gate`，确保后续回归持续生效（零弱化原断言）。

---

## 4. P1 可执行验收用例摘要表（10 条，均含全部 11 项要素）

> **统一前置与清理说明**：每条 P1 用例与 P0 遵循完全相同的独立 MySQL 8 隔离库（`p4acc_p41_<id>_<8hex>_test` + Flyway `V1–V8`）、fail-fast、零新框架与 `try/finally` 停服删库清理策略。

| 编号 | 载体 | 业务规则与前置数据 | 参与身份与作用域 | 核心 API 序列、HTTP/错误码与状态断言（L1 推导预期） | 业务/DB 不变量与幂等/并发要求 | 对应源码与历史证据 |
|---|---|---|---|---|---|---|
| **`A-04`** | Carrier-A（多配置短进程） | Mode-A 生产收口门禁；空库多组环境变量启动 | 游客、`admin(PLATFORM:ADMIN)`、普通买家、非自营商家 | 4 组 `LIVE_MODE=true` 混开 `TEST`/模拟器/缺审批文号启动非 0 退出；`ALLOWED_SELLER_TYPES=SELF_OPERATED`+`ENABLED_SCENES=WHOLESALE`+`PC_STOREFRONT_ENABLED=false` 运行态：游客注册 `403 PC_STOREFRONT_DISABLED`、`admin` 代建 `200`、非 `ADMIN` 入驻或审 `FACTORY`/恢复非自营 `422 SELLER_TYPE_NOT_ENABLED`、清仓全接口 `422 SCENE_NOT_ENABLED`、`TEST` 支付 `422 TEST_CHANNEL_DISABLED` | 零伪造状态落库；重复启动幂等且每轮停服清库 | `Settings.java:26-75`、`PublicRouteHandler.java`；补齐 fat-jar+MySQL Mode-A 全开关矩阵空白 |
| **`C-04`** | Carrier-A | 清仓修订约束 + 看货预约零锁库；上架 `TAKE_ALL` & `PIECE` 批与在途报价 | `ownerA(MERCHANT:merA)`、`reviewer`、`buyer1` | `appointment.{request,reply,cancel}` 全程 `InventoryItem.version/onHand/reserved` 零变更；`PUBLISHED` 修订 `422 SUSPEND_BEFORE_REVISION`、有预占修订 `422 RESERVED_LOT_CANNOT_CHANGE`；无预占修订升级 `v1` 后旧 `ACCEPTED` 报价结算 `422 QUOTE_SCOPE_MISMATCH`；`TAKE_ALL` 已售修订/预约 `422 LOT_ALREADY_SOLD`、无库 `PIECE` 预约 `409 OUT_OF_STOCK`；同步锁定 `F-LC-06` | `catalog_projection.price_cents` 同步；同键重放幂等、旧 `expectedContentVersion` 拒 `409 VERSION_CONFLICT` | `ClearanceListingFlow.java`、`AppointmentCases.java:71-75`、`QuotationCases.java:58-68`；此前 L4 为 0 |
| **`D-05`** | Carrier-A + B | 模拟微信分批拆单同步与 `wechatShipping.retry`；已付微信单拆 2 包 | `staffShip(MERCHANT)`、`fin1(PLATFORM:FINANCE)`、`buyer1`、`admin` | 微信单拆 2 包发货→`run-jobs` 断言 `S1.isAllDelivered=false`、`S2.isAllDelivered=true`；对已 `SYNCED` 调 `retry` 拒 `422 WECHAT_SHIPPING_NOT_RETRYABLE`；非财务调 `retry` 返 `403 FORBIDDEN`；Carrier-B 注入首轮 `FAILED` 后 `wechatShipping.retry` 恢复 `SYNCED` | `OutboxEvent` 零 `DEAD`；重复 `run-jobs` 与同键 `retry` 幂等不增 `attempts` | `WechatShippingSyncCases.java`、`WechatSplitDeliveryIT`（补齐 `retry` L4 HTTP 空白） |
| **`E-04`** | Carrier-A | 代发部分发货+未发退款联动派单与对账扣减；5 件代发已付单 | `supUser(SUPPLIER)`、`owner1(MERCHANT)`、`buyer1`、`fin1`/`fin2` | 代发 5 件先发 2 件→未发 3 件 `REFUND_ONLY` 实退→派单自动转 `SHIPPED`（再发拒 `422 DISPATCH_NOT_SHIPPABLE`/`OVERSHIP`）→商家对账 `shippedQty==2, estimatedShippedCostCents==2200` | `shipped(2)+unshippedRefunded(3)==ordered(5)`、`refundRestockQuota==3` 不加 `onHand`；退款确认重放不双叠 | `SupplierDropshipFlow.java`、`SupplierReconciliationQueryService.java`、`AfterSalesRefundFlow.java` |
| **`G-05`** | Carrier-B + A | 微信退款 `UNKNOWN` 原号补偿与 `ABNORMAL` 双人线下银行收口；已付微信单+可控 `WechatPayPort` 桩 | `buyer1`、`fin1`/`fin2(PLATFORM:FINANCE)` | 合成桩抛 500→`RefundOrder=UNKNOWN` 锁 `wxRefund`；桩改 `ABNORMAL`→`sweep` 置 `ABNORMAL`→`refund.cancel` 拒 `409 REFUND_CANCEL_STATE_CONFLICT`；同经办人调 `/api/wechat/refund-abnormal-resolve` 拒 `403 MAKER_CHECKER_REQUIRED`；第二财务带幂等键收口 `200 SUCCEEDED(settlementChannel=BANK)` | `unique_claim(refundProvider)` 绑 `BANK:<payee>:<offlineRef>` 防跨单复用；双财务并发收口仅 1 胜 | `WechatPaymentCases.java`、`AfterSalesRefundFlow.java`；补齐真实 MySQL HTTP 收口 |
| **`G-06`** | Carrier-B | 退货 7×24h 寄回与申诉 7 天双超窗并发调度；3 笔 `REJECTED`/`RETURN_REQUIRED`/`RETURN_IN_TRANSIT` 售后 | `buyer1`、`owner1`、系统定时作业 | 推进 `Clock +7d`→买家申诉/填单拒 `422 DISPUTE_WINDOW_EXPIRED`/`RETURN_SHIPMENT_WINDOW_EXPIRED`→双线程并发 `jobs.expire()` 精确关闭前 2 笔释放预算 1 次、第 3 笔保留 | `OutboxEvent(AFTER_SALES_CLOSED)==2`，`RefundBudget.held` 守恒；双线程并发零重复释放 | `ReliabilityJobs.java`、`ReturnShipmentDeadlineIT`（扩展至双超窗并发） |
| **`H-04`** | Carrier-A | 两步红冲核验（`RED_FLUSH_PENDING_VERIFICATION`）防篡改与 `Finding-H1`；已开蓝票自营单+2 笔部分退款 | `buyer1`、`fin1`/`fin2(PLATFORM:FINANCE)` | 省金额登记红冲→`RED_FLUSH_PENDING_VERIFICATION`；重开票 `422 INVOICE_ALREADY_EXISTS`、注销 `409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`、二次核验补改附件 `422 RED_FLUSH_DOCUMENT_MISMATCH`、错额 `422 RED_FLUSH_AMOUNT_MISMATCH`；期间二次部分退款观测 `Finding-H1`（`redFlushReason` 未追加）；核验全额 `RED_FLUSHED` 后重开按扣净额计算 | 净额守恒零误差；同键红冲/重开幂等，异载 `409 IDEMPOTENCY_CONFLICT` | `InvoiceCases.java`、`AfterSalesRefundFlow.java:391-406`、`InvoiceRoundHistoryTest`（补齐 L4 HTTP） |
| **`I-05`** | Carrier-A（双进程）+ B | 双实例 `run-jobs` 租约、`Outbox DEAD` 恢复、`Finding-I3`、`merchant.member` 历史命令与运维/微信回调防伪（合并 `RBAC-10`/`RBAC-11`） | `admin`、`owner1`、`buyer1`、外部微信回调身份 | 1) 双 Spring 进程并发 `POST /api/admin/run-jobs` 断言 `expiredOrders`/`deliveredEvents` 合计数等于真实待处理数，观测 `Finding-I3`；2) 注入失败 8 次 `OutboxEvent->DEAD` 后撤故障恢复 `SENT`；3) 非 `ADMIN` 调 `/api/admin/*` 与 `view=outbox` 返 `403 FORBIDDEN`，`merchant.member` 越权/提权/改店主返 `403`/`422`；4) 微信 `/api/wechat/notify/{key}` 错签名/过期时间戳/篡改密文/跨商户/错 `payerOpenId` 均拒 `422`/`503`，合法并发回调 2 线程仅入账 1 次返 `204` | `SchedulerLease` 归 `IDLE`、`InboxEntry` 与 `WECHAT_PAYMENT_VERIFIED` 零重复；双进程并发零重复投递 | `SpecialRouteDispatcher.java:296-307`、`MerchantOnboardingCases.java:491-532`、`MultiInstanceJobCoordinationMySqlIT` |
| **`I-06`** | Carrier-A + CLI | PII 在线 CAS 密钥轮换、`PII_ALLOW_PLAINTEXT_READ=false` 封口门禁与加密备份恢复；`k1` 写数据+人为插 1 明文行 | `admin(PLATFORM:ADMIN)`、非 `ADMIN`、最小权限恢复账号 `yifulu_restore_drill` | `allowPlaintext=false` 启动拒 `PII_PLAINTEXT_FORBIDDEN`→切 `true`+`k2` 启动→非 `ADMIN` 调 `/api/admin/*` 返 `403 FORBIDDEN`→`ADMIN` 轮换至 `remaining=0`（业务 `version` 不变、写审计）→切 `false` 重启成功→`backup_market.py` + 最小权限 `restore_verify.py` 输出 `RESTORE_VERIFIED` | 零明文 PII、零旧密钥 `k1`、100% 证据 SHA-256 通过；重复轮换幂等零版本漂移 | `AggregateEnvelopeCipher.java`、`PiiEncryptionAndBackupIT`、`tools/backup_market.py`、`tools/restore_verify.py` |
| **`PERF-01`** | Carrier-C（合并 `D-06`/`E-05`/`F-07`） | **代表体量读成本采样（锁定 `FIND-DEF-04` 4 热点）+ V8 财务投影守恒**；独立隔离库 1,000 级批量造数 | `owner1`、`supUser`、`fin1`、`clerkA` | 1) 1,000 过期 `READY` 自提单验证 `expire()` 不回收并测 `lookupPickupByCode` 分页查询数/扫行数；2) 3 商家 1,000 代发单测 `view=shipments&scope=supplier` 与 `/api/reports/supplier-reconciliation` N+1 SQL 次数/耗时（含 `=SUM(A1)` CSV 转义）；3) 1,000 历史支付+100 退款单测 7 天窗口 `finance.reconcile` 扫行数，并核对 `dashboard_{payment,refund}_fact` 与 `aggregate_snapshot` 逐分一致 | 产出优化前真实 MySQL `Com_select`/扫行数/P95 基线；只读采样幂等、跑完清库 | `PickupHandoverFlow.java:130-137`、`ResourceQueryService.java:186-192`、`SupplierReconciliationQueryService.java:220-325`、`ReconciliationCases.java:238-285`、`DashboardQueryBenchmarkMySqlIT` |

---

## 5. P2 已知缺陷/待决策锁定锚点与后续阶段衔接（3 条，均含全部 11 项要素）

> **统一前置、幂等与清理说明**：3 条 P2 锚点均在独立 MySQL 8 隔离库（`Carrier-B`）运行，前置现造独立商家/商品/供应商/角色，只读与写负向请求均验证零持久化副作用且同参数重复调用结果一致，`try/finally` 无条件删库清理。

| 编号 | 载体 | 锁定对象与业务规则 | 参与身份与作用域 | API 序列与 `1c885b41` 基线现状断言（含幂等/DB 零污染） | 修复/拍板后目标断言 | 对应源码与历史证据 |
|---|---|---|---|---|---|---|
| **`RBAC-12`** | Carrier-B | **`F-ROLE-01`**（待审 `PENDING_REVIEW` 商品 `PRODUCT` 图审核员与同店同事不可见） | `staffCatalog(上传人)`、`ownerA(非上传店主)`、`reviewer(PLATFORM:REVIEWER)`、`admin`、游客 | 传 `PRODUCT` 图建待审批发/清仓单；`reviewer`/`ownerA`/`admin` 调 `GET /api/evidence/{img}` 返 `404 NOT_FOUND`，调 `GET /api/media/{id}/{img}` 返 `422 LISTING_NOT_PUBLISHED`；数据库零写入、重复请求稳定一致 | 审核员与同店授权成员返回 `200`（`Cache-Control: no-store`）；游客/跨店/无关买家继续严格拒 | `EvidenceCases.java:170-262`、`FindingsRoleReproTest`（已 `CONFIRMED`） |
| **`RBAC-13`** | Carrier-B | **`F-ROLE-03` / `FIND-DEF-03`**（`AccessPolicy.supplier` 存在性与停用探测预言机） | 无关已登录买家（零商家/供应商归属）、对照合法 `supMember` | 无关买家调 `GET /api/query?view={dispatches,shipments}&scope=supplier&supplierId=...` 与 `POST /api/commands/dispatch.ship` 探测 `missing/disabled/active` 三态，基线分别返 `404 NOT_FOUND` / `403 SUPPLIER_DISABLED` / `403 FORBIDDEN`；零写落库 | 调换 `hasMember` 先于 `active()` 后，三态对非成员统一返回 `403 FORBIDDEN`（或 `404`） | `AccessPolicy.java:222-228`、`ReadAccessPolicy.java:240`、`FindingsRoleReproTest`（已 `CONFIRMED`） |
| **`RBAC-14`** | Carrier-B | **`F-ROLE-02` / `Finding-I1`**（`platform.role.manage` 平台写权限边界 — **待业务方决策**） | `admin(PLATFORM:ADMIN)`、仅持 `platform.role.manage` 自定义平台角色用户 `uOps` | `uOps` 读 `GET /api/query?view={roles,roleBindings}&scope=platform` 返 `200`，提交 `POST /api/commands/role.create` / `POST /api/commands/role.binding`（`scopeType=PLATFORM`）恒返 `403 FORBIDDEN`；`RoleDefinition`/`RoleBinding` 与 `PermissionRevision` 零变更 | 若业务拍板维持后端仅 `ADMIN` 并收紧前端按钮，继续锁 `403`；若拍板下放，同步补子集防提权与并发末位 `ADMIN` 保底测试 | `AuthorizationCases.java:460-461`、`ReadAccessPolicy.java:208-210`、`PermissionsPage.tsx:96-97,474-493` |

### 与 Phase 4.2（全端 E2E）及 L6（外部渠道/业务签收）的衔接边界
- **Phase 4.1 完成退出标准**：`WP-P0-01` 至 `WP-P0-08` 全部 31 条 P0 用例与 `WP-P0-09`（`GATE-01`/`GATE-02`）在真实 Spring Boot + MySQL 8 隔离库 0 skip 全绿（`Finding-G1`、`F-LC-01`、`F-LC-07` 独立修复 PR 合并后对应锚点翻转 GREEN），10 条 P1 用例全绿且产出 `PERF-01` 容量基线报告。
- **转入 Phase 4.2（全端 L5 E2E）**：补充 Web 端非 B001–B011 页面（商家准入审核、清仓议价返仓、退货仲裁、动态 RBAC、代发门户发货、财务对账）真后端 Playwright E2E，并在微信开发者工具模拟器完成小程序 15 页端到端下单/支付/售后/开票操作验证（同时修复 `F-MP-01`~`F-MP-04` 与 Web `F-FE-01`~`09` 竞态缺陷）。
- **转入 L6（真实外部渠道与业务方 UAT，不在 Phase 4.1 伪造）**：业务方书面拍板 6 项待决规则（详见 [findings.md](./findings.md) 第五节）、微信普通商户号 0.01 元实付/回调/原路退款/发货上报、正式小程序 AppID 真机提审、公司真实对公账户流水核对、真实物流/电子面单服务商联调及生产托管 MySQL 8.4/离机恢复签收。
