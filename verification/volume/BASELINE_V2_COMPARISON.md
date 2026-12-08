# W6 生产规模基准对比报告：V1 (`aggregate_snapshot`) vs V2 (`STORE_BACKEND=mysql-v2`)

> **性质**：本报告记录在**同一本机 MySQL 8.0.31 实例、同一随机种子（`seed = 20261205`）、同一 10k / 100k 数据分布（[profiles.json](profiles.json)）及同一 HTTP + `performance_schema` 探针框架**下，`STORE_BACKEND=mysql`（V1 单表加密快照）与 `STORE_BACKEND=mysql-v2`（V2 61 张关系表、0 `aggregate_snapshot`、`PR-5 / P2-9A` 引擎切流后基线）的全路径实测对比。
>
> **原始测量数据（零手工篡改）**：
> - V1 基线（冻结保留，未改动）：[results-10k.json](results-10k.json) / [results-100k.json](results-100k.json)
> - V2 实测（本切片新采）：[results-v2-10k.json](results-v2-10k.json) / [results-v2-100k.json](results-v2-100k.json)

---

## 1. 测试口径与环境对比

| 项目 | V1 (`STORE_BACKEND=mysql`) | V2 (`STORE_BACKEND=mysql-v2`) |
| --- | --- | --- |
| 后端宿主 | `market-app-2.1.0-candidate.jar`（`PORT=18086`，`-Xmx1g`） | `market-app-2.1.0-candidate.jar`（`PORT=18125`，`-Xmx1g`，`classpath:db/migration-v2` 原生打包进主类路径） |
| 数据库结构 | Flyway V1–V8（10 张表，含 `aggregate_snapshot` + `catalog_projection` + `dashboard_*_fact`） | Flyway `db/migration-v2` V1–V4（**61 张业务关系表 + `flyway_schema_history`，零 `aggregate_snapshot`**） |
| 数据加密 | `AggregateEnvelopeCipher`（整包 JSON AES-256-GCM） | `FieldCipher`（PII 字段级 AES-256-GCM）+ `BlindIndexHasher`（独立 HMAC-SHA256 盲索引） |
| 数据灌入链路 | `VolumeDataGenerator` → `JdbcUnitOfWork` | `VolumeDataGenerator --store-backend mysql-v2` → `RelationalEngineFactory.createUnitOfWork`（`MyBatisRelationalUnitOfWork`） |
| 测量重复次数 | 读路径预热 1 次 + 实测 **5 次**；写路径预热 1 对 + 实测 **20 次** | 完全一致（读 **5 次**、写 **20 次**，强断言重复测量业务 SQL 条数 100% 一致且零跨库污染） |
| P99 说明 | V1 原始 JSON 仅记录 `p50 / p95 / max`（表内以 `max` 标注作上界参考） | V2 原始 JSON 完整记录 `p50 / p95 / p99 / max` |

---

## 2. 灌数耗时与磁盘占用对比（10k & 100k）

| 指标 | 10k · V1 | 10k · V2 | 10k 变化 | 100k · V1 | 100k · V2 | 100k 变化 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 业务聚合总记录数 | 105,476 | 105,476 | 持平（同分布同种子） | 1,013,244 | 1,013,244 | 持平（同分布同种子） |
| 物理表数量（含 Flyway 历史表） | 10 | 62（61 业务表，0 `aggregate_snapshot`） | 分域关系化 | 10 | 62（61 业务表，0 `aggregate_snapshot`） | 分域关系化 |
| 全量加密灌数耗时（s） | 16.68 s | 18.63 s | +11.7% | 142.89 s | **126.55 s** | **-11.4%（更快）** |
| MySQL 总磁盘占用（MiB） | 169.03 MiB | **89.86 MiB** | **-46.8%** | 1,579.97 MiB | **770.59 MiB** | **-51.2%（减半）** |

