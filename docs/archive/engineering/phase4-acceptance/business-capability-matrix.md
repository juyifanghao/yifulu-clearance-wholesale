> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.0 业务能力全景台账（Business Capability Matrix）

> **验收固定基准 SHA（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（`origin/main`）  
> **状态口径**：本台账以 `PINNED_SHA` 的实际源码、OpenAPI 契约、数据库迁移、前后端代码与可执行测试为唯一事实源，交叉对照 `docs/product/00-产品现状与规划.md`、`docs/product/02-第一阶段试点方案草案.md`、`docs/baseline/06` 与 `07`（vNext 候选，**非当前试点承诺**）。  
> **证据诚实原则**：本文“最高有效覆盖等级”与 [test-coverage-matrix.md](test-coverage-matrix.md)、[lifecycle-matrix.md](lifecycle-matrix.md) 保持严格一致；实际执行记录见 [baseline-results.md](baseline-results.md)。

---

## 1. 基线全景规模（`PINNED_SHA=1c885b41` 源码实测）

| 维度 | 实测数量 | 权威源码 / 契约位置 | 说明 |
|---|---:|---|---|
| OpenAPI 3.0.3 路径 / 操作总数 | **116** | `docs/api/openapi.json`、`market-trigger/.../ApiRouter.java` | 80 条 `/api/commands/*` + 36 条专用 HTTP 路由（100% 中文契约与 `check_api_docs.py` 门禁） |
| OpenAPI Schema 数量 | **170** | `docs/api/openapi.json`、`docs/api/baseline.json` | 含 4 个受控枚举、1,294 个已文档化 Schema 属性 |
| `CommandId` 权威枚举数 | **83** | `market-case/.../CommandId.java`、`CommandCatalog.java` | 80 条挂于 `/api/commands/*`（9 个 `*CommandRegistry`）+ 3 条走专用路由：`WECHAT_REFUND_ABNORMAL_RESOLVE`（`/api/wechat/refund-abnormal-resolve`）、`ISSUE_WAYBILL`（`/api/waybills/issue`）、`SUPPLIER_API_SHIP`（`/api/supplier-api/shipments`） |
| `ReadView` 通用只读视图数 | **29** | `market-case/.../ReadView.java`、`ReadAccessPolicy.java` | 覆盖全业务读模型与治理/运维视图（`orders` 至 `outbox`） |
| `PermissionCatalog` 受控权限码 | **26** | `market-domain/.../PermissionCatalog.java` | 平台域 10 项（`platform.*`）+ 商家域 16 项（`merchant.*`） |
| `ErrorCode` 受控错误码常量 | **398** | 19 个 `*ErrorCode.java` + `HttpStatusMapper.java` | `CommonErrorCode`(35) + 14 个领域枚举(304) + `Gateway`(36)/`Codec`(18)/`Transport`(3)/`Persistence`(2)，映射 10 种 `ErrorCategory` → HTTP `400/401/403/404/409/413/422/429/500/503` |
| 领域聚合根（`@AggregateCode`） | **38** | `market-domain/.../model/aggregate/*.java`、`AggregateTypes.ALL` | 38 个聚合类与 `AggregateTypes.ALL` 逐一吻合；其中 21 类含 PII/交易敏感聚合启用 `AES-256-GCM` 信封加密 |
| 数据库表与迁移脚本 | **9 表 / 8 迁移** | `db/migration/V1..V5,V7..V8` + `market-app/.../V6__rebuild_catalog_history.java` | 9 张应用表（`aggregate_snapshot`、`unique_claim`、`market_schema_history`、`catalog_projection`、`catalog_rebuild_state`、`dashboard_{order,payment,refund}_fact`、`dashboard_rebuild_state`）+ Flyway `flyway_schema_history` |
| Web 端工作区 | **4** | `clients/admin-web/src/App.tsx`、`domain/navigation.ts` | `/` 公开买家商城、`#merchant` 商家工作台、`#supplier` 代发供应商门户、`#platform` 平台后台 |
| 原生微信小程序页面 | **15** | `clients/mini-program/app.json` | 5 个 tabBar 页 + 10 个二级页（当前 `project.config.json` 仍为测试 `touristappid`） |
| 架构 SDD 文档 | **17** | `docs/sdd/SDD-000..SDD-016` | 其中 `SDD-015`、`SDD-016` 为 vNext 长期候选，非当前试点承诺 |
| vNext 提案路由（未实现） | **16** | `docs/api/openapi-p0-vnext-proposal.json`（`0.0.0-pr00-proposal`） | 与线上 OpenAPI 物理隔离，运行时不存在 |

### 能力分类口径（与任务三、任务六对齐）

| 分类标识 | 判定标准 |
|---|---|
| **已实现** | 后端路由、用例、领域聚合、持久化与前端入口闭环，且至少具备 `L3`（真实 HTTP）或 `L4-DB`/`L4`（真实 MySQL）及/或 `L5`（Web E2E）验证证据（沙箱外部渠道不等于 `L6` 真实渠道验收） |
| **已实现缺验证** | 代码链路已完整实现且通常具备 `L2` 单测/契约测试，但缺少真实 HTTP 验收（`http_acceptance.py`）、真实 `Spring Boot + MySQL` 生命周期验证（`L4`）或真实界面 E2E（`L5`） |
| **有入口未闭环** | 存在 API 或 UI 入口，但流程存在已知缺陷/断点（如待审图不可见、预设角色未物化、前后端权限口径分歧、后端存活命令无前端调用方、小程序未绑定正式 AppID/缺真机验证） |
| **仅设计文档候选** | 仅存于 `docs/baseline/04..07`、`SDD-015/016`、`openapi-p0-vnext-proposal.json` 或归档 Tag（`archive/buyer-org-rbac-v2`），覆盖等级为 `L0`，**不得计为首期试点缺失** |
| **明确后置或不支持** | 当前阶段主动排除的能力，代码中明确拒绝或刻意不实现（如二清代收分账、跨商家合并支付单、PC 微信 Native 扫码、数电税控直连） |
| **等外部渠道或业务方决策** | 软件状态机、安全门禁与非生产沙箱已就绪（`LIVE_MODE=true` 默认 fail-closed），真实可用等待微信商户号、正式小程序提审、真实对公专户、第三方物流/面单账号或老板 D1–D9 决策（`L6 = 0`） |

