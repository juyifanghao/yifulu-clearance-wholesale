# 生产规模数据量与 SQL 成本现状基线报告（Phase 0 · volume-baseline）

> **性质**：本报告记录当前系统（`main@60528019`，Spring Boot `MarketApplication` + MySQL 8.0.31 + Flyway V1–V8 + AES-256-GCM 聚合快照加密）在 **10k 档** 与 **100k 档** 真实数据下的关键读写路径成本基线，作为阶段 2 重建后同工具复测的对照基准。
>
> **原始测量数据**：
> - 10k 档原始 JSON：[results-10k.json](results-10k.json)
> - 100k 档原始 JSON：[results-100k.json](results-100k.json)
> - 数据分布与随机种子配置：[profiles.json](profiles.json)（`seed = 20261205`，本次基准时间锚点 `baseTimeUtc = 2026-12-05T00:00:00Z`，默认 `--base-time-utc today-utc`）

---

## 1. 测试环境与口径说明

| 项目 | 实测配置 |
|---|---|
| 后端宿主 | Maven 构建 `market-app-2.1.0-candidate.jar`（`com.yifulu.market.app.spring.MarketApplication`，`-Xmx1g`） |
| 运行参数 | `STORE_BACKEND=mysql`、`LIVE_MODE=false`、`FLYWAY_ENABLED=true`、`PORT=18086`、`DB_POOL_MIN_IDLE=1`、`--market.jobs.delay=86400000` |
| 数据库 | 本机 MySQL 8.0.31（`127.0.0.1:3306`），隔离库 `yifulu_phase0_volume_main_test`，`performance_schema = ON` |
| 数据写入路径 | Java 生成器直接复用 `MarketFlywayMigrator` + `RecordJsonCodec` + `AggregateEnvelopeCipher`（AES-256-GCM）+ `JdbcUnitOfWork` + `Repository.save`（含同步目录投影与 V7/V8 看板事实投影），**零绕过加密手写 SQL**；订单子聚合使用确定性有理步长（Bresenham）均匀分布，`Shipment` 单线程顺序批量写入保证 `updated_at_ms DESC` 跨次 100% 可复现 |
| SQL 测量探针 | `performance_schema.events_statements_summary_by_digest`，每次请求前 `TRUNCATE`、查询时强制 `WHERE SCHEMA_NAME = 'yifulu_phase0_volume_main_test'` 并校验零跨库/NULL 语句混入、非零 SQL/扫描行下界与防吞语句哨兵；未开启 `general_log`，未执行 `SET GLOBAL` |
| 统计口径 | `SQL 条数` 为剔除连接边界语句（`SET autocommit` / `SET SESSION TRANSACTION` / `COMMIT` / `ROLLBACK` / `SELECT 1` / `SELECT @@`）后的业务 SQL 数；原始 JSON 同时保留 `totalSqlCount`。只读路径预热 1 次后重复测 **5 次**（强断言业务 SQL 条数完全一致且 ≥ 1、返回体语义断言全过），写路径 `checkout.preview` 与 `order.place` 各测 **20 次** |

---

## 2. 数据档位、生成耗时与磁盘占用（含 1M 档预估与停档说明）

### 2.1 已完成档位实测规模

| 指标 | 10k 档（实测） | 100k 档（实测） | 1M 档（预估，未执行） |
|---|---:|---:|---:|
| 订单 (`TradeOrder`) | 10,000 | 100,000 | 1,000,000 |
| 支付单 (`PaymentOrder`) / 水单 (`PaymentVoucher`) | 9,500 / 500 | 95,000 / 5,000 | 950,000 / 50,000 |
| 退款单 (`RefundOrder`) / 售后 (`AfterSalesCase`) | 1,200 / 1,500 | 12,000 / 15,000 | 120,000 / 150,000 |
| 包裹 (`Shipment`) / 代发单 (`FulfillmentDispatch`) | 7,500 / 2,000 | 75,000 / 20,000 | 750,000 / 200,000 |
| 发票 (`InvoiceRequest`) / 含旧发票 (`tracksDocuments=false`) | 1,001 / 51 | 10,001 / 201 | 100,001 / 1,001 |
| 命令回执 (`CommandReceipt`) | 15,001 | 150,001 | 1,500,001 |
| 审计 (`AuditEntry`) / Outbox (`OutboxEvent`) / Session | 20,000 / 20,000 / 2,000 | 200,000 / 200,000 / 10,000 | 2,000,000 / 2,000,000 / 100,000 |
| 商家 (`Merchant`) / 供应商 (`Supplier`) | 60 / 30 | 200 / 150 | 1,000 / 500 |
| 超级商家自提点 (`PickupPoint`, `mch_mega_0001`) | 10,000（总 10,177） | **90,000**（总 90,995，复现复盘场景） | 90,000（总 94,995） |
| 商品 (`Listing` + `InventoryItem` + `Offer/Lot`) | 1,003 × 3 | 5,003 × 3 | 20,003 × 3 |
| **`aggregate_snapshot` 总聚合行数** | **105,476** | **1,013,244** | ~9,570,000 |
| 生成耗时（含加密、投影与 `Shipment` 顺序写入） | **16.68 s** | **142.89 s**（约 2.4 分钟） | 预计 ~22–30 分钟 |
| MySQL 总磁盘占用（`DATA_LENGTH + INDEX_LENGTH`） | **169.03 MiB** | **1,579.97 MiB**（1.54 GiB） | **预计 ~15.0–18.5 GiB**（含 undo/redo/临时表峰值 > 20 GiB） |

