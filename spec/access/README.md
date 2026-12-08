# 权限矩阵与黑盒越权测试套件（阶段 0 · access-matrix）

本目录沉淀了易富路 B2B 平台“**谁能对什么资源做什么**”的权威权限矩阵（[matrix.yaml](matrix.yaml)），配套的黑盒测试生成与执行器位于 `verification/access/`。

本套件遵循“**裁判不依赖实现**”原则：所有运行时断言仅通过真实 HTTP 接口访问被测服务，不直接引用 Java 内部类。后续阶段 2 后端重建后，新系统只需在任意端口启动，使用同一套 `spec/access/matrix.yaml` 与 `verification/access/run_access_tests.py` 即可直接执行全量正向鉴权与越权隔离验收。

---

## 1. 矩阵覆盖范围

| 维度 | 数量 | 权威来源 | 说明 |
|---|---:|---|---|
| 写命令（`commands`） | 83 | `CommandId.java` | 80 条 `POST /api/commands/*` + 3 条专用路由命令（`WECHAT_REFUND_ABNORMAL_RESOLVE`、`ISSUE_WAYBILL`、`SUPPLIER_API_SHIP`） |
| 专用非 `CommandId` 写接口（`dedicatedWrites`） | 8 | `SpecialRouteDispatcher.java` | 供应商密钥轮换、微信预支付/查单/关单/退款/模拟支付、平台运维任务与 PII 轮换 |
| 通用读视图与资源（`readViews`） | 29 | `ReadView.java` + `ReadAccessPolicy.java` | 全量 `/api/query?view=...` 列表作用域与 `/api/resources/{view}/{id}` 单查授权规则 |
| 专用读接口（`dedicatedReads`） | 19 | `SpecialRouteDispatcher.java` + `PublicRouteHandler.java` | 13 条已认证专用读路由（`/api/me`、看板、进货车、命令回执、代发对账、售后池、提货码、物流轨迹、受保护证据、历史订单图、PII 状态）+ 6 条公开读路由 |
| 受控权限码与角色常量 | 26 + 8 | `PermissionCatalog.java` | 矩阵内所有权限字段均只允许引用 `PermissionCatalog` 常量名，禁止手写裸字符串 |

> **未纳入本 RBAC 会话越权矩阵的条件路由说明**：
> - `POST /api/auth/login`、`POST /api/auth/logout`、`POST /api/auth/wechat` 为会话建立/销毁认证入口；
> - `POST /api/auth/register` 在 `PC_STOREFRONT_ENABLED=true` 时公开开放注册，在 `PC_STOREFRONT_ENABLED=false` 时自动切换为受控开通模式（要求调用方持有 `ROLE_ADMIN`、`PLATFORM_ROLE_MANAGE` 或任一商家的 `MERCHANT_STAFF_MANAGE`，见 `PublicRouteHandler.java:158-165` 与 `IdentityCases.java:98-115`）；
> - `POST /api/wechat/notify/{accountKey}` 属于微信支付 V3 签名异步回调通道，无用户 Bearer 会话。

---

## 2. 身份模型与越权模式

执行器在纯净演示数据基础上，纯通过 HTTP API 构造并维护以下角色身份：