---

## 2. 业务能力全景矩阵（按 17 个业务域，与覆盖等级严格对齐）

> **等级缩写说明**：`L2` = 单元/内存/文件仓储/Mock/进程内路由契约；`L3(File)` = 真实 JDK `LocalServer + FileUnitOfWork` HTTP；`L4-DB` = 真实 MySQL 8 JDBC/用例层集成（未走 Spring Servlet）；`L4(全栈)` = 真实 Spring Boot fat-jar + MySQL 8 over HTTP；`L5(Web)` = Headless Chrome Playwright 实操 Web UI；`L6` = 真实外部渠道/业务方签收（当前全站 `0`）。

### 域 01：认证与账户管理

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-01-01 | 账号密码注册、登录、登出与会话鉴权 | **已实现** | `POST /api/auth/{register,login,logout}`、`GET /api/me` | `PublicRouteHandler:handleAuthRoute`、`IdentityCases:{register,login,logout,authenticate}`、`Session`、`UserAccount`、`ApiRateLimiters` | Web: `Buyer.tsx`、`useConsoleSession.ts`；小程序: `pages/login/index`、`pages/account/index` | **L4(全栈) + L5(Web)**：`SpringMySqlBrowserE2EIT`、`SpringMySqlSmokeIT`、`http_acceptance.py`、`CommandActorMatrixTest`；`PC_STOREFRONT_ENABLED=false` 受限代注册缺 MySQL HTTP 专测 |
| CAP-01-02 | 微信小程序授权登录 | **等外部渠道或业务方决策** | `POST /api/auth/wechat` | `PublicRouteHandler:handleAuthRoute`、`IdentityCases:wechat`、`WechatIdentityAdapter:exchangeCode` | 小程序: `pages/login/index` | **L4-DB(并发) / L2(Mock)**：`Phase2Pr01ConcurrencyIT` 测并发首登；`project.config.json` 为 `touristappid`，未绑正式 AppID/HTTPS 域名，生产未配返 `503 WECHAT_LOGIN_NOT_CONFIGURED`，**L6 = 0** |
| CAP-01-03 | 平台初始管理员引导 | **已实现** | 启动引导（`BOOTSTRAP_ADMIN_LOGIN/PASSWORD`） | `RuntimeWiring:<init>`、`IdentityCases:bootstrap` | 无公开 HTTP 入口 | **L4(全栈)**：`SpringMySqlSmokeIT`、`docker_smoke.py`（CI Run `47252009263`）、`http_acceptance.py` |
| CAP-01-04 | 买家自助注销账号（匿名化与义务清查） | **有入口未闭环**（存在 P1 缺陷 `Finding-G1`） | `identity.deleteAccount` | `GovernanceCommandRegistry`、`IdentityCases:deleteAccount`、`UserAccount:anonymizeDeleted` | Web: `BuyerAddressBookPanel.tsx`；小程序: `pages/account/index` | **L4-DB**：有真实 MySQL `AccountDeletionConcurrencyIT`；**缺 L3 `http_acceptance.py`、L4 全栈与 L5**；**P1 缺陷 `Finding-G1`**：存在终态 `CANCELLED` 退款单时被永久拦截 `409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS` |

### 域 02：企业与商户管理

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-02-01 | 商家入驻申请、审核、驳回重提、暂停与恢复 | **已实现**（子路径 `resubmit`/`suspend`/`restore` 缺全栈 HTTP/E2E） | `merchant.{apply,review,resubmit,suspend,restore}`、`view=merchants` | `MerchantCommandRegistry`、`MerchantOnboardingCases`、`Merchant`、`MerchantPayeeBindings` | Web: `Buyer.tsx` (`LiveOnboarding`)、`management/MerchantsPage.tsx` | **L4-DB / L3(File)**：`MerchantPayeeBackfillMySqlIT`、`Phase2Pr01ConcurrencyIT`、`http_acceptance.py`（仅 `apply/review`）；`resubmit/suspend/restore` 缺 L3/L4 全栈与 L5；存在 P2 `F-LC-03`（驳回后无法改 `legalName` 且锁死 `merchantOwner`） |
| CAP-02-02 | 混合卖家身份类型调整（`SELF_OPERATED`/`FACTORY`/`MERCHANT`） | **已实现** | `merchant.sellerType` | `MerchantOnboardingCases:changeSellerType`、`SellerType` | Web: `management/MerchantsPage.tsx` | **L4(全栈) / L3(File)**：`SpringMySqlBrowserE2EIT`（造数）、`http_acceptance.py`、`CommandActorMatrixTest` |
| CAP-02-03 | 商家店铺主页配置与公开店铺查询 | **有入口未闭环**（`logoRef` 无公开读路由 `F-LC-04`） | `merchant.storefront`、`GET /api/shops/{merchantId}`、`view=storefronts` | `MerchantOnboardingCases:saveStorefront`、`CatalogQueryService:shop`、`Storefront` | Web: `StoreSettingsPage.tsx`、`ShopView.tsx`；小程序: `pages/shop/index` | **L5(Web 只读路由 B008) / L2(`storefront` 写)**：`merchant.storefront` 缺 L3/L4；P2 `F-LC-04`：上传 `logoRef` 后游客/买家无法加载图片 |
| CAP-02-04 | 商家多门店自提网点维护 | **已实现**（`update` 缺 L4/L5） | `merchant.pickupPointCreate`、`merchant.pickupPointUpdate`、`view=pickupPoints` | `MerchantOnboardingCases:{createPickupPoint,updatePickupPoint}`、`PickupPoint` | Web: `merchant/StoreSettingsPage.tsx` | **L4(全栈) + L5(Web B004)**：`PickupCountIT`、`SpringMySqlBrowserE2EIT(B004)`、`http_acceptance.py`；`update` 缺 L4/L5 |
| CAP-02-05 | 受控商品类目树维护与公开查询 | **已实现** | `category.save`、`GET /api/categories`、`view=categories` | `MerchantOnboardingCases:saveCategory`、`CatalogQueryService:categories`、`Category` | Web: `Products.tsx`；小程序: 首页/列表/详情/店铺 | **L4-DB / L2**：`Phase2Pr02SnapshotIsolationIT`（并发类目/停用）、单测；`category.save` 缺 L3 `http_acceptance.py` 与 L5 |
| CAP-02-06 | 历史商家预设成员批量设置命令 | **有入口未闭环**（无前端调用方 `F-ROLE-04`） | `merchant.member` | `MerchantCommandRegistry`、`MerchantOnboardingCases:member`、`AuthorizationCases:replacePresetRoles` | Web/小程序：**0 处调用**（统一改用 `role.binding`） | **L2**：有 `CommandActorMatrixTest` 与单测；缺前端入口、缺 L3/L4 回归 |

