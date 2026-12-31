package com.yifulu.market.domain.shared;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** 只读仓储能力；查询代码不得依赖写方法或唯一认领。 */
public interface ReadRepository {
    record DailyPaidTotal(long paidOrders, long paidGmvCents) {}

    record TradeDashboardSummary(
            long ordersCreated,
            Map<String, Long> ordersByState,
            long pendingShipments,
            long paidOrders,
            long paidGmvCents,
            long confirmedPaymentCents,
            Map<String, DailyPaidTotal> paidByDay,
            long refundedCents,
            long netPaidCents) {}

    record CatalogDashboardSummary(
            long pendingClearance,
            long publishedClearance,
            long suspendedClearance,
            long pendingWholesale,
            long publishedWholesale,
            long suspendedWholesale,
            Long lowStockWholesale,
            Long lowStockClearance,
            Map<String, Long> publishedClearanceByCategory,
            Map<String, Long> publishedWholesaleByCategory) {
        public CatalogDashboardSummary {
            publishedClearanceByCategory = publishedClearanceByCategory == null
                    ? Map.of()
                    : Map.copyOf(publishedClearanceByCategory);
            publishedWholesaleByCategory = publishedWholesaleByCategory == null
                    ? Map.of()
                    : Map.copyOf(publishedWholesaleByCategory);
        }

        public Long lowStockItems() {
            if (lowStockWholesale == null && lowStockClearance == null) {
                return null;
            }
            return Math.addExact(
                    lowStockWholesale == null ? 0L : lowStockWholesale,
                    lowStockClearance == null ? 0L : lowStockClearance);
        }
    }

    record BuyerDashboardSummary(
            long ordersCreated,
            Map<String, Long> ordersByState,
            long pendingQuotes,
            long pendingAppointments,
            long pendingAfterSales,
            long pendingPay,
            long pendingReceive,
            long pendingPickup,
            long invoiceCount) {}

    record PlatformInvoiceQueueSummary(long pendingInvoices, long pendingRedFlushVerifications) {}
    <T extends Aggregate> Optional<T> find(Class<T> type, String id);

    default <T extends Aggregate> T get(Class<T> type, String id) {
        return find(type, id).orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
    }

