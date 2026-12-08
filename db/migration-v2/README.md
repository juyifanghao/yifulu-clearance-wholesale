# 关系型表结构 V2 迁移基线（`db/migration-v2/`）

本目录为“易富路 B2B 重建计划”阶段 2 的全新关系型数据库基线（MySQL 8.0 InnoDB `utf8mb4`）。在并轨切换完成前与存量 `db/migration/V1..V9` 完全隔离，不触碰任何历史已锁定迁移。

## 1. 设计核心原则

1. **100% 规范化关系建模**：完整覆盖阶段 0 不变量目录（`spec/invariants/aggregates/*.yaml`）中的全部 **38 个领域聚合** 及其明细子表与通用 `unique_claim` 兜底表，**彻底退役 `aggregate_snapshot` 全量加密 JSON Blob**。
2. **零历史包袱**：全面剔除 `legacy_*` / `historical_*` 兼容列（包括 `UserAccount.platformRoles`、`Merchant.members`、`InventoryItem.legacyStocktake` / `frozenLegacyRestockQuota`、`StockReservation.stocktakeCandidates`、`AfterSalesCase.legacyRestockSource` / `reviewedParcels`、`InvoiceRequest.tracksDocumentsFromCreation`）。
3. **关键不变量下沉数据库**：
   - 全链路金额列一律使用 `BIGINT`（单位：分，`*_cents`；除领域明确可空的 `supplier_cost_cents` 与红冲待核验态 `invoice_document.amount_cents` 外均为 `NOT NULL`），全库零 `FLOAT` / `DOUBLE` / `DECIMAL`；
   - 全部 38 张可变业务聚合根主表均含 `version BIGINT NOT NULL DEFAULT 0` 乐观锁列；
   - 金额守恒、库存三量守恒（`on_hand >= reserved >= 0`、`refund_restock_quota <= sold`）、订单/包裹/派单履约数量守恒均附加 MySQL 8.0 原生 `CHECK` 约束；
   - 关键防重约束由数据库唯一索引直接保障（登录名盲索引唯一、`checkout_quote` 单次转单唯一、支付/退款外部流水与微信单号唯一、`fulfillment_dispatch(order_id, supplier_id)` 唯一、发票号与文件 SHA-256 唯一、`unique_claim` 跨聚合占位兜底）。
4. **字段级加密与盲索引分离**：
   - 仅对敏感 PII/凭据列加密存储（`*_enc`，AES-256-GCM + `(tableName, primaryKey, columnName)` 长度前缀 AAD）；全部 `*_enc` 列宽按最坏 UTF-8 多字节膨胀 + 64 字符 `keyId` + Base64 头部预算（`>= ceil(16 * maxChars / 3) + 128`，200 字及以上长文本密文列一律使用 `TEXT` / `MEDIUMTEXT`），避免中文上限密文触发截断；
   - 需要精确查询或全局唯一的敏感字段配套定长 64 位小写十六进制 HMAC-SHA256 盲索引列（`*_bidx CHAR(64)`，强制与 AES 数据密钥隔离）；
   - 状态、金额、租户 ID（`merchant_id`、`supplier_id`、`owner_id`）、关联单号（`order_id`）、时间戳一律明文落列并建立复合覆盖索引。

## 2. 迁移脚本清单

| 脚本 | 覆盖子域 | 核心聚合根表与子表 |
|---|---|---|
| `V1__identity_and_merchant.sql` | 身份、RBAC、商家、店铺、自提点、供应商 | `user_account`、`user_session`、`role_definition` + `role_definition_permission`、`role_binding`、`permission_revision`、`merchant` + `merchant_category`、`storefront`、`pickup_point`、`supplier` + `supplier_member` |
| `V2__catalog_inventory_and_quote.sql` | 类目、库存、挂牌、清仓、批发、混批、预占、进货车、议价、结算快照 | `category` + `category_scene`、`inventory_item`、`listing`、`clearance_lot` + `clearance_lot_asset` + `clearance_lot_image`、`mixed_batch_policy`、`wholesale_offer` + `wholesale_offer_tier` + `wholesale_offer_image` + `wholesale_offer_spec`、`stock_reservation` + `stock_reservation_line`、`cart` + `cart_item`、`quotation`、`checkout_quote` + `checkout_quote_line` + `checkout_quote_bound_version` |
| `V3__trade_payment_fulfillment_aftersales_invoice.sql` | 交易、支付、水单、退款、代发、包裹、微信发货同步、售后、发票 | `trade_order` + `trade_order_line`、`payment_order`、`payment_voucher` + `payment_voucher_evidence`、`refund_order`、`fulfillment_dispatch` + `fulfillment_dispatch_line`、`shipment` + `shipment_line`、`wechat_shipping_sync`、`after_sales_case` + `after_sales_line` + `after_sales_evidence` + `after_sales_timeline`、`invoice_profile`、`invoice_request` + `invoice_document` |
| `V4__operations_receipt_outbox_audit_claims.sql` | 预约、凭证、审核快照、对账、回执、发件箱、收件箱、审计、租约、唯一占位 | `appointment`、`evidence`、`review_record`、`reconciliation` + `reconciliation_mismatch`、`command_receipt`、`outbox_event`、`inbox_entry`、`audit_log`、`scheduler_lease`、`unique_claim` |