### 域 03：角色与权限管理

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-03-01 | 平台内置岗位授权与用户账号启停 | **已实现**（`userStatus` 缺 L3/L4 全栈） | `platform.roles`、`platform.userStatus` | `GovernanceCommandRegistry`、`IdentityCases:{grant,changeStatus}`、`PermissionRevision` | Web: `management/PermissionsPage.tsx` | **L3(File `platform.roles`) / L2(`userStatus`)**：`platform.userStatus` 缺 L3/L4/L5；存在 P2 `Finding-I2`（停用不吊销旧 Session，重启用后旧 Token 在 8h 内复活） |
| CAP-03-02 | 动态自定义角色与成员绑定（平台/商家双域） | **有入口未闭环**（权限口径分歧 `F-ROLE-02` + 新商家缺预设角色 `F-LC-02`） | `role.{create,update,binding}`、`view=roles/roleBindings` | `GovernanceCommandRegistry`、`AuthorizationCases`、`RoleDefinition`、`RoleBinding`、`AccessPolicy` | Web: `management/PermissionsPage.tsx`、`RoleBindingsSection.tsx` | **L4-DB(局部) / L2**：`EvidencePublicationIT` 含撤权竞态、`MySqlVerification(M015/M016)`；**缺 L3 `http_acceptance.py`、L4 全栈 HTTP 与 L5**；存在 `F-ROLE-02`/`I1`（待业务方决策）与 `F-LC-02` |

### 域 04–07：商品挂牌、批发交易、企业清仓与库存管理

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-04-01 | 公开商品目录检索、多维筛选与同 SPU 详情 | **已实现** | `GET /api/catalog`、`GET /api/catalog/{listingId}` | `PublicRouteHandler`、`CatalogQueryService`、`CatalogDetailHydrator`、`JdbcCatalogProjection`（V2/V5/V6） | Web: `storefront/*`；小程序: `home/wholesale/clearance/detail/shop` | **L4(全栈) + L5(Web)**：`CatalogProjectionRebuildIT`、`CatalogCutoverCounterexamplesIT`、`SpringMySqlBrowserE2EIT`、`http_acceptance.py`；小程序仅 L2 |
| CAP-04-02 | 商品挂牌审核、下架与重新送审 | **有入口未闭环**（审核图不可见 `F-ROLE-01` + 停用商家待审卡死 `F-LC-05`） | `listing.{review,suspend,resubmit}`、`view=listings/reviews` | `ListingCommandRegistry`、`ListingLifecycleCases`、`Listing`、`ListingState` | Web: `Products.tsx`、`OffersPage.tsx`、`ClearanceLotsPage.tsx` | **L4-DB / L3(File)**：`Phase2Pr01ConcurrencyIT`、`http_acceptance.py`（`review/suspend`）；`resubmit` 缺 L3/L4/L5；**P2 `F-ROLE-01`**：待审 `PRODUCT` 图审核员 404/422 不可见 |
| CAP-05-01 | 批发 SKU 创建、改价重审、修订与同店混批策略 | **已实现**（存在 P1 混批悖论 `F-LC-01`） | `wholesale.{create,reprice,revise,mixed}`、`view=offers/mixed` | `ListingCommandRegistry`、`WholesaleListingFlow`、`WholesaleOffer`、`MixedBatchPolicy` | Web: `merchant/OffersPage.tsx`、`MixedBatchPolicyDrawer.tsx` | **L4(全栈 B003 改价) / L2(`mixed`/`revise`)**：`wholesale.mixed` 与 `revise` 缺 L3/L4/L5；**P1 `F-LC-01`**：`minOrderQty % purchaseStep != 0` 遇 `waiveSkuMinimum=true` 凑混批反被拒 `422 INVALID_PURCHASE_STEP` |
| CAP-06-01 | 企业清仓批次创建（`TAKE_ALL`/`PIECE`、成色披露）与修订 | **已实现缺验证** | `clearance.{create,revise}`、`view=lots` | `ListingCommandRegistry`、`ClearanceListingFlow`、`ClearanceLot`、`ClearanceSaleMode` | Web: `merchant/ClearanceLotsPage.tsx` | **L3(File 仅 `TAKE_ALL` create) / L2(`PIECE` 与 `revise`)**：`clearance.create(PIECE)` 与 `clearance.revise` 缺 L3/L4 全栈与 L5 |
| CAP-06-02 | 清仓议价询单、报价签发、接受转单与撤回 | **已实现缺验证** | `quotation.{request,issue,accept,withdraw}`、`view=quotes` | `CommerceCommandRegistry`、`QuotationCases`、`Quotation` | Web: `storefront/*`、`InquiriesPage.tsx`、`QuotesPage.tsx`；小程序: `detail`/`quotes` | **L2（仅路由/单测，无独立 MySQL 业务 IT）**：`AccountDeletionConcurrencyIT` 仅造数测注销阻塞；不在 `http_acceptance.py` 与 E2E；P2 `F-LC-06`（未验库存/上限） |
| CAP-06-03 | 清仓看货预约申请、回复与取消 | **已实现缺验证** | `appointment.{request,reply,cancel}`、`view=appointments` | `CommerceCommandRegistry`、`AppointmentCases`、`Appointment` | Web: `storefront/*`、`InquiriesPage.tsx`、`QuotesPage.tsx`；小程序: `detail`/`quotes` | **L2**：仅有单测与 `AppointmentReplyContractTest`；完全缺 L3/L4/L5 |
| CAP-07-01 | 库存手动调整与清仓退货返仓入库 | **已实现缺验证** | `inventory.adjust`、`view=inventory` | `ListingCommandRegistry`、`InventoryCases:stock`、`InventoryItem` | Web: `InventoryPage.tsx`、`StockAdjustDrawer.tsx` | **L2**：有单测与 `ClearanceRefundStockConservationTest`；**缺 L3/L4 全栈与 L5** |
| CAP-07-02 | 历史清仓返仓实物核验、盘点与历史履约核定 | **已实现**（底层 MySQL IT 强，缺 HTTP/E2E） | `inventory.{verifyLegacyRestockUnit,recordLegacyStocktake,verifyLegacyFulfillment}` | `ListingCommandRegistry`、`InventoryCases`、`LegacyStockReview` | Web: `LegacyRestockReview.tsx`、`LegacyStocktakeReview.tsx` | **L4-DB**：`LegacyClearanceRestockIT`(4)、`LegacyStockIdentityIT`(7)、`LegacyWarehouseCountIT`(6) 全过；缺 L3/L5 |

