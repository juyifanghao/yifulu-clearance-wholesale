> **新综合 B2B P0 设计（2026-11-21）：** [PR-00 提议接口](openapi-p0-vnext-proposal.json) 对应 [候选 vNext PRD](../baseline/06-b2b-p0-prd-vnext-dev-baseline.md) 和 [追踪矩阵](../baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md)。该新 JSON 是**提案，不是运行路由导出**；下面的 `openapi.json` 仍然只表示当前已实现的 Java 路由。不可将新接口直接当作可用 API。

# API 契约

`openapi.json`：OpenAPI 3.0.3（当前 **117 条路径 / 170 个 Schema**，全量具备中文接口名、`01`～`17` 业务多级目录 `x-apifox-folder`、鉴权与幂等说明、错误码矩阵及全量模型字段中文语义）；`command-registry.json`：当前 **80 个已注册写命令**的 Java 类型与 schema。完整治理规范与 Apifox 自动同步指南见 [API 契约与接口文档治理规范](apifox-governance.md)。

生成与契约同步：直接运行 `python tools/verify.py`（自动编译、调用 `ApiSchemaExporter` + `ApiDocumentationCatalog` 导出本目录 JSON，并调用 `tools/generate_client_contracts.py` 同步 TS/JS 客户端生成物），再由 `python tools/check_api_docs.py` 执行覆盖率与反敷衍质量门禁。生成器属于验证工具，不增加生产权限。路径 schema 从真实路由/record 反射，业务不变量仍见 SDD 与 domain。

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

- **公开只读**：`GET /api/health`、`GET /api/categories`、`GET /api/shops/{merchantId}`、`GET /api/catalog`、`GET /api/catalog/{id}`、`GET /api/media/{listingId}/{evidenceId}`
- **批量查询与资源**：`GET /api/me`、`GET /api/dashboard`、`GET /api/cart`、`GET /api/query?view=...&scope=...&enrich=true&cursor=...`、`GET /api/resources/{kind}/{id}`
- **自提核销与物流/面单**：`GET /api/pickup-code/{shipmentId}`、`POST /api/pickup-code/lookup`（内置 429 防爆破限流）、`GET /api/shipments/{id}/tracking`（生产未配网关 fail-closed 返回 `503`）、`POST /api/waybills/issue` 客户端按发货批次发送 `Idempotency-Key`（最多 100 字符），同一申请重试复用该键。老客户端省略该键时，按请求内容及同一发货方在该订单的累计已发件数去重。发货进度推进且仍有待发件时，可申请下一批面单。同键异载荷冲突；外呼结果待核实时返回 `WAYBILL_OUTCOME_UNKNOWN` 并保留申请回执。运营通过渠道侧请求号（HTTP 网关收到的 Idempotency-Key，即本地回执 ID）核对承运商打单记录。已签发时使用核实的原运单继续履约。渠道核查前保持待核实状态。
- **合作代发供应商与对账**：`POST /api/suppliers/{id}/api-key`、`POST /api/supplier-api/shipments`（`X-Supplier-Id` + `X-Supplier-Key` 鉴权与 `externalShipmentNo` 幂等）、`GET /api/reports/supplier-reconciliation`（JSON/CSV）
- **微信支付与非生产沙箱**：`POST /api/wechat/{prepay,query,close,refund}`、`POST /api/wechat/notify/{accountKey}`；`POST /api/wechat/simulator/pay`（仅 `LIVE_MODE=false && WECHAT_PAY_SIMULATOR_ENABLED=true` 可用，生产返回 404）
- **自营电子发票与微信发货同步**：通过 `POST /api/commands/invoice.*`、`POST /api/commands/wechatShipping.retry` 执行

## 通用协议约束

所有命令除登录/注册外须携带 Bearer 会话令牌，且 `/api/commands/*` 必须提供 `Idempotency-Key`（1～100 字符）。同一业务动作重试须复用原 key；网络结果未知时先查原单。跨用户不能复用 key 作为越权凭证。

示例清仓整批预览 body（12 台设备仍 `quantity=1`）：

```json
{
  "selections": [{"listingId":"实际清仓listing-id","quantity":1,"quotationId":""}],
  "delivery": {"method":"PICKUP","receiver":"提货人","phone":"实际联系方式","address":"约定提货地点说明"}
}
```

预览返回 `CheckoutQuote` 后，下单只传 `{"checkoutQuoteId":"实际id"}`，不能传任意单价覆盖服务端。付款 `{"orderId":"实际id","channel":"WECHAT"}`；银行 channel 为 `BANK`；`TEST` 仅授权财务在非生产隔离环境验证。

`GET /api/query` 支持 `view`、`scope`、`merchantId`、`state`、`cursor` 与 `enrich=true`（批量聚合读取以避免管理端列表 N+1）。一次至多 100 条；有 `nextCursor` 必须继续分页，不能当全量报告。商家 `scope=merchant`、供应商 `scope=supplier` 与平台 `scope=platform` 均在服务端重新校验作用域授权。

证据 `POST /api/commands/evidence.upload` 需要 `mediaType/base64/purpose`。`purpose` 支持 `QUALIFICATION`、`PRODUCT`、`PAYMENT`、`AFTERSALES`、`INVOICE`（支持 PNG/JPEG/PDF，单文件 ≤2MB）。`GET /api/evidence/{id}` 须 Bearer 且严格校验归属与角色；公开商品图只可经 `/api/media/{listingId}/{evidenceId}` 且商品审核通过。不能把私密资质图片当商品图公开。

统一响应 `{requestId,data}`，错误 `{requestId,code,message}`；图片/PDF 返回二进制，微信通知成功 `204` 不包 JSON。数值不允许浮点精度误差；未知 record 字段拒绝。路由注册并不等于所有外部通道已在生产获权启用。

历史成交图片：`GET /api/order-media/{orderId}/{evidenceId}`，须 Bearer 且同时属于该订单固化图像清单；不因商品下架而删除买家合同证据，也不能读取无关私密资质。
