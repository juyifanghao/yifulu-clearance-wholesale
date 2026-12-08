> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.0 角色与权限矩阵（Role & Permission Matrix）

> **验收固定基准 SHA（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（`origin/main`）  
> **核心源码依据**：`PermissionCatalog.java`、`AccessPolicy.java`、`ReadAccessPolicy.java`、`ResourceMaskingPolicy.java`、`IdentityCases.java`、`AuthorizationCases.java`、`CaseSupport.java`、`ApiRouter.java`、`PublicRouteHandler.java`、`SpecialRouteDispatcher.java`、`SupplierDropshipFlow.java`、`WechatV3Gateway.java`、`CommandReceiptQueryService.java`、`DashboardQueryService.java`、`EvidenceCases.java`、`HttpStatusMapper.java`、`clients/admin-web/src/domain/accessControl.ts`。  
> **证据诚实原则**：本矩阵第 5 节严格区分 **`L1 源码推导`**（基于 `HttpStatusMapper` + 19 个 `*ErrorCode` 枚举的 `ErrorCategory` 逐条核实）与 **`L2/L3/L4 已有自动化测试断言来源`**，绝不将静态推导冒充真实执行结果；真实执行记录见 [baseline-results.md](baseline-results.md)。

---

## 1. 运行时认证与鉴权架构（代码事实）

1. **安全响应头**：Spring Boot 经 `BrowserSecurityFilter`（`market-app/.../spring/BrowserSecurityFilter.java:11-23`）为全部响应添加 `X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin` 与 `CSP`，并对 `/api/*` 与 `/actuator/*` 强制 `Cache-Control: no-store`。
2. **统一路由内核 `ApiRouter`（Spring `MarketController` 与本地 `LocalServer` 共用）**：
   - **前置预检 `ApiRouter.preflight`**（`ApiRouter.java:181-241`）：在读取请求体前校验 `Content-Length` 上限（默认 256 KiB、`finance.reconcile` 2 MiB、`evidence.upload` 4 MB → 超限 `413 REQUEST_TOO_LARGE`），并对 `evidence.upload` 与 `finance.reconcile` 前置执行 Bearer 鉴权、权限校验（对账）与限流（防大包 DoS）。
   - **公开与外部回调路由 `PublicRouteHandler.dispatch`**（`PublicRouteHandler.java:76-130`）：无需 Bearer Session，仅限：
     - 外部回调：`POST /api/wechat/notify/{accountKey}`（RSA-SHA256 验签 + 5 分钟窗 + AES-256-GCM 解密）、`POST /api/supplier-api/shipments`（`X-Supplier-Id` + `X-Supplier-Key` 常量时间 SHA-256 比对 + 防爆破限流）；
     - 认证：`POST /api/auth/{register,login,wechat,logout}`（`logout` 内部强验 Bearer；`PC_STOREFRONT_ENABLED=false` 时 `register` 须由持 `ADMIN`/`platform.role.manage`/`merchant.staff.manage` 的 Bearer 代建）；
     - 公开只读：`GET /api/health`、`GET /api/categories`、`GET /api/shops/{merchantId}`、`GET /api/catalog`、`GET /api/catalog/{listingId}`、`GET /api/media/{listingId}/{evidenceId}`（仅在售且活跃商家公开图）。
   - **Bearer 会话认证 `IdentityCases.authenticate`**（`IdentityCases.java:180-190`）：提取 `Authorization: Bearer <token>`（40–100 字符，否则 `401 UNAUTHORIZED`），查 `Session(sha256(token))` 校验 `!revoked && now < expiresAt`（8 小时 TTL，否则 `401 UNAUTHORIZED`），再现时校验 `UserAccount.enabled()`（停用/注销立即返 `403 ACCOUNT_DISABLED`）。**绝不信任客户端传入的 `actorId`/`tenantId`/角色头或字段。**
3. **写命令与幂等回放权限核查 `CaseSupport.writeWithIdentity`**（`CaseSupport.java:306-412`）：
   - 执行顺序：`authenticate` → 查 `CommandReceipt(sha256(actorId + "\n" + command + "\n" + key))` → 若存在历史回执，走 **`authorizedReplay`（优先重跑 `guard`/`receiptGuard` 现行权限/归属校验，再比对规范化 payload SHA-256 指纹）** → 首次执行跑 `guard` → 执行 `action` → 同事务写 `CommandReceipt` + `AuditEntry` + `OutboxEvent`。**撤权后重放曾成功的旧 `Idempotency-Key` 仍被立即拒绝。**
4. **读侧隔离与防枚举策略**：
   - `GET /api/query`（列表）：缺权限或跨商家传无权 `merchantId` 返 `403 FORBIDDEN`（不存在的 `merchantId` 返 `404 NOT_FOUND`）；
   - `GET /api/resources/{view}/{id}`（单资源）：已登录但无权/跨主体/撤权访问统一返 **`404 NOT_FOUND`** 防 ID 枚举（`ReadAccessPolicy.java:268,325`）；
   - `GET /api/dashboard`（经营看板）：按现时持有权限**物理裁剪未授权指标键**（键缺席而非置 `null`），零权限用户返 `403 FORBIDDEN`。

---

## 2. 真实角色清单与任务角色对照（严格以代码为准，零编造）