- **买家层**：买家 A（`buyer_a`）、买家 B（`buyer_b`）、准入申请纯净用户（`applicant_user`）、可注销纯净买家（`deletable_buyer`）
- **商家层**：商家 X 店主（`merchant_x_owner`）、商家 X 20 类非店主职能与最小单权隔离岗位（预置 `CATALOG`/`FULFILLMENT`/`AFTERSALES`、非店主员管 `merchant_x_staff_mgr`，以及覆盖全部 16 项商家权限的 16 个单权角色：`merchant_x_clearance_create_only`、`merchant_x_clearance_only`、`merchant_x_wholesale_create_only`、`merchant_x_wholesale_edit_only`、`merchant_x_inv_only`、`merchant_x_inv_adjust_only`、`merchant_x_quote_read_only`、`merchant_x_quote_reply_only`、`merchant_x_order_read_only`、`merchant_x_ship_only`、`merchant_x_pickup_verify_only`、`merchant_x_aftersales_read_only`、`merchant_x_as_review_only`、`merchant_x_refund_request_only`、`merchant_x_staff_only`、`merchant_x_shop_edit_only`）、商家成员管理目标账号（`member_target_user`）、商家 Y 店主（`merchant_y_owner`）、临时驳回商家店主（`temp_merchant_owner`）
- **平台层**：平台管理员（`platform_admin`）、平台财务经办/复核员（`platform_finance`/`platform_finance_2`）、平台审核员（`platform_reviewer`）、平台客服仲裁员（`platform_support`）以及覆盖全部 10 项平台权限的 10 个非超管最小单权平台角色（`platform_merchant_review_only`、`platform_clearance_only`、`platform_wholesale_only`、`platform_catalog_only`、`platform_order_read_only`、`platform_aftersales_decide_only`、`platform_payment_verify_only`、`platform_recon_only`、`platform_role_mgr`、`platform_auditor`）
- **供应商层**：合作供应商 A 活跃成员（`supplier_member`）、供应商 B 活跃成员（`supplier_other`）
- **异常与对抗态**：未登录（`anonymous`，含伪造 `X-User-Id`/`X-Role` 头，Bearer/API Key 严格断言 `401 UNAUTHORIZED`）、被禁用账号（`disabled_user`，持有禁用前有效 Token，严格断言 `403 ACCOUNT_DISABLED`）、权限撤销重放账号（`revoked_role_user`，覆盖 `CaseSupport.authorizedReplay` 的 `guard` 与 `receiptGuard` 双重放路径）、多商家权限撤销复核账号（`multi_merchant_revokable`）、平台证据回执撤销复核账号（`platform_ev_revokable`）、**双角色利益冲突账号**（`dual_role_insider` 与 `dual_fulfillment_insider`）及**非店主商家权限管理员**（`merchant_x_staff_mgr`）

测试生成严格由 `spec/access/matrix.yaml` 驱动（见 `verification/access/policy_engine.py`），执行器已按职责拆分为 `run_access_tests.py`（执行引擎与 IDOR/404 自检）、`coverage_gates.py`（12 类覆盖与分权门禁）与 `security_scenarios.py`（跨步骤安全不变式专项场景）：
- **双口径回执 AuthMode 门禁**：分别汇报并门禁 `回执前置鉴权 AuthMode`（`GATE:RECEIPT_PRECHECK_AUTH_MODE`，13/13）与 `回执已提交二次复核 AuthMode`（`GATE:RECEIPT_COMMITTED_AUTH_MODE`，13/13）；其中 10 类作用域收窄模式（含双路径 `OWNER_OR_MERCHANT_ANY` 商家+买家分支、`MERCHANT_OR_PLATFORM` 商家+平台分支、`MERCHANT_OR_SUPPLIER` 商家+多供应商精确归属分支、`ROLE_SCOPE` 商家+平台 `ROLE_ADMIN` 分支、`LISTING_REVIEW`/`LISTING_SUSPEND`/`LISTING_RESUBMIT` 的 `WHOLESALE`+`CLEARANCE` 双场景与平台目录管理分支，以及 `EVIDENCE` 针对 `WAREHOUSE_RECEIPT`/`INVOICE` 单权精准降权与撤销后直读 `/api/evidence/{id}` 404 锁死 `isOwnerReadable()`）均采用“保留其余权限穿透 `preCheckAuthority`（新键 `200 NOT_FOUND`）+ 查已提交旧键由 `verifyCommittedAuthority` 精准拦截 `403 FORBIDDEN`”验证；`SELF`/`PLATFORM_ADMIN`/`PLATFORM_ANY` 亦在已提交回执上验证隔离与吊销边界。
- **全局 + 端点级权限区分度门禁（`GATE:PERMISSION_DISTINCTION`）**：不仅对 `PermissionCatalog` 全部 10 项平台权限（45 组）与 16 项商家权限（120 组）校验全局单权与两两区分度（191/191），更对**每一个含 `platform_permission`/`merchant_permission` 的已执行读写端点**强制校验：① 每项声明权限 `p` 存在“仅靠 `p` 放行”的非超管/非店主正向 `ALLOW` 主体（防删减 DROP）；② 每项声明权限 `p` 与同域任一非声明权限 `q` 同时存在不含 `q` 的正向 `ALLOW` 主体与含 `q` 的负向 `DENY` 主体（防互换 SWAP 与扩权 WIDENING）。
- **全路径二级归属、脱敏与看板裁剪**：覆盖 `MERCHANT_RESUBMIT`/`MERCHANT_STOREFRONT(logoRef)`/`CLEARANCE_CREATE`/`CLEARANCE_REVISE`/`WHOLESALE_REVISE` 图片与修订代发供应商归属、`PAYMENT_CLOSE_UNPAID` 跨订单 `paymentId`（`422 PAYMENT_ORDER_MISMATCH`）、`GET_EVIDENCE:invoice_unlinked`（404）、`PLATFORM_USER_STATUS` 禁止禁用其他管理员（`422 ADMIN_CANNOT_BE_CHANGED_HERE`）、单查 `orders`/`dispatches` 成本脱敏（含平台订单/售后运营单权角色 `platform_support`/`platform_order_read_only`/`platform_aftersales_decide_only` 与非对账支付核验员 `maskSupplierReference`）、商家 `listings?enrich=true` `_inventory` 最小库存权限隔离、买家/平台/无订单权商家售后人员 `aftersales?enrich=true` `_order` 脱敏、`ClosedOrderDisclosure.PAYMENT_VERIFIER` vs `RECONCILIATION_READER` 代发关单脱敏、`payments` 列表富化剔除 `payerOpenId`、平台 `listings?scope=platform` 审核员场景过滤与 `PLATFORM_CATALOG_MANAGE` 豁免，以及平台 10 块 / 13 角色、商家 7 块 / 20 角色全量分区看板权限键物理裁剪。