### 域 08–09：进货车、结算预览与订单管理

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-08-01 | 批发进货车单品/多规格原子批加购与按店分组视图 | **已实现** | `cart.change`、`cart.batchChange`、`GET /api/cart` | `CommerceCommandRegistry`、`CartCases`、`CartViewProjector`、`Cart` | Web: `CartDrawer.tsx`、`ProductDetailModal.tsx`；小程序: `pages/detail/index`、`pages/cart/index` | **L4(全栈) + L5(Web B001/B002)**：`SpringMySqlBrowserE2EIT`、`http_acceptance.py`；小程序仅 L2；存在 Web 端请求代次缺陷 `F-FE-05` |
| CAP-09-01 | 结算预览（服务端权威计价、变价快照）与下单锁库 | **已实现**（存在潜伏 `F-LC-07` 与小程序 `F-MP-01` 竞态） | `checkout.preview`、`order.place`、`view=orders` | `CommerceCommandRegistry`、`CheckoutCases`、`CheckoutQuote`、`TradeOrder`、`StockReservation` | Web: `CheckoutModal.tsx`；小程序: `pages/checkout/index` | **L4(全栈) + L5(Web B002/B003/B010/B011)**：`SpringMySqlBrowserE2EIT`、`MySqlVerification`、`Phase2Pr02SnapshotIsolationIT`；**潜伏 P1 `F-LC-07`**（同单共享 `stockId` 预占覆盖）与 **P1 `F-MP-01`**（小程序切配送方式预览竞态） |
| CAP-09-02 | 买家取消未支付订单（直撤或转 `CLOSING` 待渠道关单） | **已实现**（缺 L5） | `order.cancel` | `PaymentCommandRegistry`、`PaymentCases:cancel`、`TradeOrderState` | Web: `BuyerCenterView.tsx`；小程序: `pages/order/index` | **L4-DB / L3(File)**：`Phase2Pr03PaymentFundsConcurrencyIT`、`http_acceptance.py`；缺 L5 E2E |

### 域 10：支付与退款

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-10-01 | 创建支付单（`WECHAT` / `BANK` / 非生产 `TEST`） | **已实现** | `payment.create`、`view=payments` | `PaymentCommandRegistry`、`PaymentCases:create`、`PaymentOrder` | Web: `CheckoutModal.tsx`、`PlatformFinancePage.tsx`；小程序: `pages/order/index` | **L4(全栈) + L5(Web B009)**：严格一单单一支付单与单一收款主体，`BANK` 限自营，`TEST` 生产物理禁启 |
| CAP-10-02 | 对公银行转账：水单上传、财务核验、无水单认领与未付关单 | **已实现**（`claimBank` 缺 L3/L5；真实专户待配置） | `payment.{voucher,verifyBank,claimBank,closeUnpaid}`、`view=vouchers` | `PaymentCommandRegistry`、`PaymentCases`、`PaymentVoucher` | Web: `PaymentsSection.tsx`、`BankVerificationDrawer.tsx`、`BankClaimModal.tsx`；小程序: `pages/order/index` | **L4(全栈 B009 核验) / L4-DB(`claimBank`/`closeUnpaid`)**：`http_acceptance.py` 仅测水单与 `closeUnpaid`；存在 P2 `FIND-DEF-06`（关开关后禁 `claimBank`）；**真实银行流水 L6 = 0** |
| CAP-10-03 | 微信支付小程序 JSAPI 预下单、查单、关单、原路退款与回调 | **等外部渠道或业务方决策** | `POST /api/wechat/{prepay,query,close,refund,refund-abnormal-resolve,simulator/pay}`、`POST /api/wechat/notify/{accountKey}` | `SpecialRouteDispatcher`、`PublicRouteHandler`、`WechatPaymentCases`、`WechatV3Gateway`、`WechatPaySimulator` | Web: `PaymentsSection.tsx`（缺 `WECHAT` 查单/关单按钮 `FIND-DEF-05`）、`RefundsSection.tsx`；小程序: `pages/order/index` | **L3(File 沙箱) / L4-DB(并发) / L2(42 项 APIv3 密码学测试)**；`LIVE_MODE=true` 物理禁模拟器；**真实微信普通商户号 0.01 元实单联调 L6 = 0** |
| CAP-10-04 | 迟到款异常冲正与非生产测试支付确认 | **已实现缺验证**（`reverseLate` 缺 L3/L4 全栈/L5） | `payment.reverseLate`、`payment.testConfirm` | `PaymentCommandRegistry`、`AfterSalesCases:resolveLatePayment`、`PaymentCases:testConfirm` | Web: `finance/PaymentsSection.tsx` | **L4-DB(`testConfirm`/迟到款并发) / L2(`reverseLate`)**：`payment.reverseLate` 缺 L3 HTTP、L4 全栈与 L5 |
| CAP-10-05 | 退款申请、财务双人复核确认与取消待审退款单 | **已实现**（`refund.cancel` 缺 L3/L4 全栈/L5） | `refund.{request,confirm,cancel}`、`view=refunds` | `AfterSalesCommandRegistry`、`AfterSalesCases`、`AfterSalesRefundFlow`、`RefundOrder` | Web: `MerchantAfterSalesPage.tsx`、`RefundsSection.tsx` | **L4(全栈 B005) / L4-DB(`cancel`)**：强制 Maker-Checker 双人审批；`refund.cancel` 缺 L3/L4 全栈与 L5 |

