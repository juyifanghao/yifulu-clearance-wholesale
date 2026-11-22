> **新综合 B2B P0 设计（2026-11-21）：** [PR-00 提议接口](openapi-p0-vnext-proposal.json) 对应 [候选 vNext PRD](../baseline/06-b2b-p0-prd-vnext-dev-baseline.md) 和 [追踪矩阵](../baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md)。该新 JSON 是**提案，不是运行路由导出**；下面的 `openapi.json` 仍然只表示当前已实现的 Java 路由。不可将新接口直接当作可用 API。

# API 契约

`openapi.json`：OpenAPI3.0.3；`command-registry.json`：实际 55 个 command的Java类型和schema。

生成：先`python tools/verify.py`，再`java -cp .build com.yifulu.market.verification.ApiSchemaExporter`。生成器属于验证工具，不增加生产权限。路径schema从真实路由/record反射，业务不变量仍见SDD和domain。

## 核心步骤

```text
POST /api/auth/wechat {"code":"新AppID产生的临时code"}
GET /api/catalog?scene=CLEARANCE
POST /api/commands/checkout.preview
POST /api/commands/order.place
POST /api/commands/payment.create
POST /api/wechat/prepay
GET /api/resources/orders/{id}
```

所有命令除登录须Bearer，且/api/commands需要Idempotency-Key（1～100字符）。同一业务动作重试原key；网络结果未知时先查原单。跨用户不能复用key作为越权凭证。

示例清仓整批预览body（12台设备仍quantity=1）：

```json
{
  "selections": [{"listingId":"实际清仓listing-id","quantity":1,"quotationId":""}],
  "delivery": {"method":"PICKUP","receiver":"提货人","phone":"实际联系方式","address":"约定提货地点说明"}
}
```

预览返回CheckoutQuote后，下单只传`{"checkoutQuoteId":"实际id"}`，不能传任意单价覆盖服务端。付款`{"orderId":"实际id","channel":"WECHAT"}`；银行channel为`BANK`；TEST仅授权财务在隔离环境验证。

GET /api/query支持view、scope、merchantId、state、cursor。一次至多100条；有nextCursor必须继续，不能当全量报告。商家scope=merchant，平台scope=platform均再次授权。publiccatalog筛选在分页内应用，空items可能仍有nextCursor。

证据POST evidence.upload需要`mediaType/base64/purpose`。purpose为QUALIFICATION、PRODUCT、PAYMENT、AFTERSALES。GET私密evidence须Bearer；公开图只可经`/api/media/{listingId}/{evidenceId}`且商品审核通过。不能把私密资质图片当商品图公开。

统一响应`{requestId,data}`，错误`{requestId,code,message}`；图片返回二进制，微信通知成功204不包JSON。map中的整数不能是1.5；未知record字段拒绝。路由注册并不等于所有模式已经获权启用。

历史成交图片：`GET /api/order-media/{orderId}/{evidenceId}`，须Bearer且同时属于该订单固化图像清单；不因商品下架而删除买家合同证据，也不能读取无关私密资质。