> **历史实现差异锁定说明（供阶段 2 重建决策）**：
> - `inbox` 与 `invoiceProfiles` 在 `ReadAccessPolicy.java:201-205` 中位于 `scope=supplier` 分支之前优先匹配，因此虽然矩阵标注 `supplierScopeAllowed: false`，但当前请求 `GET /api/query?view=inbox|invoiceProfiles&scope=supplier` 实际短路返回操作者本人数据（HTTP 200）；阶段 2 若收紧为 403 须同步调整决策与 `policy_engine.py`。
> - `ReadAccessPolicy.authorizeResource`（L261-263）对 `ROLE_ADMIN` 存在全局单查短路放行（包括 `inbox` / `invoiceProfiles`），套件已通过 `VIEW_RES:inbox:ALLOW:platform_admin` 与 `VIEW_RES:invoiceProfiles:ALLOW:platform_admin` 显式锁定现状。

重点覆盖的越权攻击模式：

1. **未认证与伪造身份头**：无 Token、携带伪造 `X-User-Id`/`X-Role`、使用无效或跨供应商 API Key（严格断言 `401 UNAUTHORIZED`，排除 404 假绿）；
2. **跨买家资源 ID（IDOR）、媒体归属关联与跨参数混淆代理人（Confused-Deputy）二级归属**：买家 B 读取/修改买家 A 的全部资源（含未关联商家售后单的独立 `AFTERSALES` 证据与未关联已开具发票的独立 `INVOICE` 证据阻断买家/商家读取、以及 `PUBLIC_MEDIA` / `GET_ORDER_MEDIA` 传入他店合法 `PRODUCT` 图片 ID 断言 `404 NOT_FOUND` 锁定挂牌/订单快照绑定校验）；以及跨属主 `evidenceId`（`payment.voucher`/`aftersales.open`/`wholesale.create`/`clearance.create`/`clearance.revise`/`wholesale.revise`/`invoice.issue`/`invoice.markRedFlushed`/`merchant.apply`/`merchant.resubmit`/`merchant.storefront`）、`PAYMENT_CLOSE_UNPAID` 跨订单 `paymentId`（`422 PAYMENT_ORDER_MISMATCH`）、`ISSUE_WAYBILL` 自身 `merchantId`/`supplierId` 搭配他店 `orderId`/他厂 `dispatchId`、`wholesale.create`/`clearance.create`/`clearance.revise`/`wholesale.revise` 引用他店 `mixedGroupId`/`supplierId`、`checkout.preview(PICKUP)` 商家 X 商品搭配商家 Y `pickupPointId`（`422 PICKUP_POINT_MERCHANT_MISMATCH`）、`role.binding` 跨作用域/跨商家绑定 `roleId`（`422 ROLE_SCOPE_MISMATCH`）、`POST /api/pickup-code/lookup` 自身 `merchantId` 探测他店提货码、`checkout.preview` 引用他人 `quotationId`、`invoice.request` 本人订单引用他人 `profileId`、`/api/command-receipts` 探测他人 `quoteId`；
3. **跨商家 ID（租户隔离）与列表/报表行级隔离**：商家 Y 店主访问或操作商家 X 的全部写接口与单查接口，并动态核验全部 21 个商家视图、11 个买家视图、2 个供应商视图（含显式 `supplierId` 与不传 `supplierId` 双路径）以及代发对账报表（`GET /api/reports/supplier-reconciliation` JSON/CSV 含 `?merchantId=my` 与 `?merchantId=my&supplierId=sup_x`）在 HTTP 200 响应下的行级隔离与受害者存量非空；
4. **受限角色超权、26/26 单权拆解、清仓/批发单场景隔离与子集防提权**：商家 X 20 类非店主岗位（含全部 16 项商家单权角色）与平台 13 类非管理员角色（含全部 10 项平台单权角色）在全量写链路、读列表（含 `filterReviewerScene`）、读单查、专用读及 `/api/command-receipts` 全 13 类 `AuthMode` 下的正负对照与端点级防删减/防互换门禁；以及 `ROLE_CREATE`/`ROLE_UPDATE`（含改现有高权角色）/`ROLE_BINDING`（含 `enabled=false` 解绑高权自定义角色）/`MERCHANT_MEMBER`（含撤销高权预设角色）的非店主双向防提权拒绝（`403 PRIVILEGE_ESCALATION_FORBIDDEN`）和店主/管理员特权保护边界（含 `PLATFORM_USER_STATUS` 禁止禁用其他管理员 `422 ADMIN_CANNOT_BE_CHANGED_HERE`）；
5. **双人复核（Maker-Checker）与自审隔离**：按 `(rule, branch, exclude_dimension)` 独立单维度（`len(mcDimensions) == 1`）全覆盖全部 29/29 非豁免规则的 54/54 维度，强制命中全部 5 类专属隔离错误码（`MAKER_CHECKER_REQUIRED` / `SELF_APPROVAL_FORBIDDEN` / `SELF_ARBITRATION_FORBIDDEN` / `SELF_DISABLE_FORBIDDEN` / `SELF_ROLE_BINDING_FORBIDDEN`）；
6. **全生命周期凭证/角色/供应商吊销与禁用账号失效**：禁用前签发的有效 Bearer Token 严格返回 `403 ACCOUNT_DISABLED`；`POST /api/auth/logout` 登出后与 `IDENTITY_DELETE_ACCOUNT` 注销后重放旧 Bearer Token 立即返回 `401 UNAUTHORIZED`；停用自定义角色（`role.update(enabled=false)`）后成员权限与 `/api/me` 角色/权限即刻失效；停用供应商（`supplier.setState(DISABLED)`）期间阻断全部供应商门户读写（含不传 `supplierId` 列表、单查、轨迹、发运/改单号/面单）与外部 ERP `POST /api/supplier-api/shipments`（`403 SUPPLIER_DISABLED`）；轮换或吊销供应商 API Key 后旧密钥立即返回 `401 UNAUTHORIZED`；
7. **撤销角色后重放旧 `Idempotency-Key` 与已提交回执实时复核**：覆盖 `CaseSupport.authorizedReplay` 的 `guard`（`wholesale.mixed`）与 `receiptGuard`（`appointment.reply`）双路径，并通过多商家/多供应商/双角色账号在全部 13 类 `AuthMode`（含 5 条双路径 OR 分支的双向覆盖）验证 `CommandReceiptQueryService.verifyCommittedAuthority` 与 `verifyEvidenceAuthority`（撤销后回执 403 且直读 `/api/evidence/{id}` 404）；
8. **敏感数据零泄漏与全路径读侧脱敏裁剪**：所有被拒绝响应零敏感标记泄漏；核验平台 10 块与商家 7 块看板权限键物理裁剪、代发供应商成本与 `apiKeyHash` 屏蔽、非对账支付核验员单查/列表代发订单 `maskSupplierReference` 与 `ClosedOrderDisclosure.PAYMENT_VERIFIER` 关单脱敏、单查与列表（`listRowMasker`）中 `orders` 买家/平台脱敏与 `dispatches` 平台成本隐藏，以及 `enrich=true` 富化裁剪（`listings` 无库存权屏蔽 `_inventory`、`quotes` 买家屏蔽 `_lot` 供应商成本字段、`aftersales` 脱敏 `_order`、`payments` 剔除 `payerOpenId`）；
9. **用例构造自检（防“假绿”，fail-closed）**：所有 `cross_buyer` / `cross_merchant` / `cross_supplier` 越权读用例以及全部非负向状态类的 404 读否定用例均向服务端探针核实资源存在且不归属当前越权操作者，任一异常一律报 `INVALID_TEST_CONSTRUCTION`。

