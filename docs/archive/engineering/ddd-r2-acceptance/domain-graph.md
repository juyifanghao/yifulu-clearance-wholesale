> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 领域字节码依赖

JDK 17 jdeps，箭头从引用方指向被引用方。按 domain 下一级包聚合，省略包内依赖；类对去重，每条边给出一对可复查的类。

~~~mermaid
graph LR
  aftersales --> shared
  aftersales --> trade
  cart --> shared
  catalog --> shared
  fulfillment --> shared
  identity --> shared
  inventory --> shared
  invoice --> shared
  merchant --> identity
  merchant --> shared
  operations --> shared
  payment --> shared
  quotation --> shared
  trade --> catalog
  trade --> shared
  trade --> wholesale
  wholesale --> shared
~~~

| 引用方 → 被引用方 | 类对数 | 示例 |
|---|---:|---|
| aftersales → shared | 2 | `aftersales.AfterSalesCase → shared.Aggregate` |
| aftersales → trade | 2 | `aftersales.AfterSalesCase → trade.RefundBudget` |
| cart → shared | 2 | `cart.Cart → shared.Aggregate` |
| catalog → shared | 11 | `catalog.Category → shared.Aggregate` |
| fulfillment → shared | 9 | `fulfillment.FulfillmentDispatch → shared.Aggregate` |
| identity → shared | 11 | `identity.MerchantScope → shared.SellerType` |
| inventory → shared | 4 | `inventory.InventoryItem → shared.Aggregate` |
| invoice → shared | 4 | `invoice.InvoiceProfile → shared.Aggregate` |
| merchant → identity | 1 | `merchant.Merchant → identity.PermissionCatalog` |
| merchant → shared | 9 | `merchant.Merchant → shared.Aggregate` |
| operations → shared | 16 | `operations.Records$Appointment → shared.Aggregate` |
| payment → shared | 6 | `payment.PaymentOrder → shared.Aggregate` |
| quotation → shared | 2 | `quotation.Quotation → shared.Aggregate` |
| trade → catalog | 1 | `trade.service.CheckoutPricing → catalog.ClearanceLot` |
| trade → shared | 8 | `trade.CheckoutQuote → shared.Aggregate` |
| trade → wholesale | 2 | `trade.service.CheckoutPricing → wholesale.WholesaleOffer` |
| wholesale → shared | 6 | `wholesale.MixedBatchPolicy → shared.Aggregate` |
