> **候选 vNext 设计边界：** 对应未来演进的候选文档位于 [候选 vNext PRD](../baseline/06-b2b-p0-prd-vnext-dev-baseline.md) 与 [PR-00 追踪矩阵](../baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md)（仅作只读参考，并非当前运行路由导出）。本目录的 [openapi.json](openapi.json) 与 [command-registry.json](command-registry.json) 只代表当前已实现的 Java Spring MVC 路由。

# API 契约

[openapi.json](openapi.json)：OpenAPI `3.0.3`（当前 **88 个写命令 `/api/commands/*` / 138 条 HTTP 路径（含 50 个非命令端点） / 248 个 Schema**，涵盖 `market-trigger/http/` 下 **18 个原生 `@RestController`**）；[command-registry.json](command-registry.json)：当前 **88 个已注册写命令**的 Java 类型与请求/响应元数据。读模型范围矩阵与请求回放基线参见 [read-visibility.md](read-visibility.md) 与 [request-contracts.md](request-contracts.md)（实时全量路由与 Schema 以 `openapi.json` 及 `command-registry.json` 为唯一权威）。

生成与契约同步（严禁手工编辑 `openapi.json`、`command-registry.json` 或 `clients/*/generated/*`；完整说明见 [本地开发与三层测试金字塔](../development/01-local-dev-and-testing.md#4-openapi-导出与客户端强类型契约同步)）：

```bash
# 1. 由 OpenApiExportRunnerTest 扫描 Spring MVC /v3/api-docs 导出 openapi.json 与 command-registry.json
mvn -B -ntp -pl market-app -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test

# 2. 同步生成 Web TypeScript 与微信小程序命令契约（check_delivery.py 会自动执行 --check 校验零漂移）
python tools/generate_client_contracts.py
```

常规 `mvn test` 亦会自动运行 `OpenApiExportRunnerTest` 校验实时路由与已提交契约零漂移。业务状态机与不变量以 `market-domain` 与 `docs/sdd/` 为准。

## 核心步骤

```text
POST /api/auth/wechat {"code":"新AppID产生的临时code"}
GET  /api/catalog?scene=CLEARANCE
POST /api/commands/cart.batchChange
POST /api/commands/checkout.preview
POST /api/commands/order.place
POST /api/commands/payment.create
POST /api/wechat/prepay
GET  /api/resources/orders/{id}
```

## 常用非命令端点与扩展能力

- **公开只读**：`GET /api/health`、`GET /api/portal/home`（旗舰首页 CQRS 聚合）、`GET /api/categories`、`GET /api/shops/{merchantId}`、`GET /api/shops/{merchantId}/logo`、`GET /api/catalog`、`GET /api/catalog/{listingId}`、`GET /api/media/{listingId}/{evidenceId}`
- **认证与跨端账号安全**：`POST /api/auth/{register,login,logout,wechat,wechat-phone}`（`wechat-phone` 后端 `V10` 保留可选绑定，小程序已于 `#813` 移除收费 `getPhoneNumber` 按钮）、`POST /api/auth/bind-credentials`（微信快捷号绑定 PC 账密）、`POST /api/auth/change-password`、`POST /api/auth/admin/reset-password`
- **批量查询、买家偏好、采购单据与常购清单**：`GET /api/me`、`GET /api/dashboard`、`GET /api/cart`、`GET /api/frequent-items`（`BuyerFrequentItemsController`）、`GET /api/buyer/{addresses,favorites}`、`POST /api/buyer/{checkout-context,approval-sheet}`、`GET /api/command-receipts`、`GET /api/query?view=...&scope=...&enrich=true&cursor=...`、`GET /api/resources/{view}/{id}`、`GET /api/orders/{orderId}/aftersales-pools`、`GET /api/orders/{orderId}/document`（`OrderDocumentController`《采购订单确认单》）
- **批量导入与媒体直传**：`POST /api/commands/listing.batchImport`（`BulkCatalogImportController`，单次 1～50 行并支持 `dryRun`）、`POST /api/evidence/upload`（`multipart/form-data` 二进制直传，复用 `evidence.upload` 幂等语义）
- **自提核销与物流/面单**：`GET /api/pickup-code/{shipmentId}`、`POST /api/pickup-code/lookup`（内置 429 防爆破限流）、`GET /api/shipments/{shipmentId}/tracking`（生产未配网关 fail-closed 返回 `503`）、`POST /api/waybills/issue` 客户端按发货批次发送 `Idempotency-Key`（最多 100 字符），同一申请重试复用该键。老客户端省略该键时，按请求内容及同一发货方在该订单的累计已发件数去重。发货进度推进且仍有待发件时，可申请下一批面单。同键异载荷冲突；外呼结果待核实时返回 `WAYBILL_OUTCOME_UNKNOWN` 并保留申请回执。运营通过渠道侧请求号（HTTP 网关收到的 `Idempotency-Key`，即本地回执 ID）核对承运商打单记录。已签发时使用核实的原运单继续履约。渠道核查前保持待核实状态。
- **合作代发供应商与对账**：`POST /api/suppliers/{supplierId}/api-key`、`POST /api/supplier-api/shipments`（`X-Supplier-Id` + `X-Supplier-Key` 鉴权与 `externalShipmentNo` 幂等）、`GET /api/reports/supplier-reconciliation`（JSON/CSV）
- **微信支付与非生产沙箱**：`POST /api/wechat/{prepay,native-prepay,query,close,refund}`（`native-prepay` 供 PC 扫码付，需商户号开通 Native 权限）、`POST /api/wechat/refund-abnormal-resolve`（异常退款线下闭环登记）、`POST /api/wechat/notify/{accountKey}`；`POST /api/wechat/simulator/pay`（仅 `LIVE_MODE=false && WECHAT_PAY_SIMULATOR_ENABLED=true` 可用，生产返回 404）
- **自营/商家开票与微信发货同步**：通过 `POST /api/commands/invoice.*`、`POST /api/commands/wechatShipping.retry` 执行；平台运维入口位于 `/api/admin/{run-jobs,pii-encryption-status,reencrypt-pii}`（`PlatformOpsController`，仅限 `ADMIN`）

## 通用协议约束

所有命令除登录/注册外须携带 Bearer 会话令牌，且 `/api/commands/*` 必须提供 `Idempotency-Key`（1～100 字符）。同一业务动作重试须复用原 key；网络结果未知时先通过 `GET /api/command-receipts` 查询原单回执。跨用户不能复用 key 作为越权凭证。

示例清仓整批预览 body（12 台设备仍 `quantity=1`）：

```json
{
  "selections": [{"listingId":"实际清仓listing-id","quantity":1,"quotationId":""}],
  "delivery": {"method":"PICKUP","receiver":"提货人","phone":"实际联系方式","address":"约定提货地点说明"}
}
```

`checkout.preview` 为无状态只读试算并返回含 `id`（试算 ID）、`totalCents`、`freightMode`、`requiresDisclosureAck` 与 `expiresAt` 的预览结果；`order.place` 必须携带 `selections`、`delivery`、`expectedTotalCents` 与 `expectedPreviewId`（配合 `trade_order(owner_id, preview_id)` 单次消费防重锁，由服务端重算比价且绝不允许客户端覆盖单价）。付款 `{"orderId":"实际id","channel":"WECHAT"}`；银行 channel 为 `BANK`；`TEST` 仅授权财务在非生产隔离环境验证。

`GET /api/query` 支持 `view`、`scope`、`merchantId`、`state`、`cursor` 与 `enrich=true`（批量聚合读取以避免管理端列表 N+1）。一次至多 100 条；有 `nextCursor` 必须继续分页，不能当全量报告。商家 `scope=merchant`、供应商 `scope=supplier` 与平台 `scope=platform` 均在服务端重新校验作用域授权。

证据与图片上传支持 `POST /api/evidence/upload`（`multipart/form-data` 二进制直传，推荐）及 `POST /api/commands/evidence.upload`（JSON `mediaType/base64/purpose`），`purpose` 支持 `QUALIFICATION`、`PRODUCT`、`PAYMENT`、`AFTERSALES`、`INVOICE`、`WAREHOUSE_RECEIPT` 等业务用途（支持 PNG/JPEG/PDF，单文件 ≤2MB）。`GET /api/evidence/{id}` 须 Bearer 且严格校验归属与角色；公开商品图只可经 `/api/media/{listingId}/{evidenceId}` 且商品审核通过。不能把私密资质图片当商品图公开。

统一响应 `{requestId,data}`，错误 `{requestId,code,message}`；图片/PDF 返回二进制，微信通知成功 `204` 不包 JSON。数值不允许浮点精度误差；未知 record 字段拒绝。路由注册并不等于所有外部通道已在生产获权启用。

历史成交图片：`GET /api/order-media/{orderId}/{evidenceId}`，须 Bearer 且同时属于该订单固化图像清单；不因商品下架而删除买家合同证据，也不能读取无关私密资质。