| 任务列出的角色 | 代码中是否存在 | 真实标识与代码实现方式 | 权威源码位置 |
|---|---|---|---|
| **1. 游客** | **存在** | 未登录匿名访客（无 Bearer Token，日志主体 `anonymous`） | `PublicRouteHandler.java:76-130`、`ApiRouter.java:305` |
| **2. 注册买家** | **存在** | 任意启用态 `UserAccount`（无需任何 `RoleBinding` 即天然具备买家能力；后台账号以个人买方下单受同等约束） | `IdentityCases.java:113-190`、`AccessPolicy.java:254-256` |
| **3. 商家负责人 & 商家员工** | **存在** | **负责人**：`Merchant.ownerId == actor.userId`（`ROLE_OWNER="OWNER"`，自动享有全部 16 项 `merchant.*` 权限）。<br>**预设商家员工岗位（3 个）**：`CATALOG`（9 权）、`FULFILLMENT`（4 权）、`AFTERSALES`（4 权）。<br>**动态自定义商家角色**：由店主或持 `merchant.staff.manage` 员工经 `role.create` 在单个 `merchantId` 作用域内组合 16 项 `merchant.*` 权限（受子集防提权约束） | `PermissionCatalog.java:30-82,137-155`、`AccessPolicy.java:119-153`、`AuthorizationCases.java` |
| **4. 公司自营运营人员** | **代码中不存在独立角色** | **无 `SELF_OPERATED_OPS` 或自营专属角色码。** 通过 `Merchant.sellerType == SELF_OPERATED` 区分自营主体，由该自营商家的店主（`OWNER`）及商家员工承载日常运营（演示种子 `demo_seller_self`）。Mode-A（`ALLOWED_SELLER_TYPES=SELF_OPERATED`）启用时，`merchant.apply`/`resubmit` 额外限制仅 `ADMIN` 可提交 | `SellerType.java`、`MerchantOnboardingCases.java:122-125,247-250` |
| **5. 合作代发供应商** | **存在（双形态）** | ① **门户操作员**：普通 `UserAccount` 被加入 `Supplier(state=ACTIVE).memberUserIds`，`/api/me` 返回工作区 `SUPPLIER` 与 `suppliers[]`，无 `PermissionCatalog` 码，走 `AccessPolicy.supplier()` 校验；<br>② **外部 ERP API 回调身份**：见第 10 项 | `Supplier.java`、`AccessPolicy.java:196-252`、`SupplierDropshipFlow.java` |
| **6. 平台运营** | **代码中不存在独立预设角色** | **无 `OPERATOR`/`PLATFORM_OPS` 预设角色。** 日常平台运营拆分给预设 **`SUPPORT`**（`platform.order.read` + `platform.aftersales.decide`）、**`REVIEWER`**（含 `platform.catalog.manage`）与 **`ADMIN`**；如需复合“平台运营”岗位，须由 `ADMIN` 经 `role.create(scopeType=PLATFORM)` 自定义组合 | `PermissionCatalog.java:49-73` |
| **7. 平台审核人员** | **存在** | 平台预设角色 **`REVIEWER`**（4 权：`platform.merchant.review`、`platform.clearance.review`、`platform.wholesale.review`、`platform.catalog.manage`） | `PermissionCatalog.java:50,69-71` |
| **8. 财务及开票人员** | **存在（合并为 `FINANCE`，无独立开票角色）** | 平台预设角色 **`FINANCE`**（2 权：`platform.payment.verify`、`platform.reconciliation.read`）。**无独立 `INVOICING` 角色或 `platform.invoice.*` 权限码**：开票/驳回/红冲复用 `platform.payment.verify`（上传/下载发票 PDF 亦允许 `platform.reconciliation.read`）；退款确认/放款强制双人复核（两账号同持 `FINANCE` 但 `userId` 不同） | `PermissionCatalog.java:51,72`、`InvoiceCases.java:178,213,236`、`EvidenceCases.java:130-132` |
| **9. 平台管理员** | **存在** | 平台预设角色 **`ADMIN`**（由 `BOOTSTRAP_ADMIN_*` 引导或已有 `ADMIN` 绑定），自动拥有全部 10 项 `platform.*` 权限及多项硬编码 `ADMIN` 独享治理/运维接口 | `PermissionCatalog.java:49,95-96`、`IdentityCases.java:69-94,202,220`、`AuthorizationCases.java:461` |
| **10. 外部系统回调身份** | **存在 2 种（其余无）** | ① **微信支付 APIv3 回调**：`POST /api/wechat/notify/{accountKey}`，RSA 验签 + AEAD-AES-256-GCM 解密，审计主体 `Actor("system:wechat")`；<br>② **供应商 ERP 发货回调**：`POST /api/supplier-api/shipments`，`X-Supplier-Id` + `X-Supplier-Key` 常量时间哈希比对 + 防爆破限流，审计主体 `Actor("supplier:<id>")`；<br>③ 物流轨迹/电子面单/税控 Webhook：**代码中不存在** | `PublicRouteHandler.java:79-84,132-151`、`WechatV3Gateway.java:256-278`、`SupplierDropshipFlow.java:59-118` |
| *附：企业采购组织角色* | **当前主干不存在** | 历史原型归档至 Tag `archive/buyer-org-rbac-v2`，`PINNED_SHA` 无组织聚合与表 | `docs/product/00` §2 |

---

## 3. 全量 26 项 `PermissionCatalog` 权限码与预设角色权限包

### 3.1 平台域预设角色（4 个，10 项 `platform.*` 权限）

| 权限码 | `ADMIN` | `REVIEWER` | `FINANCE` | `SUPPORT` | 核心写命令 / 只读视图授权范围 |
|---|:---:|:---:|:---:|:---:|---|
| `platform.merchant.review` | ✅ | ✅ | — | — | `merchant.{review,sellerType,suspend,restore}`；读 `merchants`/`storefronts`/`pickupPoints`/`reviews`/`suppliers`；下载 `QUALIFICATION` |
| `platform.clearance.review` | ✅ | ✅ | — | — | `listing.review`(CLEARANCE)；读 `lots`/`listings`(CLEARANCE)/`reviews`；下载 `WAREHOUSE_RECEIPT` |
| `platform.wholesale.review` | ✅ | ✅ | — | — | `listing.review`(WHOLESALE)；读 `offers`/`mixed`/`listings`(WHOLESALE)/`reviews` |
| `platform.catalog.manage` | ✅ | ✅ | — | — | `category.save`、`listing.suspend`(独立非本店成员)；读 `categories`/`listings`/`lots`/`offers`/`mixed`/`pickupPoints` |
| `platform.order.read` | ✅ | — | — | ✅ | 读 `orders`(脱敏手机号、隐藏供应商成本)/`shipments`/`dispatches`(隐藏成本)/`wechatShipping`/`pickupPoints`/`suppliers`；`/api/order-media`；`/api/shipments/{id}/tracking` |
| `platform.aftersales.decide` | ✅ | — | — | ✅ | `aftersales.review`(DISPUTED 仲裁)、`aftersales.attributeRefundSource`、`shipment.attributeHistoricalRefund`、`inventory.{verifyLegacyRestockUnit,recordLegacyStocktake,verifyLegacyFulfillment}`、上传 `WAREHOUSE_RECEIPT`；读 `aftersales`/`orders`/`shipments`；下载 `AFTERSALES`/`WAREHOUSE_RECEIPT` |
| `platform.payment.verify` | ✅ | — | ✅ | — | `payment.{verifyBank,claimBank,testConfirm,closeUnpaid,reverseLate}`、`refund.{request,confirm,cancel}`、`/api/wechat/{query,close,refund,refund-abnormal-resolve}`、`wechatShipping.retry`、`invoice.{issue,reject,markRedFlushed}`、上传 `INVOICE`；读 `orders`(收件人/地址/手机号脱敏，隐藏供应商编号与成本)/`payments`/`vouchers`/`refunds`/`invoices`/`wechatShipping`；下载 `PAYMENT`/`INVOICE` |
| `platform.reconciliation.read` | ✅ | — | ✅ | — | `finance.reconcile`、`GET /api/reports/supplier-reconciliation`、上传 `INVOICE`；读 `reconciliation`/`payments`/`vouchers`/`refunds`/`invoices`/`suppliers`/`dispatches`(含成本)；看板财务指标 |
| `platform.role.manage` | ✅ | — | — | — | 读 `roles`/`roleBindings`(scope=platform)；`PC_STOREFRONT_ENABLED=false` 时允许代注册（**注：平台写 `role.*`/`platform.*` 仍硬编码要求 `ADMIN`，见 `F-ROLE-02` 待决策**） |
| `platform.audit.read` | ✅ | — | — | — | 读 `audit`、`reviews` |

