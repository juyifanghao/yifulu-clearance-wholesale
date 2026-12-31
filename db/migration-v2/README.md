# 透明关系型数据库基线与迁移（`db/migration-v2/`）

本目录为“聚方好货（原易富路）B2B 平台”的唯一生产数据库迁移目录（`STORE_BACKEND=mysql-v2`，MySQL 8.0/8.4 InnoDB `utf8mb4`）。全库共 **44 张业务表**（`V1__baseline.sql` 建表 42 张，`V8__buyer_addresses_and_favorites.sql` 新增 2 张），后续通过 **`V2`–`V7` 与 `V9`–`V12` 零新增表 `ALTER TABLE` 增量迁移**向后兼容演进，全部 12 份脚本 SHA-256 锁定于 [db/migration.lock.json](../migration.lock.json)。

## 1. 设计核心原则

1. **44 表透明规范化建模（V1 基线 42 表 + V8 买家地址/收藏 2 表）**：
   - 彻底移除废弃与过度设计表：`outbox_event`（站内信改为同事务直写 `inbox_entry`）、`unique_claim`（改为各业务表原生 `UNIQUE KEY`）、动态 RBAC 4 表（`role_definition` / `role_definition_permission` / `role_binding` / `permission_revision` → 压平为极简 `user_role` + Java `Role` 枚举）、`checkout_quote*` 3 表（纯内存只读试算）以及 `listing`（审核/发布状态与检索索引直接并入 `clearance_lot` 与 `wholesale_offer`）；
   - 将仅随聚合整体读写、无独立查询/外键需求的 10 张小值对象列表子表（图片列表、类目场景、商家类目、批发阶梯/规格、水单/售后凭证与时间线、对账差异列表）收敛为 MySQL 8 原生 `JSON` 列；
   - 全部核心账本与防重子表（`supplier_member`、`clearance_lot_asset`、`stock_reservation_line`、`cart_item`、`trade_order_line`、`fulfillment_dispatch_line`、`shipment_line`、`after_sales_line`、`invoice_document`）保持独立关系表与 MySQL 8 原生 `CHECK` / `UNIQUE KEY` 约束。
2. **关键不变量下沉数据库**：
   - 全链路金额列一律使用 `BIGINT`（单位：分，`*_cents`），全库零 `FLOAT` / `DOUBLE` / `DECIMAL`；
   - 库存三量守恒、订单/包裹/派单履约数量守恒与退款预算守恒全部附加 MySQL 8 `CHECK` 约束；
   - 登录名、微信 OpenID、商家店主/收款主体、店内 SKU、清仓物理资产、报价消费、支付/退款外部流水与微信单号、代发派单、发票票号/凭证/SHA-256 全部由数据库原生 `UNIQUE KEY` 兜底；
   - `cart_item` 引入显式 `sort_order INT NOT NULL DEFAULT 0`，彻底淘汰伪造未来时间戳保序。
3. **应用层加密收敛（54 列 → 3 类 7 表 7 核心敏感列）**：
   - 静态落盘加密交由云 RDS TDE 或加密云盘兜底；
   - 应用层 `FieldCryptoSupport`（AES-256-GCM + `(tableName, primaryKey, columnName)` AAD）仅保留 **收货人/账号手机号**（`trade_order.phone_enc` + `phone_bidx`、`fulfillment_dispatch.phone_enc`、`buyer_address.phone_enc`、`user_account.phone_enc` + `phone_bidx`）、**银行账号**（`invoice_profile.bank_account_enc` + `bank_account_bidx`、`invoice_request.bank_account_enc`）与 **自提取件码**（`shipment.pickup_code_enc`）共 7 表 7 列（`PiiEncryptedColumn` 枚举白名单）；
   - 其余 ~50 列恢复透明明文列与常规 SQL 索引。
4. **P0-4 自提码根治**：
   - 备货时由 `SecureRandom` 生成随机 8 位数字码，密文写入 `shipment.pickup_code_enc`，SHA-256 摘要写入 `shipment.pickup_code_hash`，完全解绑 `PICKUP_SECRET`；
   - 门店核销命中复合索引 `ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)` 执行 O(1) 点查，彻底消除全表扫描与轮换死锁。
5. **前向增量不可变规范**：
   - 全部已发布迁移（`V1`–`V12`）永久禁止篡改或回删列；所有新增业务字段与约束必须以新版本号 `V13+` 增量脚本前向追加，并通过 `tools/lock_migrations.py` 更新/校验 `db/migration.lock.json`。

## 2. 迁移脚本清单（V1–V12 · 共 44 张业务表）