> **分表磁盘占用（100k 档实测）**：`aggregate_snapshot` 1,484.03 MiB、`dashboard_order_fact` 46.19 MiB、`dashboard_payment_fact` 40.17 MiB、`dashboard_refund_fact` 6.02 MiB、`catalog_projection` 3.30 MiB、`unique_claim` 0.19 MiB。

### 2.2 100k 档生成前估算与 1M 档停档说明

1. **100k 档生成前估算**：基于 10k 档实测（16.68s / 169 MiB，约 10.5 万聚合行），按约 9.6x 行数推算 100k 档需耗时约 3–4 分钟、占盘 1.6–2.0 GiB，远低于 D 盘可用空间（`D:\develop\mysql-8.0.31-winx64\data\` 剩余约 18.8–19.8 GiB）与 2 小时上限。实测 142.89s / 1.54 GiB，符合预期。
2. **1M 档停档决策**：按 100k 档实测（1.54 GiB / 101.3 万行）线性外推，1M 档约 957 万聚合行仅表+索引即占 **15.0–18.5 GiB**，叠加 InnoDB ibtmp/undo/redo 与 binlog 峰值将直接逼近或耗尽 D 盘剩余空间，危及同机共享 MySQL 实例；且按 100k 实测外推，`legacy_invoice_read`（150 万回执双全表扫描）单次请求需 ~80–110 秒、平台/商家看板需 ~60–80 秒。故按任务书要求停止在已完成的 **10k 与 100k 两档**，1M 档保留配置供独立大容量环境复测。

---

## 3. 全路径 10k vs 100k 基线对比表

> 标记说明：🔴 = 随数据量线性或超线性恶化的高危瓶颈路径；🟡 = 存在明显 N+1 或优化器扫描放大风险；🟢 = 近似 O(1) 受控路径。两轮从零重建 10k 档实测已确认全部 **29/29** 路径 SQL 条数 0 差异（含 `supplier_shipments_p1` 严格恒定 `82 SQL / 7,506 扫描行`）。

| 路径标识 | 10k SQL | 100k SQL (倍率) | 10k 扫描行 | 100k 扫描行 (倍率) | 10k 返回行 | 100k 返回行 | 10k p50 / p95 (ms) | 100k p50 / p95 (ms) | 100k 响应体 | 增长分级 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `me_buyer` | 194 | **617** (3.2x) | 281 | **961** (3.4x) | 218 | 758 | 119.2 / 128.2 | **211.8 / 234.1** | 214 B | 🔴 O(M+S) N+1 |
| `me_multi_merchant` | 234 | **657** (2.8x) | 311 | **991** (3.2x) | 238 | 778 | 87.7 / 89.2 | **216.6 / 308.4** | 5.7 KB | 🔴 O(M+S) N+1 |
| `me_supplier` | 194 | **617** (3.2x) | 281 | **961** (3.4x) | 218 | 758 | 85.9 / 94.0 | **174.6 / 308.5** | 334 B | 🔴 O(M+S) N+1 |
| `merchant_orders_p1` | 9 | 9 (1.0x) | 108 | 579 (5.4x) | 107 | 107 | 47.8 / 52.3 | 65.8 / 75.1 | 115 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_orders_p2` | 9 | 9 (1.0x) | 108 | 585 (5.4x) | 107 | 107 | 52.7 / 56.7 | 58.8 / 64.5 | 115 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_payments_p1` | 9 | 9 (1.0x) | 108 | 753 (7.0x) | 107 | 107 | 37.2 / 40.7 | 26.7 / 42.6 | 37.1 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_payments_p2` | 9 | 9 (1.0x) | 108 | 778 (7.2x) | 107 | 107 | 32.6 / 37.0 | 25.5 / 26.7 | 37.1 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_refunds_p1` | 9 | 9 (1.0x) | 108 | 539 (5.0x) | 107 | 107 | 16.0 / 30.6 | 17.7 / 27.0 | 38.9 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_refunds_p2` | 9 | 9 (1.0x) | 108 | 535 (5.0x) | 107 | 107 | 14.7 / 32.9 | 24.0 / 44.5 | 38.9 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_aftersales_p1` | 9 | 9 (1.0x) | 108 | 495 (4.6x) | 107 | 107 | 39.6 / 52.0 | 38.0 / 59.9 | 63.9 KB | 🟡 O(1) SQL，但索引回退 |
| `merchant_aftersales_p2` | 9 | 9 (1.0x) | 108 | 397 (3.7x) | 107 | 107 | 33.5 / 39.6 | 44.0 / 46.4 | 63.9 KB | 🟡 O(1) SQL，但索引回退 |
| `filter_payments_by_order` | 22 | **137** (6.2x) | 1,351 | **36,508** (27.0x) | 1,350 | 12,892 | 88.1 / 102.1 | **733.6 / 1,418.6** | 470 B | 🔴 O(N_merchant) 线性全扫 |
| `filter_shipments_by_order` | 18 | **100** (5.6x) | 975 | **27,128** (27.8x) | 974 | 9,141 | 108.4 / 194.4 | **1,059.6 / 1,114.3** | 627 B | 🔴 O(N_merchant) 线性全扫 |
| `filter_refunds_by_order` | 11 | **31** (2.8x) | 233 | **3,545** (15.2x) | 232 | 2,257 | 34.2 / 36.5 | **125.9 / 140.0** | 486 B | 🔴 O(N_merchant) 线性全扫 |
| `supplier_shipments_p1` | 82 | **565** (6.9x) | 7,506 | **55,906** (7.4x) | 7,506 | 55,906 | 510.2 / 529.4 | **4,293.0 / 5,959.8** | 56.0 KB | 🔴 O(N_global) 全库扫包裹 |
| `supplier_dispatches_p1` | 8 | 8 (1.0x) | 140 | 206 (1.5x) | 140 | 206 | 36.1 / 54.6 | 50.1 / 71.2 | 59.8 KB | 🟢 按 `owner_id=supplierId` 索引 |
| `dashboard_platform_7d` | 28 | **58** (2.1x) | 72,331 | **875,489** (12.1x) | 1,569 | 7,719 | 112.7 / 144.5 | **8,108.2 / 8,762.2** | 1.8 KB | 🔴 O(N) 水位线+LOB全扫 |
| `dashboard_platform_30d` | 28 | **58** (2.1x) | 91,875 | **910,175** (9.9x) | 1,592 | 7,742 | 115.4 / 130.3 | **6,221.9 / 6,942.5** | 3.1 KB | 🔴 O(N) 水位线+LOB全扫 |
| `dashboard_platform_all` | 28 | **58** (2.1x) | 96,943 | **960,483** (9.9x) | 1,652 | 7,802 | 123.1 / 136.0 | **6,421.8 / 6,747.8** | 6.3 KB | 🔴 O(N) 水位线+LOB全扫 |
| `dashboard_merchant_7d` | 23 | **34** (1.5x) | 45,705 | **469,362** (10.3x) | 595 | 2,865 | 54.4 / 64.7 | **6,430.3 / 7,625.3** | 1.4 KB | 🔴 O(N) 全局水位线+无索引扫 |
| `dashboard_merchant_30d` | 23 | **34** (1.5x) | 47,537 | **488,519** (10.3x) | 618 | 2,888 | 45.9 / 57.1 | **5,489.1 / 7,759.3** | 2.7 KB | 🔴 O(N) 全局水位线+无索引扫 |
| `dashboard_merchant_all` | 23 | **34** (1.5x) | 50,517 | **598,449** (11.8x) | 678 | 2,948 | 52.1 / 78.0 | **6,536.2 / 7,001.5** | 5.8 KB | 🔴 O(N) 全局水位线+无索引扫 |
| `supplier_reconciliation_json` | 85 | **235** (2.8x) | 1,975 | **51,979** (26.3x) | 1,107 | 9,408 | 110.2 / 115.2 | **817.5 / 882.7** | 91.4 KB | 🔴 O(S+D) 全扫包裹+N+1 |
| `catalog_search_kw_cat` | 548 | **798** (1.5x) | 1,547 | **1,974** (1.3x) | 714 | 994 | 126.5 / 150.2 | **123.4 / 178.2** | 74.8 KB | 🟡 页内 N+1（~8 SQL/项）+ LIKE 扫 |
| `catalog_detail_normal` | 13 | 13 (1.0x) | 13 | 15 (1.2x) | 13 | 15 | 7.7 / 27.2 | 6.0 / 26.0 | 2.4 KB | 🟢 O(1)（3~5 自提点） |
| `catalog_detail_mega_pickup` | 113 | **913** (8.1x) | 10,010 | **90,010** (9.0x) | 10,010 | 90,010 | 409.8 / 440.8 | **3,149.7 / 3,377.9** | **19.03 MiB** | 🔴 O(P) 9万自提点全拉+解密 |
| `legacy_invoice_read` | 1,166 | **11,561** (9.9x) | 32,010 | **320,010** (10.0x) | 32,010 | 320,010 | 1,043.0 / 1,091.2 | **8,033.9 / 9,426.6** | 1.1 KB | 🔴 O(R+I) 双全表扫描+N+1 |
| `write_checkout_preview` (20x) | 14 | 14 (1.0x) | 8 | 8 (1.0x) | 8 | 8 | 28.5 / 40.7 | 25.3 / 33.0 | 2.1 KB | 🟢 O(1) 点查+写入 |
| `write_order_place` (20x) | 29 | 29 (1.0x) | 18 | 18 (1.0x) | 16 | 16 | 31.8 / 41.4 | 30.5 / 36.5 | 1.9 KB | 🟢 O(1) 行锁+双投影更新 |

---

## 4. 线性与超线性增长路径根因与源码定位

### 4.1 历史兼容旧发票读取：`legacy_invoice_read`（100k 档 **11,561 SQL / 320,010 扫描行 / p50 8.03s**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java:74-76`
  - `market-case/src/main/java/com/yifulu/market/cases/InvoiceDocumentBindings.java:67-95`、`104-151`、`182-216`