### 3.2 商家域预设角色（店主 + 3 个员工预设岗位，16 项 `merchant.*` 权限）

| 权限码 | 店主 `OWNER` | `CATALOG` | `FULFILLMENT` | `AFTERSALES` | 核心写命令 / 只读视图授权范围（严格限定本 `merchantId`） |
|---|:---:|:---:|:---:|:---:|---|
| `merchant.clearance.create` | ✅ | ✅ | — | — | `clearance.create`；读 `lots`/`listings`/`reviews`/`suppliers` |
| `merchant.clearance.edit` | ✅ | ✅ | — | — | `clearance.revise`、`listing.{suspend,resubmit}`(CLEARANCE)、`appointment.{reply,cancel}` |
| `merchant.wholesale.create` | ✅ | ✅ | — | — | `wholesale.create`、`wholesale.mixed`；读 `offers`/`mixed`/`listings`/`reviews`/`suppliers` |
| `merchant.wholesale.edit` | ✅ | ✅ | — | — | `wholesale.{reprice,revise}`、`listing.{suspend,resubmit}`(WHOLESALE) |
| `merchant.inventory.read` | ✅ | ✅ | ✅ | — | 读 `inventory`/`lots`/`offers`/`mixed`/`listings` |
| `merchant.inventory.adjust` | ✅ | ✅ | — | — | `inventory.adjust`；读 `inventory` |
| `merchant.quote.read` | ✅ | ✅ | — | — | 读 `quotes`/`appointments` |
| `merchant.quote.reply` | ✅ | ✅ | — | — | `quotation.{issue,withdraw}`、`appointment.{reply,cancel}` |
| `merchant.order.read` | ✅ | — | ✅ | ✅ | 读 `orders`(含供应商成本)/`shipments`/`dispatches`/`wechatShipping`/`invoices`/`pickupPoints`/`suppliers`、`/api/reports/supplier-reconciliation`、`/api/order-media`、`/api/shipments/{id}/tracking`、下载已开 `INVOICE` PDF |
| `merchant.order.ship` | ✅ | — | ✅ | — | `shipment.{create,extendPickup,correctTracking}`、`POST /api/waybills/issue`(商家仓)、`merchant.pickupPoint{Create,Update}`；读订单/物流/派单/对账 |
| `merchant.pickup.verify` | ✅ | — | ✅ | — | `POST /api/pickup-code/lookup`、`shipment.pickup`、`merchant.pickupPoint{Create,Update}`；读订单/包裹/自提点 |
| `merchant.aftersales.read` | ✅ | — | — | ✅ | 读 `aftersales`/`payments`/`refunds`、`/api/order-media`、`/api/shipments/{id}/tracking`、下载关联 `AFTERSALES` 凭证 |
| `merchant.aftersales.review` | ✅ | — | — | ✅ | `aftersales.review`(APPLIED 初审，禁自审己单)、`aftersales.inspect`(退货验货) |
| `merchant.refund.request` | ✅ | — | — | ✅ | `refund.request`(对 `APPROVED` 售后发起退款意图，禁自审己单) |
| `merchant.staff.manage` | ✅ | — | — | — | `merchant.member`、`role.{create,update,binding}`(MERCHANT 域，受子集防提权约束)、`supplier.{create,update,setState,setMembers,revokeApiKey}`、`POST /api/suppliers/{id}/api-key`、`PC_STOREFRONT_ENABLED=false` 时允许代注册；读角色/绑定/店铺/供应商 |
| `merchant.shop.edit` | ✅ | ✅ | — | — | `merchant.storefront`、`merchant.pickupPoint{Create,Update}`；读 `storefronts`/`pickupPoints`/`reviews` |

---

## 4. 各真实角色九维画像（R1–R9）

### R1：游客（未登录匿名访客）
- **身份来源 / 作用域**：无 Bearer Token（`anonymous`）；可调 `POST /api/auth/{login,wechat}` 及 `PC_STOREFRONT_ENABLED=true` 下的 `POST /api/auth/register`。
- **可访问页面**：Web `/` 买家商城（`PC_STOREFRONT_ENABLED=false` 时重定向后台登录）；小程序 `home`/`wholesale`/`clearance`/`detail`/`shop`/`login`/`privacy`。
- **可执行命令 / 可查询资源**：**0 条写命令**（均 `401 UNAUTHORIZED`）；仅可读 `GET /api/{health,categories,catalog,catalog/{id},shops/{id},media/{lid}/{eid}}`（限已上架且活跃商家公开图）。
- **数据归属 / 禁做 / 会话失效**：无 PII、无 `supplierCostCents`、无未上架商品；无效/过期/已注销 Token 等同匿名返回 `401`。