### 域 11 & 14：履约物流、门店自提、供应商代发与开放接口

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-11-01 | 公司仓快递发货、分批发货、累计签收与签收前改单号（限 1 次） | **已实现**（`correctTracking` 缺 L4/L5） | `shipment.{create,receive,correctTracking}`、`view=shipments` | `FulfillmentCommandRegistry`、`FulfillmentCases`、`Shipment` | Web: `ShippingPage.tsx`、`BuyerCenterView.tsx`；小程序: `pages/order/index` | **L4(全栈 B009) / L3(File)**：缺真实 MySQL 并发超发测试与 `correctTracking` 的 L4/L5 |
| CAP-11-02 | 门店自提备货、8 位动态码核查、部分核销、防爆破 429 与延期 | **已实现**（`extendPickup` 缺 L3/L4/L5） | `GET /api/pickup-code/{shipmentId}`、`POST /api/pickup-code/lookup`、`shipment.{pickup,extendPickup}` | `SpecialRouteDispatcher`、`PickupHandoverFlow`、`ApiRateLimiters` | Web: `ShippingPage.tsx`、`BuyerCenterView.tsx`；小程序: `pages/order/index` | **L4(全栈) + L5(Web B004)**：缺真实 MySQL 并发双核销测试与 `extendPickup` L3/L4；存在 P1 `FIND-DEF-04`（超期 `READY` 扫描退化）与 P2 `FIND-DEF-07`（内存限流桶） |
| CAP-11-03 | 历史多包裹在途退款归属核定 | **已实现缺验证** | `shipment.attributeHistoricalRefund` | `FulfillmentCommandRegistry`、`FulfillmentCases` | Web: `HistoricalRefundAttribution.tsx` | **L4-DB**：`HistoricalShipmentRefundIT` 通过；缺 L3/L5 |
| CAP-11-04 | 微信小程序发货信息异步同步与失败重投 | **等外部渠道或业务方决策** | `wechatShipping.retry`、`view=wechatShipping` | `FulfillmentCommandRegistry`、`WechatShippingSyncCases`、`WechatShippingAdapter` | Web: `finance/WechatShippingSection.tsx` | **L4(全栈 B009 沙箱) + L4-DB(`WechatSplitDeliveryIT`)**：`wechatShipping.retry` 缺 L3/L4 全栈；P2 `Finding-I3`（`run-jobs` 绕过租约）；**真实微信上报 L6 = 0** |
| CAP-11-05 | 物流轨迹查询与电子面单取号 | **等外部渠道或业务方决策**（存在 P1 缺陷 `FIND-DEF-01`） | `GET /api/shipments/{id}/tracking`、`POST /api/waybills/issue` | `SpecialRouteDispatcher`、`LogisticsQueryCases`、`HttpJson*Adapter`、`Simulated*Adapter` | Web: `ShippingPage.tsx`、`SupplierPortalPage.tsx`；小程序: `pages/order/index` | **L4(全栈 B009 沙箱) + L4-DB(`WaybillIdempotencyIT`)**：**P1 `FIND-DEF-01`**（`WaybillPending` 无恢复/取消路由，省 key 永久卡死）；P2 `FIND-DEF-02`（`E_WAYBILL` 死枚举）；**真实承运商 L6 = 0** |
| CAP-14-01 | 合作代发供应商建档、启停、门户成员与 ERP API 密钥轮换/吊销 | **已实现**（`update`/`revokeApiKey` 缺 L3/L4） | `supplier.{create,update,setState,setMembers,revokeApiKey}`、`POST /api/suppliers/{id}/api-key`、`view=suppliers` | `SupplierCommandRegistry`、`SupplierCases`、`Supplier` | Web: `merchant/SuppliersPage.tsx` | **L4-DB(`setState`) / L3(File `create/setMembers/api-key`)**：`update`/`revokeApiKey` 缺 L3/L4/L5；P2 `F-ROLE-03`（停用/存在性探测预言机） |
| CAP-14-02 | 付款自动拆单派发、供应商脱敏门户发货与 ERP API 密钥回调 | **已实现缺验证**（缺真实 MySQL 全链与 L5 门户发货） | `dispatch.ship`、`POST /api/supplier-api/shipments`、`view=dispatches&scope=supplier` | `FulfillmentCommandRegistry`、`PublicRouteHandler`、`SupplierDropshipFlow`、`SupplierDispatchSettlement` | Web: `SupplierPortalPage.tsx`（`#supplier`，脱敏视图 + 前端无成本 CSV） | **L4-DB(部分并发) / L3(File 完整)**：缺真实 Spring Boot + MySQL 完整代发 HTTP 闭环与门户发货 L5；注：无“手动派单/接单拒单”状态（自动派单直发） |