- **根因**：当 `InvoiceRequest.tracksDocumentsFromCreation() == false` 时，`withArchivedDocuments` 全表分页扫描并解密**全部 `CommandReceipt`**（100k 档 150,001 条，751 次 SQL）；随后在 `unique_claim('taxInvoiceArchive','documents-v1')` 未建立的历史态下，`deliveredOwners` 调用 `visitLegacyDocuments`，全表扫描并解密全部 `InvoiceRequest`（10,001 条）并对每张发票的 `evidenceId` 发起 **N+1 点查**（10,007 次 `Evidence` 查询），再**第二次全表扫描全部 `CommandReceipt`**（含 `InvoiceCases.invoiceIdForOrder` 归属校验分支）。随回执与发票总数呈严格 O(R + I) 线性爆炸。

### 4.2 平台与商家经营看板：`dashboard_platform_*` / `dashboard_merchant_*`（100k 档 **47万~96万扫描行 / p50 5.49s~8.11s**）
- **源码位置**：
  - `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcDashboardProjection.java:37-57`、`382-406`、`468-529`
  - `market-case/src/main/java/com/yifulu/market/cases/DashboardQueryService.java:145-161`、`313-388`
- **根因（含 100k 档实测 `EXPLAIN` 证据）**：
  1. **V8 水位线自检退化走 `PRIMARY` 聚簇索引读取加密 LOB 页，单条 SQL 扫描 41.4 万行、耗时 4+ 秒**：对 `JdbcDashboardProjection.CONSISTENCY_WATERMARK_SQL` 在 100k 档活库采集的真实 `EXPLAIN`（见 `results-100k.json` `explainWatermark` 字段）如下：

     | 子查询 | 表名 | `type` | 实际命中索引 (`key`) | 估算扫描行 (`rows`) | `Extra` | 说明 |
     |---|---|---|---|---:|---|---|
     | `s_ord` (`TradeOrder`) | `aggregate_snapshot` | `ref` | **`PRIMARY`** | 173,460 | **`NULL`** | **未命中 `ix_type_updated` 覆盖索引，扫聚簇索引连带读加密 LOB 页** |
     | `f_ord` | `dashboard_order_fact` | `index` | `ix_dash_order_watermark` | 99,805 | `Using index` | 覆盖索引全扫 |
     | `s_pay` (`PaymentOrder`) | `aggregate_snapshot` | `ref` | **`PRIMARY`** | 188,232 | **`NULL`** | **未命中 `ix_type_updated` 覆盖索引，扫聚簇索引连带读加密 LOB 页** |
     | `f_pay` | `dashboard_payment_fact` | `index` | `ix_dash_pay_watermark` | 93,555 | `Using index` | 覆盖索引全扫 |
     | `s_ref` (`RefundOrder`) | `aggregate_snapshot` | `ref` | **`PRIMARY`** | 22,056 | **`NULL`** | **未命中 `ix_type_updated` 覆盖索引，扫聚簇索引连带读加密 LOB 页** |
     | `f_ref` | `dashboard_refund_fact` | `index` | `ix_dash_ref_watermark` | 12,142 | `Using index` | 覆盖索引全扫 |

     即使是单商家 `dashboard_merchant_7d`，也必须在每次请求前为全平台 20.7 万订单/支付/退款做一次全库水位线核对并读取大量 `aggregate_snapshot` 聚簇页。
  2. **多条聚合查询触发全表扫描（`noIdx=1, scan=1`）**：`dashboard_payment_fact` 按 `paid_day` 分组与 `dashboard_order_fact` 内连接（扫描 18.5 万行），以及商家视角按 `(merchant_id, payment_state, paid_at_ms)` 求和在 100k 档回退全表扫描 9.5 万行。
  3. **非投影维度仍全表拉取并内存汇总**：平台看板 `populatePlatformCatalogMetrics`（L343）全量拉取 `Listing`（5,003 条），商家看板 `populateMerchantInventoryMetrics`（L384）与 `populateMerchantCatalogMetrics`（L373）全量拉取该商家 `InventoryItem` 与 `Listing`。