### R2：注册买家（普通活跃 `UserAccount`）
- **身份来源 / 作用域**：账号密码或微信 `wx.login` 签发 8 小时 Bearer `Session`；个人买方作用域（`ownerId == actor.userId`）。
- **可访问页面**：Web `/` 买家商城全部买家中心页；小程序全部 15 页。
- **可执行命令（24 条 + 微信专用路由）**：`identity.deleteAccount`、`merchant.{apply,resubmit}`、`evidence.upload`（限 `QUALIFICATION`/`PRODUCT`/`PAYMENT`/`AFTERSALES`）、`cart.{change,batchChange}`、`checkout.preview`、`order.{place,cancel}`、`quotation.{request,accept,withdraw}`、`appointment.{request,cancel}`、`payment.{create,voucher}`、`POST /api/wechat/{prepay,query,close,simulator/pay}`、`shipment.receive`、`aftersales.{open,dispute,withdraw,return}`、`invoice.{profileSave,profileDelete,request}`。
- **可查询资源**：`/api/me`、`/api/cart`、`/api/command-receipts`（本人）、`/api/orders/{id}/aftersales-pools`（本人）、`/api/pickup-code/{shipmentId}`（本人）、`/api/shipments/{id}/tracking`（本人）、`/api/order-media/{oid}/{eid}`（本人）、`/api/evidence/{id}`（本人上传非受限凭证 + 本人已交付蓝/红发票 PDF）、`/api/query?scope=buyer`（本人买方视图）、`/api/resources/{view}/{id}`（仅 `ownerId == actor.userId`，他单返 `404`）。
- **数据归属与禁做**：订单强制剥离 `supplierCostCents`；禁止访问任何平台/商家/供应商/运维命令、`GET /api/dashboard`（`403`）、后台列表视图（`403`）、上传 `INVOICE`/`WAREHOUSE_RECEIPT`（`403`）。
- **撤权 / 停用 / 注销**：登出或超 8h 返 `401`；管理员停用（`platform.userStatus(false)`）后旧 Token 立即返 `403 ACCOUNT_DISABLED`，重密码登录返 `401 INVALID_CREDENTIALS`，微信登录返 `403 ACCOUNT_DISABLED`；自助注销校验无商家/供应商绑定（`409 MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE`）且无活跃义务（`409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`，**注意 `Finding-G1` 缺陷**）。

### R3：商家负责人（`OWNER`）与商家员工（`CATALOG`/`FULFILLMENT`/`AFTERSALES`/自定义角色）
- **身份来源 / 作用域**：Bearer Session；权限实时由 `Merchant.ownerId` 或启用的 `RoleBinding(MERCHANT, merchantId)` + 启用的 `RoleDefinition` 计算；公司自营运营即 `SellerType.SELF_OPERATED` 下的商家店主/员工。
- **可访问页面**：Web `#merchant` 全部栏目，侧边栏按 `SECTION_PERMISSIONS.merchant` 动态裁剪。
- **可执行命令 / 可查询资源**：按所持 16 项 `merchant.*` 权限精确放行；可读 `/api/dashboard?scope=merchant`、`/api/query?scope=merchant`（19 个商家视图）、`/api/reports/supplier-reconciliation`（`order.read|ship`）、本商家单资源与关联售后/发票凭证。
- **数据归属与禁做**：严格锁定 `merchantId`（跨店写/列表 `403`、单资源 `404`）；**禁读 `vouchers`（`403`）/`reconciliation`/`audit`/`outbox`/`merchants`**；禁自审本人买家单（`403 SELF_APPROVAL_FORBIDDEN`）；非店主受严格子集防提权（`403 PRIVILEGE_ESCALATION_FORBIDDEN`）、禁自绑（`403 SELF_ROLE_BINDING_FORBIDDEN`）、禁改店主（`422 CANNOT_CHANGE_MERCHANT_OWNER`）；商家 `SUSPENDED` 时阻断建品/调库/加员工/加自提点（`422 MERCHANT_NOT_ACTIVE`），但保留既有已付订单履约、售后与解绑/吊销密钥能力。
- **撤权后行为**：解绑或禁用角色递增 `PermissionRevision(MERCHANT, merchantId)`，旧 Token 下次读/写及**历史幂等回执重放与 `/api/command-receipts` 均即时拒绝**。

### R4：合作代发供应商（门户操作员）
- **身份来源 / 作用域**：Bearer Session 且 `userId ∈ Supplier(state=ACTIVE).memberUserIds`（无 `PermissionCatalog` 码）；`scope=supplier`。
- **可访问页面**：Web `#supplier`（`SupplierPortalPage.tsx`，脱敏派单、包裹、单号更正、电子面单、前端无成本 CSV）。
- **可执行命令（仅 3 条）**：`dispatch.ship`、`shipment.correctTracking`（本供应商代发包裹，签收前限 1 次）、`POST /api/waybills/issue`（传 `supplierId` + `dispatchId`）。
- **可查询资源与脱敏边界**：`view=dispatches&scope=supplier`（`forSupplierView` 强制将 `supplierCostCents` 置 `null`，且聚合物理不含买家成交价与订单总额）、`view=shipments&scope=supplier`（仅本供应商 `SUPPLIER_DROPSHIP` 包裹）、单资源派单/包裹、`/api/shipments/{id}/tracking`、本人回执。
- **禁做与撤权**：禁止访问 `TradeOrder`（列表 `403`、单资源 `404`）、`/api/reports/supplier-reconciliation`（`403`）、`/api/dashboard`（`403`）、他商派单（单资源 `404` / 写 `403`）、自提核销（`422 DROPSHIP_PICKUP_NOT_SUPPORTED`）；移出成员立即 `403 FORBIDDEN`，停用供应商立即 `403 SUPPLIER_DISABLED`（注：先判停用后判成员见 `F-ROLE-03`）。

### R5：平台审核人员（预设 `REVIEWER`）
- **作用域 / 页面**：`PLATFORM` 全局；Web `#platform` → 经营概览（仅商家/商品审核键）、商家管理、清仓审核、批发审核、类目与商品、系统设置（只读）。
- **命令与资源**：`merchant.{review,sellerType,suspend,restore}`、`listing.{review,suspend}`、`category.save`；可读商家/店铺/商品/审核记录与 `QUALIFICATION`/`WAREHOUSE_RECEIPT` 凭证（**注：`F-ROLE-01` 导致待审 `PRODUCT` 图 404/422 不可见**）。
- **禁做与撤权**：兼任目标商家成员时强制 `403 SELF_APPROVAL_FORBIDDEN`；禁访问订单/财务/售后/角色/审计/运维（`403`）；撤权后含历史回执重放均即时 `403`。