### 域 12：售后与争议

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-12-01 | 售后申请（`REFUND_ONLY`/`RETURN_REFUND`）、可退池查询与商家审核 | **已实现** | `GET /api/orders/{id}/aftersales-pools`、`aftersales.{open,review}`、`view=aftersales` | `AfterSalesCommandRegistry`、`AfterSalesCases`、`RefundTargetPolicy`、`AfterSalesCase`、`RefundBudget` | Web: `BuyerCenterView.tsx`、`MerchantAfterSalesPage.tsx`、`AfterSalesPage.tsx`；小程序: `pages/aftersales/index` | **L4(全栈 B005 仅退款) / L3(File)**：`RETURN_REFUND` 未进 L3/L4 全栈/L5 |
| CAP-12-02 | 退货寄回、商家验货、买家撤回、升级争议、平台仲裁与历史来源归因 | **已实现缺验证**（P0 覆盖空白） | `aftersales.{return,inspect,withdraw,dispute,attributeRefundSource}` | `AfterSalesCommandRegistry`、`AfterSalesCases`、`AfterSalesReturnFlow` | Web: 买家/商家/平台售后页；小程序: `pages/aftersales/index` | **L4-DB(局部 `ReturnShipmentDeadlineIT`/`HistoricalRefundSourceIT`) / L2**：**整条 5 命令不在 `http_acceptance.py` 也不在 `live-behavioral-e2e.cjs`** |

### 域 13：财务与发票

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-13-01 | 自营电子发票：抬头维护、开票申请、财务传 PDF、驳回与退款红冲闭环 | **已实现**（`profileDelete`/`reject` 缺 L3/L4） | `invoice.{profileSave,profileDelete,request,issue,reject,markRedFlushed}`、`view=invoiceProfiles/invoices` | `InvoiceCommandRegistry`、`InvoiceCases`、`InvoiceProfile`、`InvoiceRequest` | Web: `BuyerCenterView.tsx`、`InvoicesSection.tsx`、`InvoiceHistory.tsx`；小程序: `pages/invoices/index` | **L4(全栈) + L5(Web B005)**：`SpringMySqlBrowserE2EIT(B005)`、`InvoiceClaimConcurrencyIT`、`http_acceptance.py`；`profileDelete/reject` 缺 L3/L4；P2 `Finding-H1`（待核验期二次退款漏追加原因）；**数电税控自动开票 L6 = 0** |
| CAP-13-02 | 平台财务渠道账单周期对账（≤5000 行、≤35 天窗口） | **已实现缺验证** | `finance.reconcile`、`view=reconciliation` | `GovernanceCommandRegistry`、`ReconciliationCases`、`Reconciliation`、`StatementMatching` | Web: `finance/ReconciliationSection.tsx` | **L4-DB**：`MySqlVerification(M017/M018)`；**缺 L3 `http_acceptance.py`、L4 全栈 HTTP 与 L5**；P1 `FIND-DEF-04`（全扫商家历史 `SUCCEEDED` 支付/退款单） |
| CAP-13-03 | 代发供应商结算成本对账报表查询与 CSV 导出 | **已实现缺验证** | `GET /api/reports/supplier-reconciliation` | `SpecialRouteDispatcher`、`SupplierReconciliationQueryService` | Web: `ReconciliationSection.tsx`、`SuppliersPage.tsx`（含公式注入防护） | **L5(Web B007 CSV 转义) / L3(File)**：缺真实 MySQL 大单量对账与 N+1 基准（P1 `FIND-DEF-04`） |

### 域 15–17：凭证存储、系统运维安全与通用查询