> **关键观察**：关系型 V2 在 100k 档下彻底消除整包 JSON Base64 密文膨胀与双投影冗余后，**磁盘占用直接腰斩（1.54 GiB → 770.59 MiB，-51.2%）**，且 100 万聚合行写入吞吐反超 V1 **11.4%**（126.55 s vs 142.89 s）。

---

## 3. 全路径逐项对比：10k 档（V1 vs V2）

> 延迟列格式：`P50 / P95 / P99`（V1 无单独 `P99` 字段，第三项括号内列 V1 实测 `Max`）。

| 路径标识 | V1 SQL | V2 SQL | V1 扫描行 | V2 扫描行 | V1 P50 / P95 / (Max) ms | V2 P50 / P95 / P99 ms | 评估 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `me_buyer` | 194 | 434 | 281 | 698 | 119.2 / 128.2 / (130.2) | 114.3 / 119.6 / 119.8 | 🟡 待服务层直查 `role_binding` |
| `me_multi_merchant` | 234 | 484 | 311 | 748 | 87.7 / 89.2 / (89.5) | 89.6 / 146.9 / 153.5 | 🟡 待服务层直查 `role_binding` |
| `me_supplier` | 194 | 434 | 281 | 698 | 85.9 / 94.1 / (95.0) | 69.9 / 94.6 / 97.4 | 🟡 待服务层直查 `supplier_member` |
| `merchant_orders_p1` | 9 | 211 | 108 | 2,155 | 47.8 / 52.3 / (52.6) | 88.4 / 92.7 / 93.1 | 🟡 需批量水合 + `updated_at` 索引 |
| `merchant_orders_p2` | 9 | 211 | 108 | 2,155 | 52.7 / 56.7 / (57.5) | 89.9 / 92.5 / 92.8 | 🟡 需批量水合 + `updated_at` 索引 |
| `merchant_payments_p1` | 9 | 111 | 108 | 1,556 | 37.2 / 40.7 / (41.0) | 40.0 / 50.9 / 52.8 | 🟡 需批量水合 + `updated_at` 索引 |
| `merchant_payments_p2` | 9 | 111 | 108 | 1,556 | 32.6 / 37.0 / (37.8) | 43.1 / 53.6 / 54.7 | 🟡 需批量水合 + `updated_at` 索引 |
| `merchant_refunds_p1` | 9 | 111 | 108 | 438 | 16.0 / 30.6 / (32.7) | 29.3 / 43.4 / 45.6 | 🟡 需批量水合 + `updated_at` 索引 |
| `merchant_refunds_p2` | 9 | 111 | 108 | 438 | 14.7 / 32.9 / (36.0) | 47.2 / 49.7 / 50.1 | 🟡 需批量水合 + `updated_at` 索引 |
| `merchant_aftersales_p1` | 9 | 411 | 108 | 838 | 39.6 / 52.0 / (53.4) | 85.8 / 86.7 / 86.9 | 🟡 需 4 表批量 `IN` 水合 |
| `merchant_aftersales_p2` | 9 | 411 | 108 | 838 | 33.5 / 39.6 / (39.8) | 83.5 / 88.4 / 88.7 | 🟡 需 4 表批量 `IN` 水合 |
| `filter_payments_by_order` | 22 | 1,367 | 1,351 | 21,501 | 88.1 / 102.1 / (103.2) | 327.7 / 330.3 / 330.3 | 🔴 待下推 `WHERE order_id = ?` |
| `filter_shipments_by_order` | 18 | 1,954 | 975 | 12,584 | 108.4 / 194.4 / (201.6) | 352.9 / 374.4 / 377.4 | 🔴 待下推 `WHERE order_id = ?` |
| `filter_refunds_by_order` | 11 | 238 | 233 | 1,138 | 34.2 / 36.5 / (36.9) | 48.2 / 66.5 / 67.1 | 🔴 待下推 `WHERE order_id = ?` |
| `supplier_shipments_p1` | 82 | 15,083 | 7,506 | 592,507 | 510.2 / 529.4 / (530.2) | 2,894.5 / 3,012.7 / 3,024.0 | 🔴 待下推 `supplier_id` 索引 |
| `supplier_dispatches_p1` | 8 | 276 | 140 | 409 | 36.1 / 54.6 / (55.2) | 86.2 / 99.0 / 101.2 | 🟡 需批量水合（含明细行） |
| `dashboard_platform_7d` | 28 | **20** | 72,331 | **31,961** | 112.7 / 144.5 / (149.8) | **41.3 / 58.2 / 59.8** | 🟢 **P50 快 2.7x，扫描行 -55.8%** |
| `dashboard_platform_30d` | 28 | **20** | 91,875 | **45,301** | 115.4 / 130.3 / (132.8) | **63.6 / 91.8 / 92.3** | 🟢 **P50 快 1.8x，扫描行 -50.7%** |
| `dashboard_platform_all` | 28 | **20** | 96,943 | **64,612** | 123.1 / 136.0 / (136.1) | 223.0 / 229.4 / 230.1 | 🟡 扫描行 -33.4%，全量聚合仍可加覆盖索引 |
| `dashboard_merchant_7d` | 23 | 89 | 45,705 | **5,377** | 54.4 / 64.7 / (65.5) | **45.2 / 47.0 / 47.1** | 🟢 **扫描行 -88.2%，P95 -27.5%** |
| `dashboard_merchant_30d` | 23 | 89 | 47,537 | **7,207** | 45.9 / 57.1 / (59.1) | **41.3 / 51.4 / 52.6** | 🟢 **扫描行 -84.8%，延迟更低** |
| `dashboard_merchant_all` | 23 | 89 | 50,517 | **10,189** | 52.2 / 78.0 / (83.0) | **55.7 / 63.4 / 63.6** | 🟢 **扫描行 -79.8%，P95 -18.7%** |
| `supplier_reconciliation_json` | 85 | 2,223 | 1,975 | 12,472 | 110.2 / 115.2 / (116.0) | 394.3 / 405.8 / 406.8 | 🔴 待改关系表 JOIN 批量查询 |
| `catalog_search_kw_cat` | 548 | 1,066 | 1,547 | 3,102 | 126.5 / 150.2 / (153.2) | 162.1 / 179.4 / 180.2 | 🟡 待页内批量水合 |
| `catalog_detail_normal` | 13 | 24 | 13 | 50 | 7.7 / 27.2 / (31.9) | 26.3 / 28.8 / 28.9 | 🟢 O(1) 受控 |
| `catalog_detail_mega_pickup` | 113 | 10,121 | 10,010 | 20,228 | 409.8 / 440.8 / (445.9) | 1,534.9 / 1,561.4 / 1,564.1 | 🔴 待自提点分页接口 + 批量水合 |
| `legacy_invoice_read` | 1,166 | **6** | 32,010 | **7** | 1,043.0 / 1,091.2 / (1,093.3) | **26.6 / 30.7 / 31.2** | 🟢 **SQL -99.5%，P50 快 39.3x** |
| `write_checkout_preview` (20x) | 14 | 21 | 8 | 17 | 28.5 / 40.7 / (42.5) | 31.7 / 36.9 / 38.6 | 🟢 O(1) 稳定，P95 更优 |
| `write_order_place` (20x) | 29 | 45 | 18 | 50 | 31.8 / 41.4 / (48.7) | 32.0 / 40.4 / 41.4 | 🟢 O(1) 稳定，P95 更优 |