### 4.3 超级商家商品详情（9 万自提点）：`catalog_detail_mega_pickup`（100k 档 **913 SQL / 90,010 扫描行 / 19.03 MiB / p50 3.15s**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/CatalogDetailHydrator.java:109`、`161-181`
- **根因**：`enabledPickupPoints` 按 100 条/页死循环拉取目标商家的全部 `ACTIVE` `PickupPoint`，逐条执行 AES-256-GCM 解密并全部塞进商品详情 HTTP JSON。90,000 个自提点导致 **901 次 `PickupPoint` 分页 SQL**、90,000 次解密与 **19.95 MB** 单次响应体，精准复现返工复盘中的“901 条 SQL / 几十 MB 传输”事故。

### 4.4 供应商视角包裹列表：`supplier_shipments_p1`（10k 档 **82 SQL / 7,506 行** → 100k 档 **565 SQL / 55,906 扫描行 / p50 4.29s**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java:186-192`、`218-270`
- **根因**：`listSupplierView` 查询 `shipments` 时传给 `scanFiltered` 的 `ownerId = null, merchantId = null`，直接在全平台 `Shipment` 快照上按 `updated_at_ms DESC` 每次拉 100 条、逐条 AES 解密并在内存中过滤 `fulfillmentMode == SUPPLIER_DROPSHIP && allowedSuppliers.contains(supplierId)`。在均匀时间分布与自然供应商占比（10k 档 30 供应商中占 67/7,500，100k 档 150 供应商中占 134/75,000）下，仅填满第 1 页（≤ 100 条）就必须扫描 **55,906 条跨商家包裹**（10k→100k 呈 **6.9x SQL / 7.4x 扫描行**线性随全局包裹总量与供应商数量扩张）。

