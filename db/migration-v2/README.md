# 透明关系型数据库基线（`db/migration-v2/V1__baseline.sql`）

本目录为“易富路 B2B 平台”的唯一生产数据库迁移基线（MySQL 8.0 InnoDB `utf8mb4`，共 **42 张表**）。因项目尚无真实线上存量数据，经显式授权将原 61 表 V1–V5 迁移彻底压平为单一人类可读的 `V1__baseline.sql`。

## 1. 设计核心原则

1. **42 表透明规范化建模**：
   - 彻底移除废弃与过度设计表：`outbox_event`（站内信改为同事务直写 `inbox_entry`）、`unique_claim`（改为各业务表原生 `UNIQUE KEY`）、动态 RBAC 4 表（`role_definition` / `role_definition_permission` / `role_binding` / `permission_revision` → 压平为极简 `user_role` + Java `Role` 枚举）、`checkout_quote*` 3 表（纯内存只读试算）以及 `listing`（审核/发布状态与检索索引直接并入 `clearance_lot` 与 `wholesale_offer`）；
   - 将仅随聚合整体读写、无独立查询/外键需求的 10 张小值对象列表子表（图片列表、类目场景、商家类目、批发阶梯/规格、水单/售后凭证与时间线、对账差异列表）收敛为 MySQL 8 原生 `JSON` 列；
   - 全部核心账本与防重子表（`supplier_member`、`clearance_lot_asset`、`stock_reservation_line`、`cart_item`、`trade_order_line`、`fulfillment_dispatch_line`、`shipment_line`、`after_sales_line`、`invoice_document`）保持独立关系表与 MySQL 8 原生 `CHECK` / `UNIQUE KEY` 约束。
2. **关键不变量下沉数据库**：
   - 全链路金额列一律使用 `BIGINT`（单位：分，`*_cents`），全库零 `FLOAT` / `DOUBLE` / `DECIMAL`；
   - 库存三量守恒、订单/包裹/派单履约数量守恒与退款预算守恒全部附加 MySQL 8 `CHECK` 约束；
   - 登录名、微信 OpenID、商家店主/收款主体、店内 SKU、清仓物理资产、报价消费、支付/退款外部流水与微信单号、代发派单、发票票号/凭证/SHA-256 全部由数据库原生 `UNIQUE KEY` 兜底；
   - `cart_item` 引入显式 `sort_order INT NOT NULL DEFAULT 0`，彻底淘汰伪造未来时间戳保序。
3. **应用层加密收敛（54 列 → 5 核心敏感列）**：
   - 静态落盘加密交由云 RDS TDE 兜底；
   - 应用层 `FieldCryptoSupport`（AES-256-GCM + `(tableName, primaryKey, columnName)` AAD）仅保留 **收货人手机号**（`trade_order.phone_enc` + `phone_bidx`、`fulfillment_dispatch.phone_enc`）、**银行账号**（`invoice_profile.bank_account_enc` + `bank_account_bidx`、`invoice_request.bank_account_enc`）与 **自提取件码**（`shipment.pickup_code_enc`）共 5 列；
   - 其余 ~50 列恢复透明明文列与常规 SQL 索引。
4. **P0-4 自提码根治**：
   - 备货时由 `SecureRandom` 生成随机 8 位数字码，密文写入 `shipment.pickup_code_enc`，SHA-256 摘要写入 `shipment.pickup_code_hash`，完全解绑 `PICKUP_SECRET`；
   - 门店核销命中复合索引 `ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)` 执行 O(1) 点查，彻底消除全表扫描与轮换死锁。

## 2. 迁移脚本清单

| 脚本 | 表数 | 覆盖子域 |
|---|---|---|
| `V1__baseline.sql` | 42 | 身份认证与极简 RBAC（8）+ 商品库存与进货车议价（11）+ 交易支付履约售后发票（15）+ 运维审计调度（8） |