---

## 4. 全路径逐项对比：100k 档（V1 vs V2）

| 路径标识 | V1 SQL | V2 SQL | V1 扫描行 | V2 扫描行 | V1 P50 / P95 / (Max) ms | V2 P50 / P95 / P99 ms | 评估 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `me_buyer` | 617 | 1,517 | 961 | 2,458 | 211.8 / 234.1 / (235.1) | 232.6 / 236.9 / 236.9 | 🟡 延迟接近，但仍随商家/供应商数线性增长 |
| `me_multi_merchant` | 657 | 1,567 | 991 | 2,508 | 216.6 / 308.4 / (325.7) | 226.2 / **233.8** / 234.7 | 🟡 P95 略降，但需改为索引直查 |
| `me_supplier` | 617 | 1,517 | 961 | 2,458 | 174.6 / 308.5 / (330.5) | 217.0 / **222.5** / 222.5 | 🟡 P95 更稳，但需改为索引直查 |
| `merchant_orders_p1` | 9 | 211 | 579 | 18,197 | 65.8 / 75.1 / (75.3) | 242.5 / 745.3 / 789.3 | 🟡 `updated_at` 缺复合索引 + 100x N+1 水合 |
| `merchant_orders_p2` | 9 | 211 | 585 | 18,197 | 58.8 / 64.5 / (65.2) | 156.6 / 171.0 / 173.1 | 🟡 同上（P50 157ms） |
| `merchant_payments_p1` | 9 | 111 | 753 | 13,098 | 26.7 / 42.6 / (42.9) | 72.8 / 218.3 / 239.6 | 🟡 `updated_at` 缺复合索引 + 100x N+1 水合 |
| `merchant_payments_p2` | 9 | 111 | 778 | 13,098 | 25.5 / 26.7 / (26.7) | 58.2 / 84.8 / 88.8 | 🟡 同上 |
| `merchant_refunds_p1` | 9 | 111 | 539 | 2,463 | 17.7 / 27.0 / (28.4) | 31.4 / 39.0 / 40.4 | 🟡 需批量水合 |
| `merchant_refunds_p2` | 9 | 111 | 535 | 2,463 | 24.0 / 44.5 / (44.9) | 34.4 / 53.5 / 56.9 | 🟡 需批量水合 |
| `merchant_aftersales_p1` | 9 | 411 | 495 | 3,763 | 38.1 / 59.9 / (62.1) | 83.2 / 96.4 / 98.4 | 🟡 需 4 表批量水合 |
| `merchant_aftersales_p2` | 9 | 411 | 397 | 3,763 | 44.0 / 46.4 / (46.5) | 96.2 / 109.0 / 111.6 | 🟡 需 4 表批量水合 |
| `filter_payments_by_order` | 137 | 13,024 | 36,508 | 1,687,948 | 733.6 / 1,418.6 / (1,446.2) | 6,789.5 / 7,956.7 / 8,131.8 | 🔴 **高优优化**：下推 `ix_payment_order` |
| `filter_shipments_by_order` | 100 | 18,370 | 27,128 | 867,743 | 1,059.6 / 1,114.4 / (1,117.4) | 4,853.4 / 5,020.7 / 5,023.0 | 🔴 **高优优化**：下推 `ix_shipment_order` |
| `filter_refunds_by_order` | 31 | 2,283 | 3,545 | 56,263 | 125.9 / 140.0 / (140.1) | 523.6 / 554.2 / 557.0 | 🔴 **高优优化**：下推 `ix_refund_order` |
| `supplier_shipments_p1` | 565 | 112,366 | 55,906 | 42,092,707 | 4,293.0 / 5,959.8 / (6,349.8) | 107,006.4 / 108,949.7 / 109,160.4 | 🔴 **P0 优化**：下推 `supplier_id` + 批量水合 |
| `supplier_dispatches_p1` | 8 | 408 | 206 | 641 | 50.1 / 71.2 / (76.4) | 100.8 / 121.5 / 124.6 | 🟡 需批量水合 |
| `dashboard_platform_7d` | 58 | **20** | 875,489 | **309,106** | 8,108.2 / 8,762.2 / (8,827.6) | **2,175.6 / 2,724.0 / 2,820.1** | 🟢 **P50 快 3.7x，扫描行 -64.7%** |
| `dashboard_platform_30d` | 58 | **20** | 910,175 | **441,749** | 6,221.9 / 6,942.5 / (7,064.9) | **3,338.3 / 4,126.3 / 4,233.1** | 🟢 **P50 快 1.9x，扫描行 -51.5%** |
| `dashboard_platform_all` | 58 | **20** | 960,483 | **634,252** | 6,421.8 / 6,747.8 / (6,811.5) | **4,998.3 / 5,236.0 / 5,243.0** | 🟢 **P50 快 1.3x，扫描行 -34.0%**（仍有优化空间） |
| `dashboard_merchant_7d` | 34 | 360 | 469,362 | **48,403** | 6,430.3 / 7,625.3 / (7,723.4) | **511.0 / 1,360.4 / 1,376.2** | 🟢 **P50 快 12.6x，扫描行 -89.7%** |
| `dashboard_merchant_30d` | 34 | 360 | 488,519 | **67,579** | 5,489.2 / 7,759.3 / (7,964.2) | **1,626.6 / 1,695.9 / 1,700.0** | 🟢 **P50 快 3.4x，扫描行 -86.2%** |
| `dashboard_merchant_all` | 34 | 360 | 598,449 | **94,716** | 6,536.2 / 7,001.5 / (7,058.2) | **2,108.1 / 2,468.9 / 2,538.4** | 🟢 **P50 快 3.1x，扫描行 -84.2%** |
| `supplier_reconciliation_json` | 235 | 18,908 | 51,979 | 94,218 | 817.5 / 882.7 / (896.9) | 3,160.7 / 3,263.1 / 3,280.5 | 🔴 待改关系表 JOIN + 批量加载 |
| `catalog_search_kw_cat` | 798 | 1,539 | 1,974 | 4,104 | 123.4 / 178.2 / (190.8) | 229.6 / 247.9 / 250.8 | 🟡 待页内批量水合 |
| `catalog_detail_normal` | 13 | 26 | 15 | 59 | 6.0 / 26.0 / (28.0) | 11.6 / **18.2** / 19.4 | 🟢 O(1) 稳定，P95 优于 V1 |
| `catalog_detail_mega_pickup` | 913 | 90,921 | 90,010 | 181,028 | 3,149.7 / 3,377.9 / (3,433.0) | 14,927.8 / 14,962.1 / 14,966.6 | 🔴 待自提点分页接口 + 批量水合 |
| `legacy_invoice_read` | 11,561 | **6** | 320,010 | **7** | 8,033.9 / 9,426.6 / (9,436.1) | **7.8 / 24.7 / 25.2** | 🟢 **SQL -99.95%，扫描行 -99.998%，P50 快 1,034x** |
| `write_checkout_preview` (20x) | 14 | 21 | 8 | 17 | 25.3 / 33.0 / (34.1) | 29.6 / 41.4 / 43.6 | 🟢 10k→100k 严格 O(1) 平滑 |
| `write_order_place` (20x) | 29 | 45 | 18 | 50 | 30.5 / 36.5 / (45.5) | 33.5 / 48.6 / 54.8 | 🟢 10k→100k 严格 O(1) 平滑 |