### 4.5 按 `orderId` 过滤列表：`filter_{payments,shipments,refunds}_by_order`（100k 档 **31–137 SQL / 3.5k–36.5k 扫描行 / p50 0.13s–1.06s**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java:138-143`、`196-216`、`235-270`
- **根因**：`aggregate_snapshot` 无 `order_id` 索引列；`scanBatches` 循环条件为 `while (accepted.size() < 100)`，即使第 1 批命中唯一目标记录仍必须扫描并 AES 解密该商家的 **100% 全部历史支付单/包裹/退款单**（100k 档超级商家共 12,892 支付单、9,141 包裹、2,257 退款单）；叠加热点商家索引回退，实际扫描行再放大 ~2.8–3.0x。

### 4.6 供应商对账报表：`supplier_reconciliation_json`（100k 档 **235 SQL / 51,979 扫描行 / p50 817.5ms**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/SupplierReconciliationQueryService.java:153-170`、`208-250`
- **根因**：
  1. `loadDropshipShipmentsByOrder`（L208-222）未按 `supplierId` 剪枝，全量扫描该商家下全部 9,141 条 `Shipment`；
  2. `buildRows`（L241-250）对每条命中的 `FulfillmentDispatch` 逐一调用 `loadDispatchContext` 发起 **N+1 `TradeOrder` 点查**。