    default <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
        if (ids == null || ids.isEmpty())
            return Map.of();
        var out = new LinkedHashMap<String, T>();
        for (String id : ids) {
            if (id != null && !id.isBlank() && !out.containsKey(id))
                find(type, id).ifPresent(val -> out.put(id, val));
        }
        return Collections.unmodifiableMap(out);
    }

    /** Counts only rows belonging to the distinct merchants on the authorized page. */
    default <T extends Aggregate> Map<String, Long> countByMerchant(Class<T> type, Set<String> merchantIds,
            String state) {
        Objects.requireNonNull(state);
        var counts = new HashMap<String, Long>();
        for (String merchant : merchantIds) {
            Objects.requireNonNull(merchant);
            String cursor = null;
            long count = 0;
            do {
                var rows = query(type, new Repository.Query(null, merchant, state, cursor, 100));
                count += rows.size();
                cursor = rows.size() == 100 ? rows.get(99).id() : null;
            } while (cursor != null);
            if (count != 0)
                counts.put(merchant, count);
        }
        return Map.copyOf(counts);
    }

    /** Counts rows grouped by aggregate_state within an optional merchant scope without decoding payloads. */
    default <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
        var counts = new HashMap<String, Long>();
        String cursor = null;
        do {
            var rows = query(type, new Repository.Query(null, merchantId, null, cursor, 200));
            for (var row : rows)
                counts.merge(row.state(), 1L, Long::sum);
            cursor = rows.size() == 200 ? rows.get(rows.size() - 1).id() : null;
        } while (cursor != null);
        return Map.copyOf(counts);
    }

    /** Counts rows grouped by explicit active state whitelist within an optional merchant scope. */
    default <T extends Aggregate> Map<String, Long> countByStates(
            Class<T> type, String merchantId, Set<String> states) {
        if (states == null || states.isEmpty()) {
            return Map.of();
        }
        var all = countByState(type, merchantId);
        var filtered = new HashMap<String, Long>(states.size());
        for (String state : states) {
            Long count = all.get(state);
            if (count != null && count > 0L) {
                filtered.put(state, count);
            }
        }
        return Map.copyOf(filtered);
    }

    /** 平台自营开票与红冲待核验队列 SQL 聚合（排除商家直开，下推 RED_FLUSHED 未核验判断）。 */
    default Optional<PlatformInvoiceQueueSummary> summarizePlatformInvoiceQueues() {
        return Optional.empty();
    }

    /** 平台对账未解决差异域数量 SQL 聚合（按账单作用域分组比较最新 MISMATCH_DETECTED 与 MATCHED 时间）。 */
    default Optional<Long> countUnresolvedReconciliationMismatches() {
        return Optional.empty();
    }

    record NewestEntry<T extends Aggregate>(T item, long updatedAtMs, String cursor) {
        public NewestEntry(T item, long updatedAtMs) {
            this(item, updatedAtMs, updatedAtMs + ":" + item.id());
        }
    }

    record NewestPage<T extends Aggregate>(List<NewestEntry<T>> entries, String nextCursor) {
        public List<T> items() {
            return entries.stream().map(NewestEntry::item).toList();
        }
    }

    record CompositeCursor(long updatedAtMs, String aggregateId) {
        public static Optional<CompositeCursor> tryParse(String afterId) {
            if (afterId == null)
                return Optional.empty();
            int idx = afterId.indexOf(':');
            if (idx <= 0 || idx + 1 >= afterId.length())
                return Optional.empty();
            for (int i = 0; i < idx; i++) {
                char ch = afterId.charAt(i);
                if (ch < '0' || ch > '9')
                    return Optional.empty();
            }
            try {
                long ts = Long.parseLong(afterId.substring(0, idx));
                return Optional.of(new CompositeCursor(ts, afterId.substring(idx + 1)));
            } catch (NumberFormatException ex) {
                return Optional.empty();
            }
        }
    }

    <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query);

    default <T extends Aggregate> List<T> queryNewest(Class<T> type, Repository.Query query) {
        return query(type, query);
    }

    default <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Repository.Query query) {
        var items = queryNewest(type, query);
        var entries = items.stream().map(item -> new NewestEntry<>(item, 0L, item.id())).toList();
        String next = items.size() < query.limit() || entries.isEmpty()
                ? null
                : entries.get(entries.size() - 1).cursor();
        return new NewestPage<>(entries, next);
    }

    /** 按规范化登录名点查用户 ID（命中 uk_user_account_login）。 */
    default Optional<String> findUserIdByLogin(String normalizedLogin) {
        return Optional.empty();
    }

    /** 按微信 OpenID 点查用户 ID（命中 uk_user_account_open_id）。 */
    default Optional<String> findUserIdByOpenId(String openId) {
        return Optional.empty();
    }

    /** 按绑定手机号点查用户 ID（命中 uk_user_account_phone_bidx）。 */
    default Optional<String> findUserIdByPhone(String phone) {
        return Optional.empty();
    }

    /** 按微信商户支付单号点查支付单 ID（命中 uk_payment_wx_out_trade_no）。 */
    default Optional<String> findPaymentOrderIdByWxOutTradeNo(String outTradeNo) {
        return Optional.empty();
    }

    /** 按支付渠道外部流水唯一键点查支付单 ID（命中 uk_payment_provider_claim）。 */
    default Optional<String> findPaymentOrderIdByProviderClaimKey(String providerClaimKey) {
        return Optional.empty();
    }

    /** 按微信商户退款单号点查退款单 ID（命中 uk_refund_wx_out_refund_no）。 */
    default Optional<String> findRefundOrderIdByWxOutRefundNo(String outRefundNo) {
        return Optional.empty();
    }

    /** 按退款渠道外部流水唯一键点查退款单 ID（命中 uk_refund_provider_claim）。 */
    default Optional<String> findRefundOrderIdByProviderClaimKey(String providerClaimKey) {
        return Optional.empty();
    }

    /** 按订单与代发供应商复合唯一键点查派单 ID（命中 uk_dispatch_order_supplier）。 */
    default Optional<String> findDispatchIdByOrderAndSupplier(String orderId, String supplierId) {
        return Optional.empty();
    }

    /** 按电子发票号码点查关联开票申请 ID（命中 uk_invoice_doc_no）。 */
    default Optional<String> findInvoiceRequestIdByDocumentNo(String documentNo) {
        return Optional.empty();
    }

    /** 按发票 PDF 附件 ID 与 SHA-256 摘要点查关联开票申请 ID（命中 uk_invoice_doc_evidence / uk_invoice_doc_sha256）。 */
    default Optional<String> findInvoiceRequestIdByDocumentEvidence(String evidenceId, String fileSha256) {
        return Optional.empty();
    }

    /** 按商家 ID、READY 状态与自提码 SHA-256 摘要 O(1) 点查待核销自提单（命中 ix_shipment_merchant_pickup）。 */
    default Optional<Shipment> findReadyPickupByCodeHash(String merchantId, String pickupCodeHash) {
        return Optional.empty();
    }

    /**
     * 经营看板交易与财务窗口汇总（由关系型无 PII 投影表提供 SQL 下推；无投影实现时返回 empty 回退快照扫描）。
     */
    default Optional<TradeDashboardSummary> summarizeTradeDashboard(
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance) {
        return Optional.empty();
    }

    /**
     * 经营看板商品目录与商家低库存无 PII 投影汇总（无投影或状态计数失配时返回 empty 回退快照扫描）。
     */
    default Optional<CatalogDashboardSummary> summarizeCatalogDashboard(String merchantId, Instant activeAt) {
        return Optional.empty();
    }

    /**
     * 买家个人中心看板汇总投影（命中买家外键覆盖/二级索引单次聚合统计订单、待处理清仓议价、预约看货与进行中售后；无投影实现时返回 empty）。
     */
    default Optional<BuyerDashboardSummary> summarizeBuyerDashboard(
            String buyerId,
            Instant windowStart,
            Instant activeAt) {
        return Optional.empty();
    }

    /** 按订单 ID 集合批量读取买家关联发运单（命中 ix_shipment_order_id，零 N+1）。 */
    default List<Shipment> findShipmentsByOrderIds(String ownerId, Collection<String> orderIds) {
        return List.of();
    }

    /** 按订单 ID 集合批量读取买家关联支付单（命中 ix_payment_order_order_id，零 N+1）。 */
    default List<PaymentOrder> findPaymentOrdersByOrderIds(String ownerId, Collection<String> orderIds) {
        return List.of();
    }

    /** 按支付单 ID 集合批量读取买家关联转账水单（命中 ix_payment_voucher_payment，零 N+1）。 */
    default List<PaymentVoucher> findPaymentVouchersByPaymentIds(String ownerId, Collection<String> paymentIds) {
        return List.of();
    }

    /** 按订单 ID 集合批量读取买家关联开票申请（命中 uk_invoice_request_order，零 N+1）。 */
    default List<InvoiceRequest> findInvoiceRequestsByOrderIds(String ownerId, Collection<String> orderIds) {
        return List.of();
    }

    /**
     * 窗口对账成功收款单候选 ID 集合（由看板支付事实覆盖索引提供区间预筛；无投影或漂移时返回 empty 回退全量扫描）。
     */
    default Optional<List<String>> findSucceededPaymentIdsInWindow(
            String merchantId,
            Instant periodStart,
            Instant periodEnd) {
        return Optional.empty();
    }

    /**
     * 窗口对账成功退款单候选 ID 集合（含窗口内生效退款及未结异常订单在期末前的迟到款冲正退款；漂移时返回 empty 回退）。
     */
    default Optional<List<String>> findSucceededRefundIdsForReconciliation(
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            Set<String> exceptionOrderIds) {
        return Optional.empty();
    }

    /**
     * 窗口对账轻量零 PII 投影：按订单主键集合直查处于 PAYMENT_EXCEPTION（历史模式含 REFUNDED_EXCEPTION）的订单 ID。
     */
    default Optional<Set<String>> findExceptionalOrderIds(Collection<String> orderIds, boolean historical) {
        return Optional.empty();
    }

    /**
     * 供应商代发对账时间窗下推：按可选商家/供应商与创建时间半开区间 {@code [from, to)} 直查代发派单聚合。
     */
    default Optional<List<FulfillmentDispatch>> findDispatchesInWindow(
            String merchantId, String supplierId, Instant from, Instant to) {
        return Optional.empty();
    }

    /**
     * 按用户 ID 索引直查活跃（ACTIVE）供应商 ID 集合（无索引实现时返回 empty 回退扫描）。
     */
    default Optional<Set<String>> findActiveSupplierIdsByUser(String userId) {
        return Optional.empty();
    }

    /**
     * 按关联订单 ID 下推筛选并按最新时间倒序游标分页（无索引实现时返回 empty 回退通用扫描）。
     */
    default <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageByOrderId(
            Class<T> type,
            String orderId,
            Repository.Query query) {
        return Optional.empty();
    }

    /**
     * 按代发供应商集合下推分页查询代发包裹或代发派单（命中供应商索引；无索引实现时返回 empty 回退扫描）。
     */
    default <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageBySuppliers(
            Class<T> type,
            Set<String> supplierIds,
            String orderId,
            String state,
            String afterId,
            int limit) {
        return Optional.empty();
    }

    /**
     * 按关联订单 ID 集合批量下推查询代发包裹等关联聚合（按主键升序；无索引实现时返回 empty 回退扫描）。
     */
    default <T extends Aggregate> Optional<List<T>> findDropshipByOrderIds(
            Class<T> type,
            String merchantId,
            Collection<String> orderIds) {
        return Optional.empty();
    }

    /**
     * 商家经营看板：统计当前仍可响应的待处理清仓议价单数（无索引实现时返回 empty 回退聚合扫描）。
     */
    default Optional<Long> countActionablePendingQuotes(String merchantId, Instant activeAt) {
        return Optional.empty();
    }

    /**
     * 商家经营看板：统计当前仍可接待的待处理清仓看货预约单数（排除已过预约时间、批次不可售/已过期或无库存的失效预约）。
     */
    default Optional<Long> countActionablePendingAppointments(String merchantId, Instant activeAt) {
        return Optional.empty();
    }

    /**
     * P1-5：按订单状态与过期时间索引直查已到期交易订单主键（严格 {@code expires_at < now}，命中 {@code ix_trade_order_state_expires}）。
     */
    default List<String> findDueTradeOrderIds(String state, Instant now, int limit) {
        return findDueTradeOrderIds(state, now, null, null, limit);
    }

    default List<String> findDueTradeOrderIds(String state, Instant now, Instant afterTime, String afterId, int limit) {
        return List.of();
    }

    default List<String> findDueAfterSalesCaseIds(String state, Instant now, int limit) {
        return findDueAfterSalesCaseIds(state, now, null, null, limit);
    }

    default List<String> findDueAfterSalesCaseIds(
            String state, Instant now, Instant afterTime, String afterId, int limit) {
        return List.of();
    }

    default List<String> findDueExpressAutoConfirmShipmentIds(String state, Instant shippedBefore, int limit) {
        return findDueExpressAutoConfirmShipmentIds(state, shippedBefore, null, null, limit);
    }

    default List<String> findDueExpressAutoConfirmShipmentIds(
            String state, Instant shippedBefore, Instant afterTime, String afterId, int limit) {
        return List.of();
    }

    default List<String> findDueReadyPickupShipmentIds(Instant now, int limit) {
        return findDueReadyPickupShipmentIds(now, null, null, limit);
    }

    default List<String> findDueReadyPickupShipmentIds(Instant now, Instant afterTime, String afterId, int limit) {
        return List.of();
    }

    /**
     * P1-5：按同步状态与下次调度时间索引直查已到期微信发货同步任务主键（命中 {@code ix_wx_ship_sync_poll}）。
     */
    default List<String> findDueWechatShippingSyncIds(String state, Instant now, int limit) {
        return findDueWechatShippingSyncIds(state, now, null, null, limit);
    }

    default List<String> findDueWechatShippingSyncIds(
            String state, Instant now, Instant afterTime, String afterId, int limit) {
        return List.of();
    }

    /**
     * P1-5：按支付渠道与状态复合索引直查支付单主键（限定微信渠道补偿，严禁扫描银行转账单；命中 {@code ix_payment_order_channel_state_id}）。
     */
    default List<String> findPaymentOrderIdsByChannelAndState(
            String channel, String state, String afterId, int limit) {
        return List.of();
    }

    /**
     * P1-5：按退款状态联合支付渠道索引直查退款单主键（限定微信渠道补偿，严禁扫描银行退款单；命中 {@code ix_refund_order_state_id_payment}）。
     */
    default List<String> findRefundOrderIdsByPaymentChannelAndState(
            String channel, String state, String afterId, int limit) {
        return List.of();
    }

    /**
     * P1-5：单条 SQL {@code JOIN COUNT(*)} 统计指定渠道与状态的退款单数量（根治 {@code countAbnormal()} N+1）。
     */
    default int countRefundOrdersByPaymentChannelAndState(String channel, String state) {
        return 0;
    }

    /** 按买家与结算试算 ID 唯一键查重（命中 {@code uk_trade_order_owner_preview}，防换幂等键重复锁库）。 */
    default Optional<String> findOrderIdByOwnerAndPreviewId(String ownerId, String previewId) {
        return Optional.empty();
    }

    /** 按 11 位收货手机号盲索引直查交易订单（命中 {@code ix_trade_order_phone_bidx}）。 */
    default List<com.yifulu.market.domain.trade.model.aggregate.TradeOrder> findOrdersByReceiverPhone(
            String normalizedPhone, int limit) {
        return List.of();
    }

    /** 检查商品是否存在任意历史交易订单行（命中 {@code ix_order_line_listing}，供 0 成交废品归档使用）。 */
    default boolean hasAnyOrderForListing(String listingId) {
        return false;
    }

    /**
     * 按商家 ID 与归一化大写 SKU 集合批量查询已存在的批发 SKU（命中 {@code uk_wholesale_merchant_sku} 覆盖索引）。
     */
    default Set<String> findExistingNormalizedWholesaleSkus(String merchantId, Collection<String> normalizedSkus) {
        if (merchantId == null || merchantId.isBlank() || normalizedSkus == null || normalizedSkus.isEmpty()) {
            return Set.of();
        }
        var requested = new HashSet<String>(normalizedSkus.size());
        for (String code : normalizedSkus) {
            if (code != null && !code.isBlank()) {
                requested.add(code.strip().toUpperCase(Locale.ROOT));
            }
        }
        if (requested.isEmpty()) {
            return Set.of();
        }
        var existing = new HashSet<String>();
        String cursor = null;
        while (true) {
            List<WholesaleOffer> page = query(
                    WholesaleOffer.class, new Repository.Query(null, merchantId, null, cursor, 500));
            for (WholesaleOffer offer : page) {
                String normalized = offer.skuCode().strip().toUpperCase(Locale.ROOT);
                if (requested.contains(normalized)) {
                    existing.add(normalized);
                }
            }
            if (existing.size() == requested.size() || page.size() < 500) {
                break;
            }
            String nextCursor = page.get(page.size() - 1).id();
            if (nextCursor.equals(cursor)) {
                break;
            }
            cursor = nextCursor;
        }
        return Set.copyOf(existing);
    }

    record FrequentPurchaseListingSummary(
            String listingId,
            String scene,
            int orderCount,
            int totalPurchasedQty,
            long lastUnitPriceCents,
            int lastPurchasedQty,
            Instant lastPurchasedAt,
            String lastMerchantId,
            String lastTitle) {}

    record FrequentPurchasePageSummary(
            List<FrequentPurchaseListingSummary> items,
            int totalCount) {}

    /**
     * 买家常购清单零 PII SQL 聚合下推（直接筛选 owner_id + payment_state='PAID' 聚合频次/最近下单时间/最新成交价；
     * 无关系型投影实现时返回 empty 回退内存分页聚合）。
     */
    default Optional<FrequentPurchasePageSummary> summarizeFrequentPurchases(
            String buyerUserId, String sceneOrNull, int limit) {
        return Optional.empty();
    }

    /**
     * 按商家 ID 与归一化大写资产编号集合批量查询已存在的清仓物理资产编号（命中 {@code uk_clearance_asset_merchant_ref} 覆盖索引）。
     */
    default Set<String> findExistingNormalizedClearanceAssetRefs(
            String merchantId, Collection<String> normalizedAssetRefs) {
        if (merchantId == null
                || merchantId.isBlank()
                || normalizedAssetRefs == null
                || normalizedAssetRefs.isEmpty()) {
            return Set.of();
        }
        var requested = new HashSet<String>(normalizedAssetRefs.size());
        for (String ref : normalizedAssetRefs) {
            if (ref != null && !ref.isBlank()) {
                requested.add(ref.strip().toUpperCase(Locale.ROOT));
            }
        }
        if (requested.isEmpty()) {
            return Set.of();
        }
        var existing = new HashSet<String>();
        String cursor = null;
        while (true) {
            List<ClearanceLot> page = query(
                    ClearanceLot.class, new Repository.Query(null, merchantId, null, cursor, 500));
            for (ClearanceLot lot : page) {
                for (ClearanceLot.AssetLine asset : lot.assets()) {
                    String normalized = asset.assetRef().strip().toUpperCase(Locale.ROOT);
                    if (requested.contains(normalized)) {
                        existing.add(normalized);
                    }
                }
            }
            if (existing.size() == requested.size() || page.size() < 500) {
                break;
            }
            String nextCursor = page.get(page.size() - 1).id();
            if (nextCursor.equals(cursor)) {
                break;
            }
            cursor = nextCursor;
        }
        return Set.copyOf(existing);
    }
}
