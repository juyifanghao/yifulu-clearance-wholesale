package com.yifulu.market.cases.catalog;

import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;

/**
 * 公开目录只读缓存命名空间常量、查询键规范化与标准 Spring {@link CacheManager} 提交后失效辅助。
 *
 * <p>仅依赖 Spring Cache 抽象，不耦合具体 Redis/Redisson 实现；底层由 {@code RedissonSpringCacheManager}
 * 基于独立有界 {@code RMapCache} 实现 O(1) 单键驱逐与整区清空（无 {@code KEYS}/{@code SCAN}）。
 */
public final class MarketCacheNames {
    public static final String CATEGORIES = "categories";
    public static final String SHOP = "shop";
    public static final String CATALOG_DETAIL = "catalogDetail";
    public static final String CATALOG_LIST = "catalogList";
    public static final String PORTAL_HOME = "portalHome";

    private MarketCacheNames() {
    }

    public static String portalHomeKey(Settings settings) {
        if (settings == null) {
            return "default";
        }
        return (settings.liveMode() ? "live" : "nonlive")
                + "|" + String.join(",", settings.enabledSceneNames())
                + "|" + String.join(",", settings.allowedSellerTypeNames());
    }

    public static String categoriesKey(String scene) {
        return (scene == null || scene.isBlank()) ? "ALL" : scene.strip().toUpperCase(Locale.ROOT);
    }