## 3. W6 100k 压测旧瓶颈 → V2 关系表索引映射表

对照阶段 0 数据量基线报告（`verification/volume/BASELINE.md`）暴露的高危与放大路径，V2 表结构按查询模式一对一建立覆盖/复合索引：

| 旧路径标识 | 旧系统 100k 基线瓶颈 | V2 目标表与关键索引 | 优化机制与预期收敛 |
|---|---|---|---|
| `me_buyer` / `me_multi_merchant` / `me_supplier`（`GET /api/me`） | 617–657 SQL，全表扫描解密全部 `Merchant` 与 `Supplier` 并按商家 N+1 查询 | `role_binding(ix_role_binding_user_enabled_scope)`、`supplier_member(ix_supplier_member_user)` + `supplier(PRIMARY)` | 直接按 `user_id` 走覆盖/二级索引反查角色与归属供应商，与平台总商家/供应商数完全无关（≤ 5 SQL） |
| `merchant_orders_p{1,2}` / 买家订单列表 | 单表大杂烩 `aggregate_snapshot` 触发优化器索引回退（扫描行放大 5.4x） | `trade_order(ix_trade_order_merchant_state_created)`、`trade_order(ix_trade_order_owner_state_created)` | 独立业务表 + `(merchant_id, state, created_at DESC, id DESC)` 精确有序扫描，彻底消除跨聚合类型干扰 |
| `filter_payments_by_order` | 137 SQL / 36,508 扫描行（无 `order_id` 列，被迫解密全量商家支付单） | `payment_order(ix_payment_order_order_id)` | 按 `order_id` 二级索引 O(1) 命中，0 次内存解密过滤 |
| `filter_shipments_by_order` | 100 SQL / 27,128 扫描行（被迫解密全量商家包裹） | `shipment(ix_shipment_order_id)` | 按 `order_id` 二级索引 O(1) 命中，0 次内存解密过滤 |
| `filter_refunds_by_order` / 买家退款列表 | 31 SQL / 3,545 扫描行（被迫解密全量商家退款单） | `refund_order(ix_refund_order_order_id, ix_refund_order_owner_state_created)` | 按 `order_id` 点查与买家 `(owner_id, state, created_at DESC, id DESC)` 分页均走二级索引，0 次内存解密过滤 |
| `supplier_shipments_p1` | 565 SQL / 55,906 扫描行 / p95 5.96s（全库按时间扫包裹再内存滤 `supplierId`） | `shipment(ix_shipment_supplier_state_updated)` | `(supplier_id, state, updated_at DESC, id DESC)` 索引直出，仅扫目标页行数 |
| `dashboard_platform_*` / `dashboard_merchant_*` | 34–58 SQL / 47万–96万扫描行 / p95 6.75–8.76s（V8 水位线退化扫 `aggregate_snapshot` LOB 页） | `trade_order(ix_trade_order_merchant_state_paid, ix_trade_order_state_paid)`、`payment_order(ix_payment_order_merchant_state_paid, ix_payment_order_state_paid)`、`refund_order(ix_refund_order_merchant_state_confirmed, ix_refund_order_state_confirmed)` | 彻底退役 V7/V8 投影与水位线自检，直接使用包含金额列的覆盖索引执行 SQL `COUNT/SUM` 汇总（`Using index`） |
| `supplier_reconciliation_json` | 235 SQL / 51,979 扫描行 / p95 883ms（全扫商家包裹 + 逐派单 N+1 查订单） | `fulfillment_dispatch(ix_dispatch_merchant_supplier_created)` + `fulfillment_dispatch_line(PRIMARY)` + `trade_order(PRIMARY)` + `shipment(ix_shipment_merchant_supplier_order)` | 关系表 JOIN 与按 `(merchant_id, supplier_id)` 精确过滤，消除 N+1 与跨供应商扫描 |
| `catalog_detail_mega_pickup` | 913 SQL / 90,010 扫描行 / 19.03 MiB（商品详情死循环全拉 9 万自提点） | `pickup_point(ix_pickup_point_merchant_enabled)` | 复合索引 `(merchant_id, enabled, id)` 支撑游标/分页查询，商品详情不再内联全量自提点 |
| `catalog_search_kw_cat` | 798 SQL（页内 8x N+1 点查 + 同步投影表） | `listing(ix_listing_public_browse, ix_listing_public_price)` + `wholesale_offer(PRIMARY)` / `inventory_item(PRIMARY)` | 公开目录直接走 `listing` 复合索引分页并批量 `IN` 关联明细，退役 `catalog_projection` |
| `legacy_invoice_read` | 11,561 SQL / 320,010 扫描行 / p95 9.43s（全表双扫 `CommandReceipt` 与 `InvoiceRequest`） | `invoice_request(uk_invoice_request_order)` + `invoice_document(ix_invoice_doc_request)` | 全部发票文档统一落 `invoice_document` 子表，按外键 O(1) 读取，彻底删除历史扫描路径 |