### R6：平台财务与开票人员（预设 `FINANCE`）
- **作用域 / 页面**：`PLATFORM` 全局；Web `#platform` → 经营概览（财务维度键）、财务与对账全模块（收款核验、认领、退款、微信发货重试、自营开票与红冲、渠道与供应商对账）。
- **命令与资源**：`payment.{verifyBank,claimBank,testConfirm,closeUnpaid,reverseLate}`、`refund.{request,confirm,cancel}`、`/api/wechat/{query,close,refund,refund-abnormal-resolve}`、`wechatShipping.retry`、`evidence.upload(INVOICE)`、`invoice.{issue,reject,markRedFlushed}`、`finance.reconcile`；读资金/发票/对账/派单（含成本）与 `orders`（纯财务无 `platform.order.read` 时收件人/地址/手机号与供应商编号强制脱敏 `***`）。
- **禁做与撤权**：**严格双人复核（`403 MAKER_CHECKER_REQUIRED`）**——禁止处理本人作为买家或本人所属商家的任何资金/开票单，且退款确认/放款禁止由同一 `refund.request` 发起人执行；禁对非自营走 `BANK`（`422 BANK_SELF_OPERATED_ONLY`）；禁微信单走 `refund.confirm`（`422 REFUND_CHANNEL_ADAPTER_REQUIRED`）；撤权后含历史财务回执重放即时 `403`。

### R7：平台售后与客服专员（预设 `SUPPORT`，承接部分“平台运营”）
- **作用域 / 页面**：`PLATFORM` 全局；Web `#platform` → 经营概览（仅订单/售后键，财务键物理缺席）、订单监管、售后与纠纷。
- **命令与资源**：`aftersales.review`（仅 `DISPUTED` 仲裁）、`aftersales.attributeRefundSource`、`shipment.attributeHistoricalRefund`、`inventory.{verifyLegacyRestockUnit,recordLegacyStocktake,verifyLegacyFulfillment}`、`evidence.upload(WAREHOUSE_RECEIPT)`；读 `orders`（手机号脱敏、隐藏成本）/`shipments`/`dispatches`（隐藏成本）/`aftersales` 与 `AFTERSALES`/`WAREHOUSE_RECEIPT` 凭证。
- **禁做与撤权**：兼任买家或涉事商家成员强制 `403 SELF_ARBITRATION_FORBIDDEN`；禁绕过商家初审 `APPLIED`（`403`）；撤权后即时 `403`。

### R8：平台管理员（预设 `ADMIN`）
- **作用域 / 权限**：`PLATFORM` 全局，自动拥有全部 10 项 `platform.*` + 独享 `platform.{roles,userStatus}`、平台域 `role.{create,update,binding}`、`/api/admin/{run-jobs,pii-encryption-status,reencrypt-pii}`、`view=outbox`。
- **边界与禁做**：**不自动拥有任意商家的 `merchant.*` 权限**（非本店成员调商家写命令返 `403`）；禁自停用（`403 SELF_DISABLE_FORBIDDEN`）；禁通过 `platform.roles`/`userStatus` 改另一 `ADMIN`（`422 ADMIN_CANNOT_BE_CHANGED_HERE`）；**末位管理员保底**（`409 LAST_ADMIN_CANNOT_BE_REMOVED`）；禁改预设角色（`422 PRESET_ROLE_IMMUTABLE`）；兼任买家/商家成员时**不豁免**自审回避与 Maker-Checker。

### R9：外部系统回调身份（微信支付 APIv3 & 供应商 ERP API）
- **9A 微信 APIv3 回调**：`POST /api/wechat/notify/{accountKey}`，无 Bearer，走受信平台公钥 RSA 验签 + 5 分钟时间窗 + 32 字节 APIv3Key AEAD-AES-256-GCM 解密 + 商户/应用/金额/币种/付款人逐字段核对，审计主体 `system:wechat`；模拟器模式下物理拒收外部回调（`422 WECHAT_SIMULATOR_NOTIFICATION_REJECTED`）。
- **9B 供应商 ERP 回调**：`POST /api/supplier-api/shipments`，无 Bearer，走 `X-Supplier-Id` + `X-Supplier-Key` 常量时间哈希校验 + 防爆破限流（15 次/5min 同 IP+ID、30 次/5min 同 IP → `429`）+ 速率限流（120/min/supplier），审计主体 `supplier:<id>`；吊销/轮换密钥即时 `401`，停用供应商即时 `403 SUPPLIER_DISABLED`，跨派单 `404`。

---

## 5. `角色 × API × 资源归属 × 业务状态` 权威校验矩阵

> **口径声明**：表内 ①–⑥ 列的 HTTP 状态码与 `ErrorCode` 均经 `PINNED_SHA=1c885b41` 的 `HttpStatusMapper.java` + 19 个 `*ErrorCode.java`（共 398 个受控常量）及对应 Case 源码交叉核验，标注为 **`L1 源码推导`**；最后一列注明代码库中已有的自动化断言来源（`L2`/`L3`/`L4`），实际执行证据见 [baseline-results.md](baseline-results.md)。