### 4.7 身份上下文：`GET /api/me`（100k 档仅 200 商家即 **617–657 SQL / p50 175–217ms**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/AccessPolicy.java:175-223`、`134-140`
- **根因**：`accessContext` 无论调用者角色，均全表分页拉取并解密所有 `Merchant`（200 条）和所有 `ACTIVE` `Supplier`（150 条）；且在遍历每个 `Merchant` 时调用 `merchantRoles`，内部重复执行 `user(tx, actor)` + `tx.get(Merchant.class, id)` + `activeBindings`，导致**每个商家固定 +3 条 SQL**（1,000 商家即突破 3,000 SQL）。

### 4.8 公开目录搜索：`catalog_search_kw_cat`（100k 档 **798 SQL / p50 123ms**）
- **源码位置**：
  - `market-case/src/main/java/com/yifulu/market/cases/CatalogQueryService.java:226-260`
  - `market-case/src/main/java/com/yifulu/market/cases/CatalogDetailHydrator.java:117-144`
- **根因**：`catalog_projection` 关键词走 `%keyword%` 扫表（`scan=1`），随后 `publicView` 对每条候选商品逐项执行 `Listing`、`InventoryItem`、`Offer/Lot` 等 **N+1 点查**（100 条结果触发 796 次主键点查）。

### 4.9 商家分页列表优化器索引回退观察：`merchant_{orders,payments,refunds,aftersales}_p{1,2}`
- **源码位置**：
  - `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcQueries.java:201-240`
  - `db/migration/V4__aggregate_updated_at_index.sql:28`、`58`
- **现象**：SQL 条数恒定 9 条，但 100k 档下 `rows_examined` 从 108 放大至 397–778（3.7x–7.2x）。原因是超级商家占比高，MySQL 8.0 优化器对单表大杂烩 `aggregate_snapshot` 倾向选择 `ix_type_updated` 顺扫后过滤 `merchant_id`，而非走 `ix_merchant_updated`。阶段 2 分域关系表建模时应消除 `aggregate_snapshot` 单表混存。

---

## 5. 阶段 2 重建验收对标目标

依据总体规划与本基线实测，阶段 2 后端重建后使用同一套 `verification/volume/` 工具在 **100k 档** 复测，关键指标须显著收敛：

| 路径 | 现状基线（100k 档实测） | 重建验收目标（100k 档） |
|---|---|---|
| `GET /api/me`（全角色） | 617–657 SQL / p95 234–309 ms | **≤ 5 SQL**，与平台总商家数/供应商数无关 |
| `filter_*_by_order` | 31–137 SQL / 3.5k–36.5k 扫描行 / p95 0.14–1.42 s | **≤ 3 SQL**，按 `order_id` 索引 O(1) 命中，0 次内存解密过滤 |
| `supplier_shipments_p1` | 565 SQL / 55,906 扫描行 / p95 5.96 s | **≤ 3 SQL**，按 `(supplier_id, created_at)` 索引直出 |
| `dashboard_*`（平台/商家） | 34–58 SQL / 47万–96万扫描行 / p95 6.75–8.76 s | 退役 V7/V8 水位线自检与快照扫，关系表直接 SQL 汇总，p95 < 150 ms |
| `catalog_detail_mega_pickup` | 913 SQL / 90,010 扫描行 / 19.03 MiB / p95 3.38 s | 自提点独立分页接口，商品详情不内联全量自提点，≤ 10 SQL |
| `legacy_invoice_read` | 11,561 SQL / 320,010 扫描行 / p95 9.43 s | 删除 `InvoiceDocumentBindings` 历史兼容全扫，≤ 3 SQL |
| `supplier_reconciliation_json` | 235 SQL / 51,979 扫描行 / p95 883 ms | 关系表 JOIN + 批量查询，消除 N+1 与全扫商家包裹 |