---

## 3. 运行方式

### 3.1 静态完整性校验（矩阵 vs Java 源码）

```powershell
python verification/access/validate_matrix.py
```

校验 `matrix.yaml` 是否 100% 覆盖 `CommandId.java`（83）、`ReadView.java`（29）、`ReadAccessPolicy.buildMatrix()` 权限集，且全部权限码均来自 `PermissionCatalog.java` 常量名。

### 3.2 启动本地服务并执行全量黑盒权限测试

默认使用阶段 0 `access-matrix` 专属端口 `18082` 与专属数据目录 `runtime-data/phase0-access-matrix/`（不与主端口 8080 冲突，数据目录已被 `.gitignore` 忽略）：

```powershell
python verification/access/run_access_tests.py --spawn
```

> 默认单次 HTTP 超时为 `60.0` 秒（可通过 `--timeout` 或环境变量 `ACCESS_MATRIX_HTTP_TIMEOUT` 调整；批处理运维接口 `/api/admin/run-jobs` 与 `/api/admin/reencrypt-pii` 最低自动保障 `90.0` 秒）。

针对任意已运行的旧系统或重建后新系统（纯 HTTP 黑盒复用）：

```powershell
python verification/access/run_access_tests.py --base-url http://127.0.0.1:18082 --admin-login market_admin --admin-password <密码>
```

### 3.3 输出结果与判定状态

默认输出人类可读摘要至终端，并写入机器可读 JSON 报告到 `verification/results/access-matrix-report.json`（可通过 `--out` 指定路径）。单条用例结论含义：

- `PASS`：正向用例通过鉴权（200 或非 401/403/404 的业务状态拒绝如 422/409），或越权用例被 401/403/404 拒绝且未泄漏他人敏感数据；
- `FAIL`：鉴权行为与矩阵不符（允许者被 401/403/404 拒绝，或越权者未被拒绝，或被拒响应泄漏他人数据）；
- `INVALID_TEST_CONSTRUCTION`：用例构造无效（例如越权测试误用了操作者本人资源 ID，或目标资源不存在）；
- `SKIPPED_NEEDS_FIXTURE`：状态前置依赖极强、当前纯 HTTP 夹具尚未构造完整前置状态（如历史迁移前数据标记），显式记录原因，绝不伪造通过。
