package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.Settings;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Optional;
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

    /**
     * 写命令事务提交成功后通过标准 {@link CacheManager} 失效受影响缓存区域（严格 Fail-Open）。
     *
     * <p>批发商品详情内嵌同 SPU 全部兄弟 SKU 的价格、库存与上下架态（{@code siblingSkus}），因此商品、库存、
     * 下单、支付、退款及代发供应商状态变更统一 O(1) 清空 {@code CATALOG_LIST} 与 {@code CATALOG_DETAIL}，
     * 杜绝兄弟 SKU 联动脏读；店铺资料更新精准驱逐目标商家 {@code SHOP} 键。
     */
    public static void evictAfterCommand(
            CacheManager cacheManager, String commandAction, Object result, String targetId, String merchantId) {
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
            case CLEARANCE_CREATE,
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
                    AFTERSALES_INSPECT,
                    AFTERSALES_REVIEW,
                    REFUND_CONFIRM,
                    WECHAT_REFUND_ABNORMAL_RESOLVE ->
                evictCatalogProjections(cacheManager);
            default -> {
                // Non-catalog commands do not mutate public catalog projections.
            }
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