    public static String catalogListKey(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String merchant,
            String cursor,
            String sortBy,
            Boolean inStockOnly,
            Boolean singleUnitOnly,
            Boolean sampleOnly,
            Boolean mixedBatchOnly,
            Boolean inspectionOnly) {
        String normalizedSort = norm(sortBy).toUpperCase(Locale.ROOT);
        if (normalizedSort.isEmpty()) {
            normalizedSort = "DEFAULT";
        }
        String canonical = String.join(
                "\u001f",
                norm(scene).toUpperCase(Locale.ROOT),
                norm(category),
                norm(saleMode).toUpperCase(Locale.ROOT),
                norm(spuId),
                norm(merchant),
                norm(cursor),
                normalizedSort,
                Boolean.toString(Boolean.TRUE.equals(inStockOnly)),
                Boolean.toString(Boolean.TRUE.equals(singleUnitOnly)),
                Boolean.toString(Boolean.TRUE.equals(sampleOnly)),
                Boolean.toString(Boolean.TRUE.equals(mixedBatchOnly)),
                Boolean.toString(Boolean.TRUE.equals(inspectionOnly)));
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static final int MAX_TARGETED_SIBLING_EVICTIONS = 100;

    /**
     * 写命令事务内推导出的精准缓存驱逐提示：避免普通下单/调库存无差别清空整区 {@code CATALOG_DETAIL} 与 {@code CATALOG_LIST}。
     */
    public record CatalogEvictionHint(
            Set<String> listingIds,
            boolean evictCatalogList,
            boolean evictPortalHome,
            boolean clearAllCatalogDetails) {
        public CatalogEvictionHint {
            listingIds = listingIds == null ? Set.of() : Set.copyOf(listingIds);
        }

        public static CatalogEvictionHint none() {
            return new CatalogEvictionHint(Set.of(), false, false, false);
        }

        public static CatalogEvictionHint detailOnly(Collection<String> listingIds) {
            return new CatalogEvictionHint(normalizeIds(listingIds), false, false, false);
        }

        public static CatalogEvictionHint detailAndLists(Collection<String> listingIds) {
            return new CatalogEvictionHint(normalizeIds(listingIds), true, true, false);
        }

        public static CatalogEvictionHint fullProjections() {
            return new CatalogEvictionHint(Set.of(), true, true, true);
        }

        private static Set<String> normalizeIds(Collection<String> ids) {
            if (ids == null || ids.isEmpty()) {
                return Set.of();
            }
            var normalized = new LinkedHashSet<String>();
            for (String id : ids) {
                if (id != null && !id.isBlank()) {
                    normalized.add(id.strip());
                }
            }
            return normalized;
        }
    }

    /** 判断指定命令是否需要参与目录/店铺/首页缓存驱逐（用于跳过无关写命令的提示解析开销）。 */
    public static boolean needsCatalogEviction(String commandAction) {
        if (commandAction == null || commandAction.isBlank()) {
            return false;
        }
        Optional<CommandId> resolved = CommandId.findByReceiptAction(commandAction);
        if (resolved.isEmpty()) {
            return false;
        }
        return switch (resolved.get()) {
            case CATEGORY_SAVE,
                    MERCHANT_REVIEW,
                    MERCHANT_SELLER_TYPE,
                    MERCHANT_SUSPEND,
                    MERCHANT_RESTORE,
                    MERCHANT_STOREFRONT,
                    MERCHANT_FREIGHT_POLICY,
                    MERCHANT_TAX_POLICY,
                    MERCHANT_PICKUP_POINT_CREATE,
                    MERCHANT_PICKUP_POINT_UPDATE,
                    CLEARANCE_CREATE,
                    CLEARANCE_REVISE,
                    WHOLESALE_CREATE,
                    WHOLESALE_REVISE,
                    WHOLESALE_REPRICE,
                    WHOLESALE_MIXED,
                    LISTING_REVIEW,
                    LISTING_RESUBMIT,
                    LISTING_SUSPEND,
                    LISTING_ARCHIVE,
                    LISTING_BATCH_IMPORT,
                    INVENTORY_ADJUST,
                    SUPPLIER_SET_STATE,
                    ORDER_PLACE,
                    ORDER_CANCEL,
                    ORDER_CONFIRM_FREIGHT,
                    PAYMENT_TEST_CONFIRM,
                    PAYMENT_VERIFY_BANK,
                    PAYMENT_CLAIM_BANK,
                    PAYMENT_CLOSE_UNPAID,
                    REFUND_CONFIRM,
                    WECHAT_REFUND_ABNORMAL_RESOLVE ->
                true;
            default -> false;
        };
    }

    /**
     * 在写命令事务提交前，基于事务内最新数据与命令返回聚合解析精准驱逐范围（Fail-Open：任何异常返回 {@code null} 走保守兜底）。
     */
    public static CatalogEvictionHint resolveEvictionHint(
            ReadRepository tx,
            String commandAction,
            Object result,
            Object payload,
            String targetId,
            Instant now) {
        if (tx == null || commandAction == null || commandAction.isBlank()) {
            return null;
        }
        Optional<CommandId> resolved = CommandId.findByReceiptAction(commandAction);
        if (resolved.isEmpty()) {
            return CatalogEvictionHint.none();
        }
        try {
            return switch (resolved.get()) {
                case CATEGORY_SAVE,
                        MERCHANT_REVIEW,
                        MERCHANT_SELLER_TYPE,
                        MERCHANT_SUSPEND,
                        MERCHANT_RESTORE,
                        MERCHANT_STOREFRONT,
                        MERCHANT_FREIGHT_POLICY,
                        MERCHANT_TAX_POLICY,
                        MERCHANT_PICKUP_POINT_CREATE,
                        MERCHANT_PICKUP_POINT_UPDATE,
                        SUPPLIER_SET_STATE,
                        WHOLESALE_MIXED,
                        LISTING_BATCH_IMPORT ->
                    CatalogEvictionHint.fullProjections();
                case CLEARANCE_CREATE -> {
                    if (result instanceof ClearanceLot lot) {
                        yield lot.isPublished()
                                ? CatalogEvictionHint.detailAndLists(List.of(lot.id()))
                                : CatalogEvictionHint.none();
                    }
                    yield targetId != null && !targetId.isBlank()
                            ? CatalogEvictionHint.detailAndLists(List.of(targetId))
                            : CatalogEvictionHint.fullProjections();
                }
                case CLEARANCE_REVISE -> targetId != null && !targetId.isBlank()
                        ? CatalogEvictionHint.detailAndLists(List.of(targetId))
                        : CatalogEvictionHint.fullProjections();
                case WHOLESALE_CREATE -> {
                    if (result instanceof WholesaleOffer offer) {
                        yield offer.isPublished()
                                ? resolveWholesaleOfferHint(tx, offer, true, now)
                                : CatalogEvictionHint.none();
                    }
                    yield CatalogEvictionHint.fullProjections();
                }
                case WHOLESALE_REVISE, WHOLESALE_REPRICE -> {
                    if (result instanceof WholesaleOffer offer) {
                        yield resolveWholesaleOfferHint(tx, offer, true, now);
                    }
                    yield CatalogEvictionHint.fullProjections();
                }
                case LISTING_REVIEW, LISTING_SUSPEND, LISTING_ARCHIVE -> {
                    if (result instanceof Listing listing) {
                        yield resolveListingHint(tx, listing, true, now);
                    }
                    yield CatalogEvictionHint.fullProjections();
                }
                case LISTING_RESUBMIT -> {
                    if (result instanceof Listing listing) {
                        yield resolveListingHint(tx, listing, false, now);
                    }
                    yield CatalogEvictionHint.none();
                }
                case INVENTORY_ADJUST -> {
                    if (result instanceof InventoryItem after) {
                        Integer delta = extractStockDelta(payload);
                        yield resolveInventoryAdjustHint(tx, after, delta, now);
                    }
                    yield null;
                }
                case ORDER_PLACE -> {
                    if (result instanceof TradeOrder order) {
                        yield resolveOrderStockHint(tx, order, true, now);
                    }
                    yield null;
                }
                case ORDER_CANCEL -> {
                    if (result instanceof TradeOrder order) {
                        if (order.stateEnum() != TradeOrderState.CANCELLED) {
                            yield CatalogEvictionHint.none();
                        }
                        yield resolveOrderStockHint(tx, order, false, now);
                    }
                    yield null;
                }
                case ORDER_CONFIRM_FREIGHT -> {
                    if (result instanceof TradeOrder order) {
                        if (order.stateEnum() != TradeOrderState.CANCELLED) {
                            yield CatalogEvictionHint.none();
                        }
                        yield resolveOrderStockHint(tx, order, false, now);
                    }
                    yield null;
                }
                case PAYMENT_CLOSE_UNPAID -> {
                    if (result instanceof TradeOrder order) {
                        yield resolveOrderStockHint(tx, order, false, now);
                    }
                    yield null;
                }
                case PAYMENT_VERIFY_BANK -> {
                    if (result instanceof PaymentVoucher voucher) {
                        if (!voucher.isVerified()) {
                            yield CatalogEvictionHint.none();
                        }
                        PaymentOrder payment = tx.find(PaymentOrder.class, voucher.paymentId()).orElse(null);
                        yield resolvePaymentConfirmedHint(tx, payment, now);
                    }
                    yield null;
                }
                case PAYMENT_CLAIM_BANK, PAYMENT_TEST_CONFIRM -> {
                    if (result instanceof PaymentOrder payment) {
                        if (!payment.isPaid()) {
                            yield CatalogEvictionHint.none();
                        }
                        yield resolvePaymentConfirmedHint(tx, payment, now);
                    }
                    yield null;
                }
                case REFUND_CONFIRM, WECHAT_REFUND_ABNORMAL_RESOLVE -> {
                    if (result instanceof RefundOrder refund) {
                        yield resolveRefundConfirmedHint(tx, refund, now);
                    }
                    yield null;
                }
                default -> CatalogEvictionHint.none();
            };
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /**
     * 写命令事务提交成功后通过标准 {@link CacheManager} 失效受影响缓存区域（严格 Fail-Open）。
     *
     * <p>优先依据 {@link CatalogEvictionHint} 对 {@code CATALOG_DETAIL} 按受影响 {@code listingId}（及同 SPU 兄弟 SKU）
     * 精准驱逐；仅当类目/商家/全局列表变更或发生售罄/补货状态翻转（{@code inStock} 变化）时清空 {@code CATALOG_LIST} 与 {@code PORTAL_HOME}。
     */
    public static void evictAfterCommand(
            CacheManager cacheManager, String commandAction, Object result, String targetId, String merchantId) {
        evictAfterCommand(cacheManager, commandAction, result, targetId, merchantId, null);
    }

    /** 支持精准驱逐提示的提交后缓存失效入口（严格 Fail-Open）。 */
    public static void evictAfterCommand(
            CacheManager cacheManager,
            String commandAction,
            Object result,
            String targetId,
            String merchantId,
            CatalogEvictionHint hint) {
        if (cacheManager == null || commandAction == null || commandAction.isBlank()) {
            return;
        }
        Optional<CommandId> resolved = CommandId.findByReceiptAction(commandAction);
        if (resolved.isEmpty()) {
            return;
        }
        switch (resolved.get()) {
            case CATEGORY_SAVE -> {
                safeClear(cacheManager, CATEGORIES);
                safeClear(cacheManager, SHOP);
                evictCatalogProjections(cacheManager);
            }
            case MERCHANT_REVIEW,
                    MERCHANT_SELLER_TYPE,
                    MERCHANT_SUSPEND,
                    MERCHANT_RESTORE,
                    MERCHANT_STOREFRONT,
                    MERCHANT_FREIGHT_POLICY,
                    MERCHANT_TAX_POLICY,
                    MERCHANT_PICKUP_POINT_CREATE,
                    MERCHANT_PICKUP_POINT_UPDATE -> {
                if (merchantId != null && !merchantId.isBlank()) {
                    safeEvict(cacheManager, SHOP, merchantId.strip());
                } else {
                    safeClear(cacheManager, SHOP);
                }
                evictCatalogProjections(cacheManager);
            }
            case SUPPLIER_SET_STATE,
                    WHOLESALE_MIXED,
                    LISTING_BATCH_IMPORT ->
                evictCatalogProjections(cacheManager);
            case CLEARANCE_CREATE -> {
                if (hint != null) {
                    applyCatalogHint(cacheManager, hint);
                } else if (result instanceof ClearanceLot lot) {
                    if (lot.isPublished()) {
                        evictCatalogDetails(cacheManager, List.of(lot.id()), true, true);
                    }
                } else if (targetId != null && !targetId.isBlank()) {
                    evictCatalogDetails(cacheManager, List.of(targetId), true, true);
                } else {
                    evictCatalogProjections(cacheManager);
                }
            }
            case CLEARANCE_REVISE -> {
                if (hint != null) {
                    applyCatalogHint(cacheManager, hint);
                } else if (targetId != null && !targetId.isBlank()) {
                    evictCatalogDetails(cacheManager, List.of(targetId), true, true);
                } else {
                    evictCatalogProjections(cacheManager);
                }
            }
            case WHOLESALE_CREATE -> {
                if (hint != null) {
                    applyCatalogHint(cacheManager, hint);
                } else if (result instanceof WholesaleOffer offer && !offer.isPublished()) {
                    // 未发布的待审草稿不影响公开目录视图。
                } else {
                    evictCatalogProjections(cacheManager);
                }
            }
            case WHOLESALE_REVISE,
                    WHOLESALE_REPRICE,
                    LISTING_REVIEW,
                    LISTING_SUSPEND,
                    LISTING_ARCHIVE -> {
                if (hint != null) {
                    applyCatalogHint(cacheManager, hint);
                } else {
                    evictCatalogProjections(cacheManager);
                }
            }
            case LISTING_RESUBMIT -> {
                if (hint != null) {
                    applyCatalogHint(cacheManager, hint);
                } else if (result instanceof Listing listing
                        && MarketScene.CLEARANCE.name().equals(listing.scene())) {
                    evictCatalogDetails(cacheManager, List.of(listing.id()), false, false);
                } else if (targetId != null && !targetId.isBlank()) {
                    safeEvict(cacheManager, CATALOG_DETAIL, targetId.strip());
                }
            }
            case INVENTORY_ADJUST,
                    ORDER_PLACE,
                    ORDER_CANCEL,
                    ORDER_CONFIRM_FREIGHT,
                    PAYMENT_TEST_CONFIRM,
                    PAYMENT_VERIFY_BANK,
                    PAYMENT_CLAIM_BANK,
                    PAYMENT_CLOSE_UNPAID,
                    REFUND_CONFIRM,
                    WECHAT_REFUND_ABNORMAL_RESOLVE -> {
                if (hint != null) {
                    applyCatalogHint(cacheManager, hint);
                } else {
                    evictFallbackWithoutHint(cacheManager, resolved.get(), result);
                }
            }
            default -> {
                // Non-catalog commands (including AFTERSALES_REVIEW / AFTERSALES_INSPECT) do not mutate public catalog.
            }
        }
    }

    /** 按精准 {@code listingId} 集合驱逐 {@code CATALOG_DETAIL}，按需清空 {@code CATALOG_LIST} 与 {@code PORTAL_HOME}。 */
    public static void evictCatalogDetails(
            CacheManager cacheManager,
            Collection<String> listingIds,
            boolean evictCatalogList,
            boolean evictPortalHome) {
        if (cacheManager == null) {
            return;
        }
        if (listingIds != null) {
            for (String listingId : listingIds) {
                if (listingId != null && !listingId.isBlank()) {
                    safeEvict(cacheManager, CATALOG_DETAIL, listingId.strip());
                }
            }
        }
        if (evictCatalogList) {
            safeClear(cacheManager, CATALOG_LIST);
        }
        if (evictPortalHome) {
            safeClear(cacheManager, PORTAL_HOME);
        }
    }

    /** 后台调度或微信回调直写事务提交后清空公开目录列表与详情缓存（严格 Fail-Open）。 */
    public static void evictCatalogProjections(CacheManager cacheManager) {
        if (cacheManager == null) {
            return;
        }
        safeClear(cacheManager, CATALOG_LIST);
        safeClear(cacheManager, CATALOG_DETAIL);
        safeClear(cacheManager, PORTAL_HOME);
    }

    /** 后台超时关单/释放库存提交后清空目录列表与详情缓存（严格 Fail-Open）。 */
    public static void evictAfterBackgroundExpiry(CacheManager cacheManager) {
        evictCatalogProjections(cacheManager);
    }

    private static void applyCatalogHint(CacheManager cacheManager, CatalogEvictionHint hint) {
        if (hint.clearAllCatalogDetails()) {
            safeClear(cacheManager, CATALOG_DETAIL);
        } else {
            for (String listingId : hint.listingIds()) {
                safeEvict(cacheManager, CATALOG_DETAIL, listingId);
            }
        }
        if (hint.evictCatalogList()) {
            safeClear(cacheManager, CATALOG_LIST);
        }
        if (hint.evictPortalHome()) {
            safeClear(cacheManager, PORTAL_HOME);
        }
    }

    private static void evictFallbackWithoutHint(CacheManager cacheManager, CommandId commandId, Object result) {
        if (commandId == CommandId.ORDER_CANCEL
                && result instanceof TradeOrder order
                && order.stateEnum() != TradeOrderState.CANCELLED) {
            return;
        }
        if (commandId == CommandId.ORDER_CONFIRM_FREIGHT
                && result instanceof TradeOrder order
                && order.stateEnum() != TradeOrderState.CANCELLED) {
            return;
        }
        if (commandId == CommandId.PAYMENT_VERIFY_BANK
                && result instanceof PaymentVoucher voucher
                && !voucher.isVerified()) {
            return;
        }
        if (commandId == CommandId.PAYMENT_CLAIM_BANK
                && result instanceof PaymentOrder payment
                && !payment.isPaid()) {
            return;
        }
        evictCatalogProjections(cacheManager);
    }

    private static CatalogEvictionHint resolveWholesaleOfferHint(
            ReadRepository tx, WholesaleOffer offer, boolean evictLists, Instant now) {
        Set<String> affected = collectSpuListingIds(tx, List.of(offer), now);
        if (affected == null) {
            return new CatalogEvictionHint(Set.of(), evictLists, evictLists, true);
        }
        return new CatalogEvictionHint(affected, evictLists, evictLists, false);
    }

    private static CatalogEvictionHint resolveListingHint(
            ReadRepository tx, Listing listing, boolean evictLists, Instant now) {
        if (!MarketScene.WHOLESALE.name().equals(listing.scene())) {
            return new CatalogEvictionHint(Set.of(listing.id()), evictLists, evictLists, false);
        }
        Optional<WholesaleOffer> offerOpt = tx.find(WholesaleOffer.class, listing.id());
        if (offerOpt.isEmpty()) {
            return new CatalogEvictionHint(Set.of(listing.id()), evictLists, evictLists, false);
        }
        return resolveWholesaleOfferHint(tx, offerOpt.get(), evictLists, now);
    }

    private static CatalogEvictionHint resolveInventoryAdjustHint(
            ReadRepository tx, InventoryItem after, Integer delta, Instant now) {
        Optional<WholesaleOffer> offerOpt = after.replenishable()
                ? tx.find(WholesaleOffer.class, after.id())
                : Optional.empty();
        boolean inStockFlipped;
        if (delta == null) {
            inStockFlipped = true;
        } else {
            int beforeAvailable = after.available() - delta;
            inStockFlipped = availabilityFlipped(beforeAvailable, after.available(), offerOpt.orElse(null));
        }
        if (offerOpt.isPresent()) {
            Set<String> affected = collectSpuListingIds(tx, List.of(offerOpt.get()), now);
            if (affected == null) {
                return new CatalogEvictionHint(Set.of(), inStockFlipped, inStockFlipped, true);
            }
            return new CatalogEvictionHint(affected, inStockFlipped, inStockFlipped, false);
        }
        return new CatalogEvictionHint(Set.of(after.id()), inStockFlipped, inStockFlipped, false);
    }

    private static CatalogEvictionHint resolveOrderStockHint(
            ReadRepository tx, TradeOrder order, boolean reservedByPlace, Instant now) {
        var qtyByStock = new LinkedHashMap<String, Integer>();
        var listingIds = new LinkedHashSet<String>();
        for (OrderLine line : order.lines()) {
            listingIds.add(line.listingId());
            qtyByStock.merge(line.stockId(), line.quantity(), Integer::sum);
        }
        Map<String, InventoryItem> stocks = tx.findAll(InventoryItem.class, qtyByStock.keySet());
        Map<String, WholesaleOffer> offers = order.sceneEnum() == MarketScene.WHOLESALE
                ? tx.findAll(WholesaleOffer.class, listingIds)
                : Map.of();
        Map<String, List<WholesaleOffer>> offersByStockId = groupOffersByStockId(offers.values());
        boolean inStockFlipped = false;
        for (var entry : qtyByStock.entrySet()) {
            InventoryItem after = stocks.get(entry.getKey());
            if (after == null) {
                inStockFlipped = true;
                break;
            }
            int qty = entry.getValue();
            int beforeAvailable = reservedByPlace
                    ? after.available() + qty
                    : after.available() - qty;
            List<WholesaleOffer> stockOffers = offersByStockId.getOrDefault(entry.getKey(), List.of());
            if (stockOffers.isEmpty()) {
                if (availabilityFlipped(beforeAvailable, after.available(), null)) {
                    inStockFlipped = true;
                    break;
                }
            } else {
                for (WholesaleOffer offer : stockOffers) {
                    if (availabilityFlipped(beforeAvailable, after.available(), offer)) {
                        inStockFlipped = true;
                        break;
                    }
                }
                if (inStockFlipped) {
                    break;
                }
            }
        }
        return buildOrderListingsHint(tx, order, listingIds, offers, inStockFlipped, now);
    }

    private static CatalogEvictionHint resolvePaymentConfirmedHint(
            ReadRepository tx, PaymentOrder payment, Instant now) {
        if (payment == null) {
            return CatalogEvictionHint.none();
        }
        TradeOrder order = tx.find(TradeOrder.class, payment.orderId()).orElse(null);
        if (order == null) {
            return CatalogEvictionHint.none();
        }
        // 正常付款确认将 reserved 转为 sold，可售库存不变，但可能发生 RESERVED -> SOLD_OUT 状态翻转；
        // 付款异常释库时可能翻转可售态。
        if (order.stateEnum() == TradeOrderState.PAYMENT_EXCEPTION) {
            return resolveOrderStockHint(tx, order, false, now);
        }
        var listingIds = new LinkedHashSet<String>();
        var stockIds = new LinkedHashSet<String>();
        for (OrderLine line : order.lines()) {
            listingIds.add(line.listingId());
            stockIds.add(line.stockId());
        }
        Map<String, InventoryItem> stocks = stockIds.isEmpty()
                ? Map.of()
                : tx.findAll(InventoryItem.class, stockIds);
        Map<String, WholesaleOffer> offers = order.sceneEnum() == MarketScene.WHOLESALE
                ? tx.findAll(WholesaleOffer.class, listingIds)
                : Map.of();
        Map<String, List<WholesaleOffer>> offersByStockId = groupOffersByStockId(offers.values());
        boolean evictLists = false;
        for (String stockId : stockIds) {
            InventoryItem stock = stocks.get(stockId);
            if (stock == null) {
                evictLists = true;
                break;
            }
            if (stock.reserved() == 0) {
                if (stock.available() <= 0) {
                    evictLists = true;
                    break;
                }
                for (WholesaleOffer offer : offersByStockId.getOrDefault(stockId, List.of())) {
                    if (stock.available() < Math.max(1, offer.minOrderQty())) {
                        evictLists = true;
                        break;
                    }
                }
                if (evictLists) {
                    break;
                }
            }
        }
        return buildOrderListingsHint(tx, order, listingIds, offers, evictLists, now);
    }

    private static Map<String, List<WholesaleOffer>> groupOffersByStockId(Collection<WholesaleOffer> offers) {
        if (offers.isEmpty()) {
            return Map.of();
        }
        var byStockId = new LinkedHashMap<String, List<WholesaleOffer>>(offers.size());
        for (WholesaleOffer offer : offers) {
            if (offer != null && offer.stockId() != null && !offer.stockId().isBlank()) {
                byStockId.computeIfAbsent(offer.stockId(), ignored -> new ArrayList<>(1)).add(offer);
            }
        }
        return byStockId;
    }

    private static CatalogEvictionHint resolveRefundConfirmedHint(
            ReadRepository tx, RefundOrder refund, Instant now) {
        TradeOrder order = tx.find(TradeOrder.class, refund.orderId()).orElse(null);
        if (order == null) {
            return CatalogEvictionHint.none();
        }
        var listingIds = new LinkedHashSet<String>();
        for (OrderLine line : order.lines()) {
            listingIds.add(line.listingId());
        }
        if (order.sceneEnum() == MarketScene.CLEARANCE) {
            boolean clearanceSuspended = false;
            if (refund.afterSalesId() != null && !refund.afterSalesId().isBlank()) {
                Map<String, ClearanceLot> lots = tx.findAll(ClearanceLot.class, listingIds);
                for (ClearanceLot lot : lots.values()) {
                    if (!lot.isPublished()) {
                        clearanceSuspended = true;
                        break;
                    }
                }
            }
            return new CatalogEvictionHint(listingIds, clearanceSuspended, clearanceSuspended, false);
        }
        Map<String, WholesaleOffer> offers = tx.findAll(WholesaleOffer.class, listingIds);
        return buildOrderListingsHint(tx, order, listingIds, offers, false, now);
    }

    private static CatalogEvictionHint buildOrderListingsHint(
            ReadRepository tx,
            TradeOrder order,
            Set<String> listingIds,
            Map<String, WholesaleOffer> offers,
            boolean evictLists,
            Instant now) {
        if (order.sceneEnum() != MarketScene.WHOLESALE || offers.isEmpty()) {
            return new CatalogEvictionHint(listingIds, evictLists, evictLists, false);
        }
        Set<String> expanded = collectSpuListingIds(tx, offers.values(), now);
        if (expanded == null) {
            return new CatalogEvictionHint(Set.of(), evictLists, evictLists, true);
        }
        expanded.addAll(listingIds);
        return new CatalogEvictionHint(expanded, evictLists, evictLists, false);
    }

    /**
     * 解析批发商品及其同 SPU 兄弟 SKU ID 集合；若底层仓储不支持目录索引或同 SPU 超过阈值，返回 {@code null} 触发整区详情兜底。
     */
    private static Set<String> collectSpuListingIds(
            ReadRepository tx, Collection<WholesaleOffer> offers, Instant now) {
        var result = new LinkedHashSet<String>();
        var spuKeys = new LinkedHashMap<String, String>();
        for (WholesaleOffer offer : offers) {
            if (offer == null) {
                continue;
            }
            result.add(offer.id());
            if (offer.spuId() != null && !offer.spuId().isBlank()) {
                spuKeys.putIfAbsent(offer.merchantId() + "\u001f" + offer.spuId(), offer.spuId());
            }
        }
        if (spuKeys.isEmpty()) {
            return result;
        }
        if (!(tx instanceof CatalogReadRepository catalogTx)) {
            return null;
        }
        Instant effectiveNow = now != null ? now : Instant.EPOCH;
        for (var entry : spuKeys.entrySet()) {
            String key = entry.getKey();
            int sep = key.indexOf('\u001f');
            String merchantId = key.substring(0, sep);
            String spuId = entry.getValue();
            List<String> siblings = catalogTx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                    MarketScene.WHOLESALE.name(),
                    null,
                    merchantId,
                    spuId,
                    null,
                    null,
                    effectiveNow,
                    null,
                    MAX_TARGETED_SIBLING_EVICTIONS));
            if (siblings.size() >= MAX_TARGETED_SIBLING_EVICTIONS) {
                return null;
            }
            result.addAll(siblings);
        }
        return result;
    }

    private static boolean availabilityFlipped(int beforeAvailable, int afterAvailable, WholesaleOffer offer) {
        if ((beforeAvailable > 0) != (afterAvailable > 0)) {
            return true;
        }
        if (offer != null) {
            int moq = Math.max(1, offer.minOrderQty());
            if ((beforeAvailable >= moq) != (afterAvailable >= moq)) {
                return true;
            }
            int step = Math.max(1, offer.purchaseStep());
            if (step != moq && (beforeAvailable >= step) != (afterAvailable >= step)) {
                return true;
            }
        }
        return false;
    }

    private static Integer extractStockDelta(Object payload) {
        if (payload instanceof StockAdjustRequestDTO dto) {
            return dto.delta();
        }
        if (payload instanceof Map<?, ?> map && map.get("delta") instanceof Number number) {
            return number.intValue();
        }
        return null;
    }

    private static void safeEvict(CacheManager cacheManager, String cacheName, String key) {
        try {
            Cache cache = cacheManager.getCache(cacheName);
            if (cache != null) {
                cache.evict(key);
            }
        } catch (RuntimeException ignored) {
            // Fail-Open: Redis degradation must never break committed business writes.
        }
    }

    private static void safeClear(CacheManager cacheManager, String cacheName) {
        try {
            Cache cache = cacheManager.getCache(cacheName);
            if (cache != null) {
                cache.clear();
            }
        } catch (RuntimeException ignored) {
            // Fail-Open: Redis degradation must never break committed business writes.
        }
    }

    private static String norm(String value) {
        return value == null ? "" : value.strip();
    }
}