| 业务域 / 接口 | 允许角色与权限 | ① 正常（L1 推导） | ② 权限不足 / 未登录（L1 推导） | ③ 跨商家 / 跨主体 / 自审冲突（L1 推导） | ④ 资源不存在（L1 推导） | ⑤ 状态非法（L1 推导） | ⑥ 撤权后 / 账号禁用（L1 推导） | 已有测试断言来源（L2/L3/L4） |
|---|---|---|---|---|---|---|---|---|
| **认证**：`POST /api/auth/login` | 公开（游客） | `200 OK` | 错密/停用：`401 INVALID_CREDENTIALS`；爆破：`429 RATE_LIMITED` | — | 不存在登录名：`401 INVALID_CREDENTIALS` | — | 停用后密码登录：`401 INVALID_CREDENTIALS`（微信登录：`403 ACCOUNT_DISABLED`） | L2: `CoreVerification`；L3: `http_acceptance.py` |
| **认证**：`POST /api/auth/register` | 公开；关商城时限 `ADMIN`/`platform.role.manage`/`merchant.staff.manage` | `200 OK` | 关商城无权/无 Token：`403 PC_STOREFRONT_DISABLED` | — | — | 重名：`422 LOGIN_ALREADY_EXISTS`；保留名：`422 RESERVED_LOGIN` | 关商城撤权：`403 PC_STOREFRONT_DISABLED`；停用：`403 ACCOUNT_DISABLED` | L2: `DedicatedHttpContractTest`；L3: `http_acceptance.py` |
| **注销**：`POST /api/commands/identity.deleteAccount` | 活跃用户本人（非末位 `ADMIN`、非活跃商家/供应商） | `200 OK` | 未登录：`401 UNAUTHORIZED` | 只能注销本人（无他用户参数） | — | 商家/供应商账号：`409 MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE`；有未结义务：`409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`（含 `Finding-G1`）；末位管理员：`409 LAST_ADMIN_CANNOT_BE_REMOVED` | 注销后旧会话失效 `401 UNAUTHORIZED` | L4-DB: `AccountDeletionConcurrencyIT`；L2: `CommandActorMatrixTest`（缺 L3/L4 全栈） |
| **商家**：`merchant.apply` | 活跃买家（仅自营模式限 `ADMIN`） | `200 OK` | 未登录：`401`；仅自营非 ADMIN：`422 SELLER_TYPE_NOT_ENABLED` | 盗用他人资质：`404 NOT_FOUND` | 资质不存在：`404 NOT_FOUND` | 非资质：`422 WRONG_EVIDENCE_PURPOSE`；重复申请：`409 UNIQUE_CLAIM_CONFLICT` | 账号停用：`403 ACCOUNT_DISABLED` | L2: `CommandActorMatrixTest`；L3: `http_acceptance.py` |
| **商家**：`merchant.review` | `REVIEWER`/`ADMIN`（`platform.merchant.review`） | `200 OK` | 非审核员：`403 FORBIDDEN` | 本店成员自审：`403 SELF_APPROVAL_FORBIDDEN` | 无效 `merchantId`：`404 NOT_FOUND` | 非 `APPLIED`：`422 INVALID_MERCHANT_STATE`；收款户冲突：`409 UNIQUE_CLAIM_CONFLICT` | 撤权（含重放）：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`；L3: `http_acceptance.py`；L4-DB: `MerchantPayeeBackfillMySqlIT` |
| **商家**：`merchant.storefront` | 本店 `OWNER`/`CATALOG`（`merchant.shop.edit`） | `200 OK` | 无权角色：`403 FORBIDDEN` | 跨商家：`403 FORBIDDEN` | 无效 `merchantId`：`404 NOT_FOUND` | `APPLIED`/`REJECTED`：`422 MERCHANT_NOT_ACTIVE`（`SUSPENDED` 允许） | 撤权：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`（缺 L3/L4） |
| **治理**：`role.create` / `role.binding` | 平台：`ADMIN`；商家：`OWNER`/`merchant.staff.manage` | `200 OK` | 平台非 ADMIN（含仅 `platform.role.manage`）：`403 FORBIDDEN`；商家无权：`403 FORBIDDEN` | 跨商家：`403`；自绑：`403 SELF_ROLE_BINDING_FORBIDDEN`；提权：`403 PRIVILEGE_ESCALATION_FORBIDDEN` | 无效 ID：`404 NOT_FOUND` | 暂停商家加绑：`422 MERCHANT_NOT_ACTIVE`；解绑末位 ADMIN：`409 LAST_ADMIN_CANNOT_BE_REMOVED`；改预设：`422 PRESET_ROLE_IMMUTABLE`；重码：`409 ROLE_CODE_CONFLICT` | 撤权（含重放）：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`、`Phase2Pr01IdentityRbacConcurrencyTest`；L4-DB: `MySqlVerification(M015/M016)`（缺 L3/L4 全栈） |
| **治理**：`platform.userStatus` | `ADMIN` | `200 OK` | 非 ADMIN：`403 FORBIDDEN` | 自停用：`403 SELF_DISABLE_FORBIDDEN` | 无效 `userId`：`404 NOT_FOUND` | 改他 ADMIN：`422 ADMIN_CANNOT_BE_CHANGED_HERE`；已注销目标：`403 ACCOUNT_DISABLED` | 解绑 ADMIN 后：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`（缺 L3/L4） |
| **商品**：`wholesale.create` / `clearance.create` | 本店 `merchant.{wholesale,clearance}.create` | `200 OK` | 无权角色：`403 FORBIDDEN` | 跨商家：`403`；他店供应商：`422 SUPPLIER_MERCHANT_MISMATCH`；他人图：`404 NOT_FOUND` | 无效商家：`404`；无效供应商：`422 SUPPLIER_NOT_FOUND` | 非 `ACTIVE` 商家：`422 MERCHANT_NOT_ACTIVE`；板块关闭：`422 SCENE_NOT_ENABLED`；重 SKU/资产：`409 UNIQUE_CLAIM_CONFLICT` | 撤权：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`；L3: `http_acceptance.py`；L4-DB: `Phase2Pr02SnapshotIsolationIT` |
| **商品**：`listing.review` / `listing.suspend` | 审核：`platform.{clearance,wholesale}.review`；下架：本店 `edit` 或独立 `platform.catalog.manage` | `200 OK` | 跨板块/无权：`403 FORBIDDEN` | 审核员/平台下架员为本店成员：`403 SELF_APPROVAL_FORBIDDEN`；跨店下架：`403` | 无效 `listingId`：`404 NOT_FOUND` | 内容版本旧：`409 CONTENT_VERSION_CONFLICT`；状态错：`422 INVALID_LISTING_STATE`；已过期：`422 LISTING_EXPIRED` | 撤权：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`；L3: `http_acceptance.py`；L4-DB: `Phase2Pr01ConcurrencyIT` |
| **库存**：`inventory.adjust` | 本店 `merchant.inventory.adjust` | `200 OK` | `FULFILLMENT`/平台/买家：`403 FORBIDDEN` | 跨商家：`403 FORBIDDEN` | 无效 `stockId`：`404 NOT_FOUND` | 商家非活跃：`422 MERCHANT_NOT_ACTIVE`；版本旧：`409 VERSION_CONFLICT`；清仓超配额补货：`422 CLEARANCE_CANNOT_REPLENISH`；压穿预占：`422 CANNOT_REMOVE_RESERVED_STOCK` | 撤权：`403 FORBIDDEN` | L2: `CommandActorMatrixTest`（缺 L3/L4） |
| **交易**：`checkout.preview` / `order.place` | 活跃买家（下单限本人快照） | `200 OK` | 未登录：`401 UNAUTHORIZED` | 他人 `checkoutQuoteId`：`404 NOT_FOUND`；跨商家混选：`422 ONE_MERCHANT_PER_ORDER` | 无效 ID：`404 NOT_FOUND` | 未上架：`422 LISTING_NOT_PUBLISHED`；缺货：`409 OUT_OF_STOCK`；过期：`422 CHECKOUT_QUOTE_EXPIRED`；变价：`409 CHECKOUT_CHANGED_REPREVIEW`；车变：`409 CART_CHANGED_REPREVIEW` | 停用：`403 ACCOUNT_DISABLED` | L4(全栈) + L5(Web B001–B003/B010/B011)；L3: `http_acceptance.py` |
| **支付**：`payment.create` / `payment.voucher` | 订单买家本人 | `200 OK` | 未登录：`401` | 他人/商家/财务：`404 NOT_FOUND` | 无效 ID：`404 NOT_FOUND` | 不可付：`422 ORDER_NOT_PAYABLE`；非自营 BANK：`422 BANK_SELF_OPERATED_ONLY`；切渠道：`422 PAYMENT_CHANNEL_ALREADY_SELECTED`；未开渠道：`503 PAYMENT_CHANNEL_NOT_ENABLED` | 停用：`403 ACCOUNT_DISABLED` | L4(全栈 B009)；L3: `http_acceptance.py` |
| **支付**：`payment.verifyBank` / `payment.claimBank` | 独立平台财务（`platform.payment.verify`） | `200 OK` | 非财务：`403 FORBIDDEN` | 财务为买家或该店成员：`403 MAKER_CHECKER_REQUIRED` | 无效 ID：`404 NOT_FOUND` | 金额/收款方不符：`422 PAYMENT_FACT_MISMATCH`；有待审水单直认：`422 VOUCHER_REVIEW_REQUIRED`；重流水：`409 UNIQUE_CLAIM_CONFLICT`；同单异号二次付：`422 SECOND_PAYMENT_NEEDS_RECONCILIATION` | 撤权（含重放）：`403 FORBIDDEN` | L4(全栈 B009 `verifyBank`)；L4-DB: `Phase2Pr03PaymentFundsConcurrencyIT`、`M018`（`claimBank` 缺 L3） |
| **微信支付**：`POST /api/wechat/prepay` | 订单买家本人 | `200 OK` | 未登录：`401`；未配通道：`503 WECHAT_PAY_NOT_CONFIGURED` | 他人/财务：`404 NOT_FOUND` | 无效 `paymentId`：`404 NOT_FOUND` | 非微信单：`422 NOT_WECHAT_PAYMENT`；无 openId：`422 WECHAT_LOGIN_REQUIRED` | 停用：`403 ACCOUNT_DISABLED` | L2: `WechatVerification`；L3: `http_acceptance.py`（沙箱） |
| **微信退款**：`POST /api/wechat/refund` & `refund-abnormal-resolve` | 独立第二名平台财务（`platform.payment.verify`） | `200 OK` | 非财务：`403`；未配通道：`503 WECHAT_PAY_NOT_CONFIGURED` | 买家/商家成员/同经办人：`403 MAKER_CHECKER_REQUIRED` | 无效 `refundId`：`404 NOT_FOUND` | 非微信单：`422 NOT_WECHAT_PAYMENT`；已取消：`409 REFUND_CANCEL_STATE_CONFLICT`；非异常走线下：`422 REFUND_NOT_ABNORMAL` | 撤权（含重放）：`403 FORBIDDEN` | L2: `WechatVerification`；L3: `http_acceptance.py`（`refund` 沙箱；异常收口缺 L3/L4） |
| **履约**：`shipment.create` / `shipment.receive` | 发货：本店 `merchant.order.ship`；签收：订单买家本人 | `200 OK` | 无权：`403`（签收未登 `401`） | 跨店发货：`403`；他人代签收：`404 NOT_FOUND` | 无效 ID：`404 NOT_FOUND` | 超发：`422 OVERSHIP`；混装：`422 MIXED_FULFILLMENT_OWNER_IN_SHIPMENT`；售后阻断：`422 AFTERSALES_BLOCKS_NEW_SHIPMENT`；自提走签收：`422 PICKUP_REQUIRES_HANDOVER` | 撤权：`403`；停用：`403 ACCOUNT_DISABLED` | L4(全栈 B009)；L3: `http_acceptance.py` |
| **自提**：`POST /api/pickup-code/lookup` & `shipment.pickup` | 本店 `merchant.pickup.verify` | `200 OK` | 无权：`403`；连错 8 次：`429 RATE_LIMITED` | 跨商家：`403 FORBIDDEN` | 无效 ID：`404 NOT_FOUND` | 错码：`422 INVALID_PICKUP_CODE`；已用：`422 PICKUP_ALREADY_USED_OR_UNAVAILABLE`；过期：`422 PICKUP_CODE_EXPIRED` | 撤权：`403 FORBIDDEN` | L4(全栈) + L5(Web B004)；L3: `http_acceptance.py` |
| **代发门户**：`dispatch.ship` | 派单所属活跃供应商成员 | `200 OK` | 非成员：`403 FORBIDDEN`（停用时先返 `403 SUPPLIER_DISABLED`，见 `F-ROLE-03`） | 跨供应商：`403 FORBIDDEN` | 无效 `dispatchId`：`404 NOT_FOUND` | 供应商停用：`403 SUPPLIER_DISABLED`；超发：`422 OVERSHIP`；已取消：`422 DISPATCH_NOT_SHIPPABLE` | 移出：`403 FORBIDDEN`；停用：`403 SUPPLIER_DISABLED` | L3: `http_acceptance.py`；L2: `CommandActorMatrixTest`（缺 L4） |
| **代发 ERP**：`POST /api/supplier-api/shipments` | 外部 ERP（`X-Supplier-Id` + `X-Supplier-Key`） | `200 OK` | 缺/错/吊销密钥：`401 UNAUTHORIZED`；爆破：`429 RATE_LIMITED` | 跨派单：`404 NOT_FOUND` | 无效供应商：`401`；无效派单：`404` | 停用：`403 SUPPLIER_DISABLED`；同号异参：`409 IDEMPOTENCY_CONFLICT` | 轮换/吊销：`401`；停用：`403 SUPPLIER_DISABLED` | L3: `http_acceptance.py`；L2: `DedicatedHttpContractTest`（缺 L4） |
| **电子面单**：`POST /api/waybills/issue` | 本店 `merchant.order.ship` 或所属活跃供应商成员 | `200 OK` | 无权：`403`；未配网关：`503 WAYBILL_NOT_CONFIGURED` | 跨店/跨商：`404 NOT_FOUND` | 无效 ID：`404 NOT_FOUND` | 未付：`422 PAYMENT_NOT_CONFIRMED`；外呼未知：`422 WAYBILL_OUTCOME_UNKNOWN` | 撤权：`403`；停用：`403 SUPPLIER_DISABLED` | L4-DB: `WaybillIdempotencyIT`；L4(全栈 B009 沙箱) |
| **售后**：`aftersales.{open,dispute,withdraw,return}` | 订单/售后单买家本人 | `200 OK` | 未登录：`401` | 他人/商家/平台：`404 NOT_FOUND` | 无效 ID：`404 NOT_FOUND` | 未付：`422 ORDER_NOT_PAID`；超窗：`422 DISPUTE_WINDOW_EXPIRED`；不可撤回：`422 AFTERSALES_CANNOT_WITHDRAW` | 停用：`403 ACCOUNT_DISABLED` | L4(全栈 B005 仅 `open`)；`dispute/withdraw/return` 仅 L2/L4-DB 局部 |
| **售后审核/仲裁**：`aftersales.review` | `APPLIED`：本店 `merchant.aftersales.review`；`DISPUTED`：独立 `platform.aftersales.decide` | `200 OK` | 角色错位：`403 FORBIDDEN` | 跨店：`403`；商家自审：`403 SELF_APPROVAL_FORBIDDEN`；平台自裁：`403 SELF_ARBITRATION_FORBIDDEN` | 无效 ID：`404 NOT_FOUND` | 非可审态：`422 INVALID_AFTERSALES_STATE` | 撤权（含重放）：`403 FORBIDDEN` | L4(全栈 B005 `APPLIED`)；`DISPUTED` 仅 L2（缺 L3/L4） |
| **退款**：`refund.{request,confirm,cancel}` | `request`：本店 `merchant.refund.request` 或独立财务；`confirm/cancel`：独立财务 `platform.payment.verify` | `200 OK` | 无权：`403 FORBIDDEN` | 商家自审：`403 SELF_APPROVAL_FORBIDDEN`；同人复核/涉己：`403 MAKER_CHECKER_REQUIRED` | 无效 ID：`404 NOT_FOUND` | 微信走 `confirm`：`422 REFUND_CHANNEL_ADAPTER_REQUIRED`；取消终态冲突：`409 REFUND_CANCEL_STATE_CONFLICT` | 撤权（含重放）：`403 FORBIDDEN` | L4(全栈 B005)；L3: `http_acceptance.py`（`cancel` 缺 L3/L4 全栈） |
| **开票**：`invoice.{request,issue,reject,markRedFlushed}` | `request`：自营已付单买家；其余：独立财务 `platform.payment.verify` | `200 OK` | 无权：`403`（买家未登 `401`） | 买家传他单：`404`；财务涉己：`403 MAKER_CHECKER_REQUIRED` | 无效 ID：`404 NOT_FOUND` | 非自营：`422 INVOICE_SELF_OPERATED_ONLY`；净额过期：`422 INVOICE_AMOUNT_STALE`；重票号：`409 UNIQUE_CLAIM_CONFLICT` | 撤权（含重放）：`403 FORBIDDEN` | L4(全栈) + L5(Web B005)；L4-DB: `InvoiceClaimConcurrencyIT`（`reject` 缺 L3/L4） |
| **对账报表**：`GET /api/reports/supplier-reconciliation` | 本店 `merchant.order.{read,ship}` 或 `platform.reconciliation.read` | `200 OK` | 买家/供应商/`REVIEWER`/`SUPPORT`：`403 FORBIDDEN` | 跨商家：`403 FORBIDDEN` | 无效 `merchantId`：`404 NOT_FOUND` | `to < from`：`422 INVALID_TIME_RANGE` | 撤权：`403 FORBIDDEN` | L5(Web B007 CSV)；L3: `http_acceptance.py` |
| **通用列表 / 单资源**：`GET /api/query` vs `GET /api/resources/{view}/{id}` | 按 `ReadAccessPolicy.MATRIX` | `200 OK` | 列表无权：`403 FORBIDDEN`；单资源无权：**`404 NOT_FOUND`** | 列表跨店：`403`；单资源跨主体：**`404 NOT_FOUND`** | 未知 `view`/`id`：`404 NOT_FOUND` | — | 列表撤权：`403`；单资源撤权：**`404`**；停用：`403 ACCOUNT_DISABLED` | L2: `ReadAccessMatrixTest`；L3: `http_acceptance.py` |
| **凭证下载**：`GET /api/evidence/{id}` | 上传本人（非 `INVOICE`/`WAREHOUSE_RECEIPT`）或对应角色 | `200 OK` | 未登：`401`；无权：**`404 NOT_FOUND`** | 跨主体：**`404 NOT_FOUND`**（含待审 `PRODUCT` 图审核员 404，见 `F-ROLE-01`） | 无效 `id`：`404 NOT_FOUND` | — | 撤权：**`404 NOT_FOUND`**；停用：`403 ACCOUNT_DISABLED` | L4-DB: `EvidencePublicationIT`；L3: `http_acceptance.py` |
| **系统运维**：`/api/admin/{run-jobs,pii-encryption-status,reencrypt-pii}` | 仅 `ADMIN` | `200 OK` | 非 ADMIN（含 `REVIEWER`/`FINANCE`/`SUPPORT`）：`403 FORBIDDEN` | — | — | `batchLimit` 冲突：`400 INVALID_REQUEST` | 解绑 ADMIN 后：`403 FORBIDDEN` | L2: `MaintenanceRouteContractTest`；L3: `http_acceptance.py`（仅 `run-jobs`） |