## 4. 敏感字段加密与盲索引清单

| 表名 | 加密列（`*_enc`） | 盲索引列（`*_bidx`） | 说明 |
|---|---|---|---|
| `user_account` | `login_enc`, `open_id_enc` | `login_bidx` (UNIQUE), `open_id_bidx` (UNIQUE) | 登录与微信绑定精确检索 |
| `merchant` | `legal_name_enc`, `qualification_ref_enc`, `payee_ref_enc` | `payee_ref_bidx` | 收款主体规范化检索与占位核对 |
| `storefront` | `service_phone_enc`, `pickup_address_enc` | 无 | 仅按 `merchant_id` 读取 |
| `pickup_point` | `address_enc`, `contact_phone_enc` | 无 | 按 `(merchant_id, enabled, id)` 分页读取 |
| `supplier` | `contact_name_enc`, `contact_phone_enc`, `api_key_hash_enc`, `note_enc` | `api_key_hash_bidx` (UNIQUE) | 供应商 API 密钥精确反查 |
| `quotation` / `appointment` | `message_enc`, `reply_enc` | 无 | 留言与回复按主单读取 |
| `checkout_quote` / `trade_order` / `fulfillment_dispatch` | `receiver_enc`, `phone_enc`, `address_enc`, `pickup_point_phone_enc`, `payee_ref_enc` | `trade_order.phone_bidx` | 支持按收货手机号精确检索订单 |
| `payment_order` / `wechat_shipping_sync` | `payee_ref_enc`, `payer_open_id_enc` | `payee_ref_bidx`, `provider_claim_bidx` (UNIQUE), `payer_open_id_bidx` | 外部流水号防重与收款主体核对 |
| `payment_voucher` | `payer_note_enc`, `bank_reference_enc` | `bank_reference_bidx` | 银行回单号检索 |
| `refund_order` | 无额外 PII 明文列 | `provider_claim_bidx` (UNIQUE) | 外部退款单号防重 |
| `shipment` | `pickup_location_enc` | 无 | 自提点地址快照加密 |
| `after_sales_case` | 无独立 PII 加密列（显式豁免说明） | 无 | 不含收货人姓名/手机号/详细地址/税号/银行卡/OpenID 等 PII；`reason`/`decision_reason`/`return_tracking` 与 `shipment.tracking_no` 一致保持明文以支撑售后仲裁与退货核验，买家上传的凭证文件统一受控存放在私有 `evidence` 存储中 |
| `invoice_profile` / `invoice_request` | `title_enc`, `tax_id_enc`, `email_enc`, `bank_name_enc`, `bank_account_enc`, `register_address_enc`, `register_phone_enc` | `tax_id_bidx`, `bank_account_bidx` | 税务抬头敏感信息隔离保护 |
| `review_record` / `reconciliation` / `reconciliation_mismatch` / `command_receipt` | `snapshot_enc`, `payee_ref_enc`, `detail_enc`, `result_enc` | `reconciliation.payee_ref_bidx` | 防止快照/回执成为二次 PII 明文副本 |
