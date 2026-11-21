# 工程接手手册

这份文档是新同学的最短入口。先按这里的顺序理解，再读 PRD 和 SDD。

## 1. 权威入口

| 范围 | 权威实现 | 说明 |
|---|---|---|
| 后端正式宿主 | `market-app/.../spring/MarketApplication` | Spring Boot，正式候选运行方式 |
| 后端本地宿主 | `market-app/.../LocalServer` | JDK HttpServer，共用同一个 `ApiRouter` |
| 平台/商家 Web | `clients/admin-web` | 唯一管理端源码 |
| 后端静态管理端 | `market-app/.../static/console` | 构建产物，不入库 |
| 买家端 | `clients/mini-program` | 原生微信小程序 |
| 旧工程操作台 | `tools/legacy-operator` | 仅历史排障工具，不随应用发布 |

不要直接修改 `static/console` 或 `clients/admin-web/dist`。它们由以下命令生成：

```bash
python tools/build_console.py
```

命令名和 TypeScript 载荷类型由 OpenAPI 生成：

```bash
python tools/verify.py
```

## 2. 五分钟运行

```powershell
python tools/verify.py
python tools/build_console.py

$env:PICKUP_SECRET = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BOOTSTRAP_ADMIN_LOGIN = "market_admin"
$env:BOOTSTRAP_ADMIN_PASSWORD = Read-Host "输入12位以上的本地管理员密码"
$env:STORE_BACKEND = "file"
$env:LIVE_MODE = "false"
python tools/run_local.py
```

打开 `http://127.0.0.1:8080/console/`。

## 3. 五条主链路

### 商家准入与商品审核

`merchant.apply` → `merchant.review` → `clearance.create` / `wholesale.create`
→ `listing.review`

主要实现：

- `MerchantOnboardingCases`
- `ListingLifecycleCases`
- `Merchant`、`Storefront`、`ClearanceLot`、`WholesaleOffer`、`Listing`

### 清仓购买

`GET /api/catalog` → `checkout.preview` → `order.place`
→ `payment.create` → 支付事实确认 → 发货/自提 → 收货

主要实现：

- `CheckoutCases`
- `PaymentCases`
- `FulfillmentCases`
- `InventoryItem`、`StockReservation`、`TradeOrder`

### 批发进货车

`cart.change` → `GET /api/cart` → `checkout.preview` → `order.place`

混合批次门槛由 `MixedBatchPolicy` 校验，最终价格由服务端重新计算。

### 付款与退款

- 银行：`payment.voucher` → `payment.verifyBank`
- 微信：`WechatPaymentCases`，先持久化意图，再调用渠道，最后按渠道事实提交本地事务
- 退款：`refund.request` → `refund.confirm` 或微信退款事实回调

未知外部结果不能直接放货或释放库存。

### 售后

`aftersales.open` → 商家审核/平台争议 → 退货 → 验货
→ `refund.request` → `refund.confirm`

主要实现：

- `AfterSalesCases`
- `AfterSalesCase`、`RefundBudget`、`RefundOrder`

## 4. 身份与权限

权限码只允许来自 `PermissionCatalog`。

- `RoleDefinition` 定义权限集合。
- `RoleBinding` 把用户绑定到平台、某个商家或某个采购组织作用域。
- `PermissionRevision` 在授权变化时单调递增。
- `BuyerOrganization` 表示企业或个体经营者采购主体，初始状态固定为 `UNVERIFIED`。
- `BuyerRef` 区分 `PERSONAL` 与 `ORGANIZATION`，但当前尚未写入 Cart/Order 等交易聚合。
- `/api/me` 返回动态角色、权限、商家作用域和当前用户可用的采购组织。

不要从请求体读取 `actorId`、`tenantId` 或角色。操作者只来自 Bearer Session。

当前企业采购边界：组织、成员和 `buyer.*` 权限已可管理，但企业订单主体仍在 PR-01-B 开发范围；创建组织不代表可以以组织身份下单、代付或查看组织订单。

实现与验证记录见 [PR-01-A 采购组织与 RBAC](baseline/08-pr01a-buyer-organization-rbac-reimplementation.md)。

## 5. ID 语义

这是当前代码最容易误读的部分。

| 名称 | 含义 | 当前约束 |
|---|---|---|
| `listingId` | 目录发布记录 `Listing.id` | 对外购买和审核统一使用它 |
| `targetId` | `Listing` 指向的清仓批次或批发 Offer | 不保证永远等于 `listingId` |
| `stockId` | 库存聚合 ID | 从 `Listing.stockId()` 获取 |
| `offerId` | 批发 SKU/可售 Offer ID | 历史字段，新增代码优先用 `listingId` |
| `orderId` | 交易订单 ID | 付款单、库存预占、发货都以它关联 |
| `ownerId` | 聚合的归属用户 | 在交易中通常就是买家 |
| `merchantId` | 商家作用域 ID | 所有商家数据必须校验它 |

旧版本曾让 `Listing.id == targetId == inventory.id`。新代码必须显式使用 `stockId`，不能继续依赖字符串碰巧相等。

## 6. 命令与查询

写命令统一为：

```text
POST /api/commands/{command}
Idempotency-Key: <uuid>
```

必须提供幂等键。命令执行顺序是：

```text
鉴权 → 幂等回执检查 → 领域修改 → 审计 → Outbox → 原子提交
```

查询视图使用 `/api/query?view=...` 和 `/api/resources/{kind}/{id}`。
新增视图时必须在 `ReadView`、对应查询服务、OpenAPI 生成和客户端类型中同步声明。
命令路由由 `CommandCatalog` 组合 `Merchant/Listing/Commerce/Payment/Fulfillment/AfterSales/Governance` 注册表；不要在 `ApiRouter` 中重新堆叠路由。

## 7. 验证顺序

```bash
python tools/check_delivery.py
python tools/verify.py
node verification/js/client-verification.cjs
python tools/http_acceptance.py --spawn
mvn -B -ntp clean verify
```

MySQL 和多实例验证需要单独提供 `*_test` 数据库。Mock 微信只验证密码协议和状态机，不代表实付。
`ArchitectureTest` 会阻止 domain 依赖框架、case 反向依赖 trigger/infrastructure、trigger 直接持有持久化实现。

## 8. 修改前自检

1. 我改的是哪个聚合的权威状态？
2. 这是幂等命令还是纯查询？
3. 权限来自哪个作用域？
4. 失败时库存、退款额度和外部渠道状态会不会不一致？
5. 历史快照是否需要兼容？
6. 前端是否有第二个入口也要同步？