---

## 5. 诚实根因诊断与下一步优化路线（P2-9B）

本次实测真实反映了 `PR-5 (P2-9A)` **“先以零语义回归完成 38 聚合引擎切换，保持既有 `ReadRepository` 适配契约不变”** 的架构现状：

### 5.1 已兑现的重大收益
1. **彻底根除 `legacy_invoice_read` 历史全扫事故**：V2 拒绝写入 `tracksDocumentsFromCreation=false` 历史无追踪发票，票据结构化落入 `invoice_document` 子表，100k 档从 **11,561 SQL / 320,010 扫描行 / 8.03 s** 骤降至 **6 SQL / 7 扫描行 / 7.8 ms**（**1,034x 加速**）。
2. **彻底退役 V8 `aggregate_snapshot` LOB 聚簇全扫水位线**：平台看板 SQL 从 58 条降至 **20 条**、P50 快 **1.3x–3.7x**；商家看板扫描行骤降 **84%–90%**、P50 快 **3.1x–12.6x**（`dashboard_merchant_7d` 从 6.43 s 降至 0.51 s）。
3. **存储空间减半且写路径维持 O(1)**：100k 档库体积从 **1,579.97 MiB 降至 770.59 MiB（-51.2%）**，100 万聚合灌数提速 **11.4%**，`checkout.preview` 与 `order.place` 在 10k 与 100k 两档保持完全平稳的 O(1) 延迟（~30 ms）。