| 能力 ID | 能力名称 | 分类 | API / 命令 / 视图 | 源码证据（`PINNED_SHA`） | Web / 小程序入口 | 最高覆盖等级与缺口说明 |
|---|---|---|---|---|---|---|
| CAP-15-01 | 凭证/图片/PDF 上传（Magic Bytes）、公开商品图与受控下载 | **有入口未闭环**（待审商品图审核不可见 `F-ROLE-01`） | `evidence.upload`、`GET /api/media/{lid}/{eid}`、`GET /api/order-media/{oid}/{eid}`、`GET /api/evidence/{id}` | `GovernanceCommandRegistry`、`EvidenceCases`、`LocalBlobStore` | Web: `EvidenceImage.tsx`、`ProductGalleryUploader.tsx`；小程序: 多页 | **L4(全栈) + L4-DB(`EvidencePublicationIT` 10 项)**；P2 `F-ROLE-01` 待审 `PRODUCT` 图审核员 404/422 |
| CAP-16-01 | 健康探活、后台定时任务与多实例数据库租约 | **已实现** | `GET /api/health`、`POST /api/admin/run-jobs`、`ReliabilityJobs`、`WechatCompensationJob` | `PublicRouteHandler`、`SpecialRouteDispatcher`、`JobLeaseCoordinator`、`SchedulerLease` | Web: `management/SettingsPage.tsx`；小程序: `home/login/order` | **L4(全栈) + L4-DB(`MultiInstanceJobCoordinationMySqlIT`)**：P2 `Finding-I3`（`run-jobs` 调 `wechatShipping.sweep()` 绕过租约） |
| CAP-16-02 | 21 类敏感聚合 AES-256-GCM 信封加密、在线 CAS 密钥轮换与加密备份恢复 | **已实现** | `GET /api/admin/pii-encryption-status`、`POST /api/admin/reencrypt-pii`、`tools/backup_market.py`、`tools/restore_verify.py` | `PlatformMaintenanceCases`、`AggregateEnvelopeCipher`、`JdbcKeyRotation`、`BackupArchiveCipher`、`RestoreIntegrityVerifier` | Web: `management/SettingsPage.tsx`（仅 `ADMIN`） | **L4-DB/Ops**：`PiiEncryptionAndBackupIT` 在本地 MySQL 8.0.31 与 CI 8.4 均通过；独立 CLI 闭环由 `acc-mysql` 补充验证；生产 PITR/离机演练待部署后签收 |
| CAP-17-01 | 平台/商家经营看板（权限物理裁剪 + V7/V8 物化事实表） | **已实现** | `GET /api/dashboard` | `DashboardQueryService`、`JdbcDashboardProjection`（V7/V8） | Web: `Dashboards.tsx`、`MerchantDashboardPage.tsx` | **L4(全栈) + L4-DB(`DashboardProjectionMySqlIT` 4 项 + `DashboardQueryBenchmarkMySqlIT` 1000 单 16ms)** |
| CAP-17-02 | 通用 29 视图游标分页查询、单资源防枚举读与幂等回执只读恢复 | **已实现** | `GET /api/query`、`GET /api/resources/{view}/{id}`、`GET /api/command-receipts` | `ResourceQueryService`、`ReadAccessPolicy`、`ResourceMaskingPolicy`、`CommandReceiptQueryService` | Web: 全工作区（含 B006/B010）；小程序: 多页 | **L4(全栈) + L5(Web B006/B010/B011)**：注：`view=outbox`/`inbox` 仅 API 无前端 UI（`Finding-I4`）；`view=shipments&scope=supplier` 存在全库扫描风险（`FIND-DEF-04`） |
| CAP-17-03 | 原生微信小程序买家端（15 页） | **有入口未闭环**（缺正式 AppID/真机/L5 E2E + `F-MP-01` 结算竞态） | 消费 22 条写命令 + 公开/受控只读接口 | `clients/mini-program/app.json`、`pages/*`、`utils/*`、`project.config.json` | 15 页全量源码就绪 | **L2（+ 7/15 页模拟器静态渲染抽查，非 E2E）**：`test:mp-checkjs` + `C001–C046` 通过；**15 页全站缺 L5 端到端操作与真机提审（L6）**；存在 P1 `F-MP-01`（PR `#220` 治理修复中） |

---

## 3. 数据库表与 Flyway 迁移映射（`V1`–`V8`）

| 迁移版本 | 文件位置 | 涉及表 / 关键索引与列 | 支撑能力 |
|---|---|---|---|
| **V1** | `db/migration/V1__market_aggregate_store.sql` | `aggregate_snapshot`（全部 38 个聚合根快照，PK `(aggregate_type, aggregate_id)`，索引 `ix_owner`/`ix_merchant`/`ix_state`）、`unique_claim`（全局唯一占位）、`market_schema_history` | 全部聚合持久化、CAS 乐观锁与全局业务唯一性 |
| **V2** | `db/migration/V2__catalog_search_projection.sql` | `catalog_projection`、`catalog_rebuild_state` | `GET /api/catalog`、`GET /api/catalog/{listingId}` |
| **V3** | `db/migration/V3__aggregate_payload_schema_version.sql` | `aggregate_snapshot.payload_schema_version` | 聚合快照版本演进（`SnapshotUpcasters`） |
| **V4** | `db/migration/V4__aggregate_updated_at_index.sql` | `aggregate_snapshot.updated_at_ms` 及复合倒序索引 | `/api/query` 最新优先游标分页（11 个倒序视图） |
| **V5** | `db/migration/V5__catalog_source_keys.sql` | `catalog_projection` 来源键扩展列（`target_id`/`stock_id` 等） | 目录投影重建与来源追踪 |
| **V6** | `market-app/src/main/flyway/db/migration/V6__rebuild_catalog_history.java` | Java 迁移，调用 `CatalogProjectionRebuild.run`（兼容 PII 加密） | 存量 V1–V4 平滑升级至 V5/V6 |
| **V7** | `db/migration/V7__dashboard_financial_projection.sql` | `dashboard_order_fact`、`dashboard_payment_fact`、`dashboard_refund_fact`、`dashboard_rebuild_state` | `GET /api/dashboard` 生产体量无全扫聚合 |
| **V8** | `db/migration/V8__dashboard_projection_version_guard.sql` | 三张事实表追加 `aggregate_version`、`snapshot_updated_at_ms` 与水位线索引 | 防止并发乱序覆盖与漂移自动熔断自愈 |

---

## 4. 仅设计文档候选（vNext，覆盖等级 `L0`，非首期试点缺失）

以下能力仅存在于 `docs/baseline/04..07`、`SDD-015/016`、`docs/api/openapi-p0-vnext-proposal.json`（16 条未上线路径）或归档 Tag，**在 `PINNED_SHA=1c885b41` 运行时不存在，不得计为首期缺陷或缺失**：