| 脚本 | 变更范围 | 核心内容与业务支撑 |
|---|---|---|
| [`V1__baseline.sql`](V1__baseline.sql) | 建表 42 张 | 身份认证与极简静态 RBAC（8）+ 商品库存与进货车议价（11）+ 交易支付履约售后发票（15）+ 运维审计调度（8），含 3 类 5 列 PII 应用层加密与核心 `CHECK`/`UNIQUE KEY` 约束 |
| [`V2__aftersales_partial_compensation.sql`](V2__aftersales_partial_compensation.sql) | 改表 2 张 | `after_sales_case` 新增 `resolution_mode`、`counter_amounts_json`、`asset_claims_json`；放宽 `after_sales_line` `ck_after_sales_line_vals` 约束，允许 `quantity = 0 AND amount_cents > 0` 以支持整批清仓协商定额赔付 |
| [`V3__freight_policy_and_order_lock.sql`](V3__freight_policy_and_order_lock.sql) | 改表 2 张 | `storefront.freight_config_json` 六模式运费策略；`trade_order` 新增运费快照（`freight_mode`、`freight_settlement`、`freight_note`）、`purchase_purpose` 及清仓瑕疵知情留痕（`disclosure_ack_digest`、`disclosure_ack_at`） |
| [`V4__merchant_tax_and_invoice_routing.sql`](V4__merchant_tax_and_invoice_routing.sql) | 改表 2 张 | `merchant` 新增税票政策披露列（`supported_invoice_types`、`price_tax_inclusive`、`freight_invoicable`、`invoice_lead_days`）；`invoice_request` 新增 `issuer_mode`（`PLATFORM_SELF_OPERATED` / `MERCHANT_DIRECT`） |
| [`V5__packaging_and_sample_filters.sql`](V5__packaging_and_sample_filters.sql) | 改表 2 张 | `wholesale_offer` 与 `clearance_lot` 新增双层包装换算（`base_unit`、`units_per_package`）及约束；`wholesale_offer` 新增拿样策略（`sample_unit_price_cents`、`max_sample_qty`） |
| [`V6__trade_order_tax_policy_snapshot.sql`](V6__trade_order_tax_policy_snapshot.sql) | 改表 1 张 | `trade_order` 新增下单期卖家税票政策不可变快照列（`tax_supported_invoice_types`、`tax_price_inclusive`、`tax_freight_invoicable`、`tax_issue_lead_days`） |
| [`V7__commercial_round2_top10.sql`](V7__commercial_round2_top10.sql) | 改表 7 张 | `#703` 第二轮商业化止血：`trade_order.preview_id` + `uk_trade_order_owner_preview` 单次试算锁定；`trade_order_line.ix_order_line_listing`；`pickup_point.supports_heavy_clearance` + `clearance_lot.allowed_pickup_point_ids_json` 重型清仓网点隔离；`payment_voucher.pre_verified_*` 与 `payment_order.claim_maker_*` 大额（`>= ¥5,000`）双人盲输初审；`appointment.contact_phone` |
| [`V8__buyer_addresses_and_favorites.sql`](V8__buyer_addresses_and_favorites.sql) | 建表 2 张 | 新增 `buyer_address`（手机号 AES-256-GCM + AAD 加密存储）与 `buyer_favorite`，全库业务表增至 44 张 |
| [`V9__catalog_ngram_fulltext_search.sql`](V9__catalog_ngram_fulltext_search.sql) | 改表 4 张 | 零新增表，在 `wholesale_offer`、`clearance_lot`、`storefront`、`merchant` 建立 InnoDB `ngram FULLTEXT` 全文索引 |
| [`V10__user_account_phone.sql`](V10__user_account_phone.sql) | 改表 1 张 | `user_account` 新增 `phone_enc`（AES-256-GCM 密文）与 `phone_bidx` 唯一盲索引，支撑微信小程序手机号绑定存储与回显（全库 PII 升至 7 表 7 列；注：`#813` 已从小程序 UI 移除收费 `getPhoneNumber` 按钮，后端保留 `V10` 加密列、接口与脱敏回显） |
| [`V11__clearance_flaw_hotspots_and_asset_allocation.sql`](V11__clearance_flaw_hotspots_and_asset_allocation.sql) | 改表 2 张 | `clearance_lot` 新增 `flaw_hotspots_json` 清仓实拍瑕疵热点坐标；`clearance_lot_asset` 新增 `allocated_price_cents` 子资产净值分摊（整批分摊求和守恒） |
| [`V12__perf_virtual_columns_and_covering_indexes.sql`](V12__perf_virtual_columns_and_covering_indexes.sql) | 改表 14 张 | 零新增表：`refund_order.effective_refunded_at` 与 `inventory_item.available_qty` VIRTUAL 虚拟生成列及覆盖索引、高频主表 `(updated_at DESC, id ASC)` 与 `*AllStates*` 无 `state` 排序索引、`review_record` 审核时间窗索引、公开目录类目/价格复合索引，并删除 4 处已被替代的冗余索引 |

## 3. 迁移托管与锁校验命令

- 运行期托管：`MarketFlywayMigrator` 默认在 `STORE_BACKEND=mysql-v2` 时按顺序执行 `classpath:db/migration-v2`（配套架构说明见 [七模块 DDD 全景架构](../../docs/architecture/01-ddd-7module-architecture.md)）。
- 新增脚本校验：新增前向迁移脚本后，运行 `python tools/lock_migrations.py` 更新并校验 `db/migration.lock.json` 中的 SHA-256 摘要。