### 5.2 实测暴露的 4 类高价值优化空间（均已定位到 `performance_schema` 真实 Digest 与源码行）

| 优先级 | 根因定位 | 受影响路径（100k 实测） | 修复方案（建议纳入后续 `P2-9B` 专项切片） |
| --- | --- | --- | --- |
| **P0** | **`market-case` 尚未将 `order_id` / `supplier_id` 条件与排序下推至关系表专用索引**，仍走通用 `ReadRepository.queryNewestPage` 全扫后内存过滤；且 `shipment` / `trade_order` / `payment_order` 缺 `(updated_at DESC, id)` / `(merchant_id, updated_at DESC, id)` 复合索引，导致翻页反复全扫排序（`supplier_shipments_p1` 558 轮翻页扫描 **4,190 万行 / 82 s DB 耗时**） | `supplier_shipments_p1`（107 s）、`filter_{payments,shipments,refunds}_by_order`（0.52–6.79 s）、`merchant_{orders,payments}_p{1,2}` | 1) `ResourceQueryService` 对 `orderId` 直调 V2 `findByOrderId`（复用已有 `ix_payment_order` / `ix_shipment_order` / `ix_refund_order`），降至 **≤ 3 SQL / < 10 ms**；2) 供应商包裹直查 `shipment(supplier_id, updated_at DESC, id)`；3) 新增 V5 迁移补齐 `(merchant_id, updated_at DESC, id)` 复合索引 |
| **P0** | **`MyBatisRelationalRepository.hydrateOrderedList()` 逐条 `router.findById` 产生页内 N+1**（100 条订单触发 100 次主表 + 100 次子表点查；90,000 自提点触发 90,000 次 `pickup_point` 主键点查） | 全部列表页、`catalog_detail_mega_pickup`（90,921 SQL / 14.9 s）、`supplier_reconciliation_json`（18,908 SQL / 3.16 s）、`catalog_search_kw_cat`（1,539 SQL） | 在 `RelationalAggregateRouter` / 各域仓储提供 `findAllByIds(Collection<String>)` 批量 `WHERE id IN (...)`（主表 + 子表最多 2–4 SQL/页），直接把每页 SQL 从 111–411 条压至 **2–5 条** |
| **P1** | **`CatalogDetailHydrator.enabledPickupPoints` 仍在详情接口内联拉取全部 90,000 个自提点**（19.03 MiB 单次响应体） | `catalog_detail_mega_pickup`（14.9 s / 19.03 MiB） | 改为独立分页自提点接口（前后端协同迭代），商品详情默认仅返回前 N 条或计数 |
| **P1** | **`AccessPolicy.accessContext` 仍遍历全部商家/供应商**（触发 400 次 `merchant` + 400 次 `merchant_category` + 207 次 `user_account` 点查）与 **`dashboard_platform_*` 全表聚合 + `dashboard_merchant_*` 360 次商品/库存水合** | `me_*`（1,517–1,567 SQL / 217–233 ms）、`dashboard_platform_*`（2.2–5.0 s）、`dashboard_merchant_*`（0.51–2.11 s） | 1) `AccessPolicy` 直查 `role_binding(user_id)`、`merchant(owner_id)`、`supplier_member(user_id)`，压至 **≤ 5 SQL**；2) 看板聚合 SQL 补充 `(state, created_at)` / `(payment_state, paid_at)` 覆盖索引，商家看板商品/库存计数改用关系表 `COUNT(*)` 聚合 |