---

## 6. 权限域已知问题摘要（详见 [findings.md](findings.md)）

1. **`F-ROLE-01`（P2）**：待审核商品 `PRODUCT` 实拍图对平台审核员及同店非上传同事不可见（`/api/media` 返 `422 LISTING_NOT_PUBLISHED`，`/api/evidence` 返 `404 NOT_FOUND`）。
2. **`F-ROLE-02`（合并 `Finding-I1`，P2，待业务方决策）**：平台自定义角色仅持 `platform.role.manage` 时，`PermissionsPage.tsx` 放开「新建角色」「分配角色成员」写按钮，但后端 `AuthorizationCases.java:460-461` 硬编码要求 `ADMIN` 返回 `403`。
3. **`F-ROLE-03`（合并 `FIND-DEF-03`，P2）**：`AccessPolicy.supplier`（`AccessPolicy.java:222-228`）先检查 `supplier.active()`（`403 SUPPLIER_DISABLED`）后检查 `hasMember()`（`403 FORBIDDEN`），导致跨租户可探测任意 `supplierId` 是否存在及是否停用。
4. **`F-ROLE-04`（P3 治理观测）**：`merchant.member` 为后端存活历史写命令，但 Web/小程序 0 处调用，且缺 L3/L4 回归。
5. **`F-ROLE-05`（验收断言规范，非缺陷）**：单资源 `/api/resources/{view}/{id}` 无权刻意返回 `404 NOT_FOUND` 防枚举，列表 `/api/query` 返回 `403 FORBIDDEN`；Phase 4.1 断言须严格区分。