| 候选能力 | 提案 API / 命令（均未上线） | 来源与说明 |
|---|---|---|
| 企业多人采购组织与成员权限（`BuyerRef` / `BuyerOrganization`） | `buyer.organization.create`、`buyer.organization.member.change` | `docs/baseline/06` §2、`07` PR-01；历史原型归档于 Tag `archive/buyer-org-rbac-v2` |
| 企业员工获授权个人微信代付企业订单 | 扩展 `payment.create` 记录 `BuyerRef`/授权人/实际付款人 | `docs/baseline/06` §2、`07` PR-06 |
| SKU 小数数量（0–3 位）、6 位单价精度与单位换算 | `cart.scope.change` 等 | `docs/baseline/06` §3、`07` PR-02；当前全站整数 `int` 数量与分币 `long` |
| 批发标准 SKU 线上正式询价议价转单 | `offer.quote.{request,issue,accept}` | `docs/baseline/06` §3；当前仅清仓支持 `quotation.*`，是否补齐待老板 D8 拍板 |
| 多商家采购车一键自动拆单提交（`OrderSubmission`） | `checkout.groups.preview`、`order.submission.create` | `docs/baseline/06` §4；当前强制一单一商家（`ONE_MERCHANT_PER_ORDER`） |
| 区域运费模板（首件/续件、首重/续重） | 扩展 `checkout.groups.preview` | `docs/baseline/06` §4；当前按商品固定 `deliveryFeeCents`（自提为 0） |
| 清仓异构源资产预划分明确子批次 | `clearance.split-plan.create` | `docs/baseline/06` §3；当前按单个 `ClearanceLot` `TAKE_ALL`/`PIECE` 销售 |
| 对公转账银行工作日历两阶段保留 | `bank.hold.start`、`bank.proof.submit` | `docs/baseline/06` §5；当前为自然小时 TTL（24h 上传 + 72h 核验） |
| 整单有效验收与满 7 自然日条件自动验收 | `order.acceptance.confirm` 等 | `docs/baseline/06` §6；当前为买家手动 `shipment.receive` 或门店 `shipment.pickup` |
| 第三方有效验收 +7 日结算资格、佣金费率与放款账本 | `settlement.review` | `docs/baseline/06` §6、`07` PR-07；当前无自动分账/佣金扣费 |
| 第三方卖家统一发票登记与平台服务费开票 | `invoice.register` | `docs/baseline/06` §6；当前仅自营 PDF 电子发票（`INVOICE_SELF_OPERATED_ONLY`） |

---

## 5. 明确后置或不支持的能力

| 能力项 | 当前代码事实与物理边界 | 来源依据 |
|---|---|---|
| **B 模式：平台代收后自动分账转付供应商（二清风险）** | 代码无收付通/自动清分账本，`WechatV3Gateway.java:37` 明确拒绝实现 | `docs/product/00`、`02` §2.2 |
| **跨商家合并支付单 / 资金池** | `CheckoutCases:preview` 硬拦截 `422 ONE_MERCHANT_PER_ORDER`、`ONE_SCENE_PER_ORDER` | `AGENTS.md`、`CheckoutCases.java:99-102` |
| **PC 端微信 Native 扫码支付** | 仅实现小程序 JSAPI 预下单（`/v3/pay[/partner]/transactions/jsapi`），PC 端引导至小程序或走对公银行 | `docs/product/00` §2、`WechatV3Gateway.java:220` |
| **服务端跨端共享收货地址簿** | 无 AddressBook 聚合；小程序用 `wx.chooseAddress`，Web 本地存储 | `docs/product/00` §2 |
| **数电发票税控 API 自动开具与红冲** | 当前为财务线下开具后上传 PDF 凭证登记，强制校验 `%PDF-` 魔数 | `docs/product/00` §4、`InvoiceCases.java` |
| **WMS / ERP 深度库存同步、称重改价、手动派单/供应商接单拒单、换货/折让退款** | 仅本地 `InventoryItem` 权威；代发自动拆派直发；售后仅 `REFUND_ONLY`/`RETURN_REFUND` 按成交单价比例计价 | `FulfillmentDispatchState.java`、`AfterSalesType.java` |

---

## 6. 等待真实外部渠道或业务方决策的能力（`L6 = 0`）

| 事项 | 软件就绪度 | 阻塞方 / 放行门禁 |
|---|---|---|
| **老板试点边界拍板（D1–D9）** | Mode-A 门禁（`ALLOWED_SELLER_TYPES`、`ENABLED_SCENES`、`PC_STOREFRONT_ENABLED`）已代码落地 | 书面确认：首期仅开 A 模式、首批 3–10 家供应商与 50–200 SKU、是否补批发询价（D8）、种子客户与成功指标 |
| **微信普通商户号真实 0.01 元实付与原路退款联调** | `WechatV3Gateway`（APIv3 签名/验签/AEAD 解密/查单/关单/退款/异常收口）已过 42 项测试；`LIVE_MODE=true` 禁模拟器 | 核实公司商户号主体（D2）、签发 `FUNDS_APPROVAL_REF`、配真实证书与 HTTPS 回调域名并跑通 0.01 元真单 |
| **微信小程序正式主体接入、真机测试与微信提审** | 15 页源码通过 `test:mp-checkjs` 与 `C001–C046`；`WechatIdentityAdapter` 与 `WechatShippingAdapter` 已就绪 | 替换 `touristappid` 为正式 AppID、配 HTTPS 合法域名、补 `tabBar` 图标与隐私协议、真机联调并通过微信审核 |
| **公司真实对公收款专户配置** | `Settings` 在 `LIVE_MODE=true && BANK_TRANSFER_ENABLED=true` 强制校验三元组非空 | 财务提供真实户名/开户行/账号并录入生产配置 |
| **真实物流轨迹与电子面单服务商对接** | 通用 `HttpJsonTrackingAdapter`/`HttpJsonWaybillAdapter` 已实现，未配默认 `503` fail-closed | 决策是否采购快递100/快递鸟及面单账号（D7）并按服务商报文适配；同步决策 `FIND-DEF-01` 恢复策略 |
| **生产主机/托管 MySQL 8.4/反代/离机备份恢复签收** | `Dockerfile`、`compose.prod.yaml`、Flyway `V1–V8`、`/api/health`、`backup_market.py`/`restore_verify.py` 已就绪 | 采购正式域名/TLS 证书/托管 MySQL 8.4/持久附件盘，配 `TRUSTED_PROXY_CIDRS` 与离机恢复演练签收 |
