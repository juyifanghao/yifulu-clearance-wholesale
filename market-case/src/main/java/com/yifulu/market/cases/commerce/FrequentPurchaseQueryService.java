package com.yifulu.market.cases.commerce;

import com.yifulu.market.api.dto.trade.FrequentPurchaseItemResponseDTO;
import com.yifulu.market.api.dto.trade.FrequentPurchaseListResponseDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.ReadRepository.FrequentPurchaseListingSummary;
import com.yifulu.market.domain.shared.ReadRepository.FrequentPurchasePageSummary;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 买家常购清单聚合查询服务（GET /api/frequent-items）。
 *
 * <p>仅统计当前登录买家历史已付款订单（{@code order.isPaid()}，自动排除未付款取消单与待付款单），
 * 按商品维度聚合历史复购频次与最近成交价，并水合当前最新商品可售状态、起批量、步进与实时可售库存。
 */
@Service
@Transactional(readOnly = true)
public class FrequentPurchaseQueryService {
    public static final int DEFAULT_LIMIT = 20;
    public static final int MAX_LIMIT = 100;
    private static final int ORDER_SCAN_PAGE_SIZE = 500;

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public FrequentPurchaseQueryService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public FrequentPurchaseQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public FrequentPurchaseListResponseDTO query(Actor actor, String scene, Integer limit) {
        MarketScene sceneFilter = (scene == null || scene.isBlank()) ? null : MarketScene.parse(scene);
        int resolvedLimit = limit == null ? DEFAULT_LIMIT : limit;
        require(resolvedLimit >= 1 && resolvedLimit <= MAX_LIMIT, CommonErrorCode.INVALID_ARGUMENT);

        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            Instant now = runtime.now();
            String sceneName = sceneFilter == null ? null : sceneFilter.name();
            Optional<FrequentPurchasePageSummary> pushed = tx.summarizeFrequentPurchases(actor.userId(), sceneName,
                    resolvedLimit);
            List<FrequentPurchaseListingSummary> pageStats;
            int totalCount;
            if (pushed.isPresent()) {
                FrequentPurchasePageSummary summary = pushed.get();
                if (summary.items().isEmpty()) {
                    return new FrequentPurchaseListResponseDTO(List.of(), 0, now);
                }
                pageStats = summary.items();
                totalCount = summary.totalCount();
            } else {
                Map<String, ListingStats> statsByListing = aggregatePaidOrders(tx, actor.userId(), sceneFilter);
                if (statsByListing.isEmpty()) {
                    return new FrequentPurchaseListResponseDTO(List.of(), 0, now);
                }
                List<ListingStats> sortedStats = new ArrayList<>(statsByListing.values());
                sortedStats.sort(Comparator
                        .comparingInt(ListingStats::orderCount).reversed()
                        .thenComparing(ListingStats::lastPurchasedAt, Comparator.reverseOrder())
                        .thenComparing(ListingStats::listingId));
                totalCount = sortedStats.size();
                List<ListingStats> limited = sortedStats.size() > resolvedLimit
                        ? sortedStats.subList(0, resolvedLimit)
                        : sortedStats;
                pageStats = limited.stream().map(ListingStats::toSummary).toList();
            }

            List<FrequentPurchaseItemResponseDTO> hydrated = hydrateItems(tx, pageStats, now);
            return new FrequentPurchaseListResponseDTO(hydrated, totalCount, now);
        });
    }

    private Map<String, ListingStats> aggregatePaidOrders(
            ReadRepository tx, String buyerUserId, MarketScene sceneFilter) {
        var statsByListing = new LinkedHashMap<String, ListingStats>();
        String cursor = null;
        while (true) {
            List<TradeOrder> page = tx.query(
                    TradeOrder.class,
                    new Repository.Query(buyerUserId, null, null, cursor, ORDER_SCAN_PAGE_SIZE));
            for (TradeOrder order : page) {
                if (!order.isPaid()) {
                    continue;
                }
                if (sceneFilter != null && order.sceneEnum() != sceneFilter) {
                    continue;
                }
                for (OrderLine line : order.lines()) {
                    ListingStats stats = statsByListing.computeIfAbsent(
                            line.listingId(), id -> new ListingStats(id, order.scene()));
                    stats.record(order, line);
                }
            }
            if (page.size() < ORDER_SCAN_PAGE_SIZE) {
                break;
            }
            String nextCursor = page.get(page.size() - 1).id();
            if (nextCursor.equals(cursor)) {
                break;
            }
            cursor = nextCursor;
        }
        return statsByListing;
    }

    private List<FrequentPurchaseItemResponseDTO> hydrateItems(
            ReadRepository tx, List<FrequentPurchaseListingSummary> statsList, Instant now) {
        List<String> listingIds = statsList.stream().map(FrequentPurchaseListingSummary::listingId).toList();
        Map<String, WholesaleOffer> offers = tx.findAll(WholesaleOffer.class, listingIds);
        Map<String, ClearanceLot> lots = tx.findAll(ClearanceLot.class, listingIds);

        var stockIds = new LinkedHashSet<String>();
        var merchantIds = new LinkedHashSet<String>();
        var mixedGroupIds = new LinkedHashSet<String>();
        var categoryCodes = new LinkedHashSet<String>();
        var supplierIds = new LinkedHashSet<String>();

        for (FrequentPurchaseListingSummary stats : statsList) {
            if (stats.lastMerchantId() != null && !stats.lastMerchantId().isBlank()) {
                merchantIds.add(stats.lastMerchantId());
            }
            WholesaleOffer offer = offers.get(stats.listingId());
            if (offer != null) {
                stockIds.add(offer.stockId());
                merchantIds.add(offer.merchantId());
                if (!offer.mixedGroupId().isBlank()) {
                    mixedGroupIds.add(offer.mixedGroupId());
                }
                if (offer.category() != null && !offer.category().isBlank()) {
                    categoryCodes.add(offer.category().strip());
                }
                if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                        && offer.supplierId() != null
                        && !offer.supplierId().isBlank()) {
                    supplierIds.add(offer.supplierId());
                }
                continue;
            }
            ClearanceLot lot = lots.get(stats.listingId());
            if (lot != null) {
                stockIds.add(lot.stockId());
                merchantIds.add(lot.merchantId());
                if (lot.category() != null && !lot.category().isBlank()) {
                    categoryCodes.add(lot.category().strip());
                }
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                        && lot.supplierId() != null
                        && !lot.supplierId().isBlank()) {
                    supplierIds.add(lot.supplierId());
                }
            }
        }

        Map<String, InventoryItem> stocks = stockIds.isEmpty()
                ? Map.of()
                : tx.findAll(InventoryItem.class, new ArrayList<>(stockIds));
        Map<String, Merchant> merchants = merchantIds.isEmpty()
                ? Map.of()
                : tx.findAll(Merchant.class, new ArrayList<>(merchantIds));
        Map<String, Storefront> storefronts = merchantIds.isEmpty()
                ? Map.of()
                : tx.findAll(Storefront.class, new ArrayList<>(merchantIds));
        Map<String, MixedBatchPolicy> mixedPolicies = mixedGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, new ArrayList<>(mixedGroupIds));
        Map<String, Category> categories = prefetchCategoriesWithAncestors(tx, categoryCodes);
        Map<String, Supplier> suppliers = supplierIds.isEmpty()
                ? Map.of()
                : tx.findAll(Supplier.class, new ArrayList<>(supplierIds));

        var result = new ArrayList<FrequentPurchaseItemResponseDTO>(statsList.size());
        for (FrequentPurchaseListingSummary stats : statsList) {
            WholesaleOffer offer = offers.get(stats.listingId());
            if (offer != null) {
                result.add(hydrateWholesale(
                        stats, offer, stocks, merchants, storefronts, mixedPolicies, categories, suppliers));
                continue;
            }
            ClearanceLot lot = lots.get(stats.listingId());
            if (lot != null) {
                result.add(hydrateClearance(stats, lot, stocks, merchants, storefronts, categories, suppliers, now));
                continue;
            }
            String merchantName = resolveMerchantName(stats.lastMerchantId(), merchants, storefronts);
            result.add(new FrequentPurchaseItemResponseDTO(
                    stats.listingId(),
                    stats.scene(),
                    stats.lastTitle(),
                    stats.lastMerchantId(),
                    merchantName,
                    "",
                    "件",
                    stats.orderCount(),
                    stats.totalPurchasedQty(),
                    stats.lastUnitPriceCents(),
                    stats.lastPurchasedAt(),
                    false,
                    0,
                    stats.lastUnitPriceCents(),
                    1,
                    1,
                    1,
                    false,
                    stats.lastPurchasedQty(),
                    ""));
        }
        return result;
    }

    private static Map<String, Category> prefetchCategoriesWithAncestors(
            ReadRepository tx, Set<String> initialCodes) {
        if (initialCodes.isEmpty()) {
            return Map.of();
        }
        var loaded = new HashMap<String, Category>();
        var frontier = new LinkedHashSet<String>(initialCodes);
        for (int depth = 0; depth < 8 && !frontier.isEmpty(); depth++) {
            Map<String, Category> batch = tx.findAll(Category.class, new ArrayList<>(frontier));
            loaded.putAll(batch);
            var nextFrontier = new LinkedHashSet<String>();
            for (Category cat : batch.values()) {
                String parent = cat.parentCode();
                if (parent != null && !parent.isBlank() && !loaded.containsKey(parent)) {
                    nextFrontier.add(parent);
                }
            }
            frontier = nextFrontier;
        }
        return loaded;
    }

    private boolean isCategoryAllowed(String code, String scene, Map<String, Category> categories) {
        if (code == null || code.isBlank()) {
            return false;
        }
        String currentCode = code.strip();
        var visited = new HashSet<String>();
        boolean firstLevel = true;
        while (!currentCode.isEmpty()) {
            if (!visited.add(currentCode)) {
                return false;
            }
            Category cat = categories.get(currentCode);
            if (cat != null) {
                boolean allowed = firstLevel && scene != null ? cat.supportsScene(scene) : cat.enabled();
                if (!allowed) {
                    return false;
                }
                currentCode = cat.parentCode();
            } else {
                return runtime.settings().categories().contains(currentCode);
            }
            firstLevel = false;
        }
        return true;
    }

    private static boolean isDropshipSupplierActive(
            String merchantId, FulfillmentMode fulfillmentMode, String supplierId, Map<String, Supplier> suppliers) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return true;
        }
        Supplier supplier = supplierId == null ? null : suppliers.get(supplierId);
        return supplier != null && supplier.merchantId().equals(merchantId) && supplier.active();
    }

    private FrequentPurchaseItemResponseDTO hydrateWholesale(
            FrequentPurchaseListingSummary stats,
            WholesaleOffer offer,
            Map<String, InventoryItem> stocks,
            Map<String, Merchant> merchants,
            Map<String, Storefront> storefronts,
            Map<String, MixedBatchPolicy> mixedPolicies,
            Map<String, Category> categories,
            Map<String, Supplier> suppliers) {
        InventoryItem stock = stocks.get(offer.stockId());
        Merchant merchant = merchants.get(offer.merchantId());
        String merchantName = resolveMerchantName(offer.merchantId(), merchants, storefronts);
        int available = stock == null ? 0 : stock.available();
        MixedBatchPolicy policy = offer.mixedGroupId().isBlank() ? null : mixedPolicies.get(offer.mixedGroupId());
        boolean mixedWaivable = isMixedMoqWaivable(offer, policy);
        int effectiveMinQty = mixedWaivable
                ? Math.max(1, offer.purchaseStep())
                : Math.max(1, offer.minOrderQty());

        boolean purchasable = runtime.settings().isSceneEnabled(MarketScene.WHOLESALE.name())
                && offer.isPublished()
                && merchant != null
                && merchant.isActive()
                && runtime.settings().isSellerTypeAllowed(merchant.sellerType())
                && merchant.categories().contains(offer.category())
                && isCategoryAllowed(offer.category(), MarketScene.WHOLESALE.name(), categories)
                && isDropshipSupplierActive(offer.merchantId(), offer.fulfillmentMode(), offer.supplierId(), suppliers)
                && available >= effectiveMinQty;

        long currentPriceCents = offer.tierPrice(offer.minOrderQty());
        String image = offer.images().isEmpty() ? "" : offer.images().get(0);
        String specSummary = buildWholesaleSpecSummary(offer);
        return new FrequentPurchaseItemResponseDTO(
                offer.id(),
                MarketScene.WHOLESALE.name(),
                offer.title(),
                offer.merchantId(),
                merchantName,
                image,
                offer.unit(),
                stats.orderCount(),
                stats.totalPurchasedQty(),
                stats.lastUnitPriceCents(),
                stats.lastPurchasedAt(),
                purchasable,
                available,
                currentPriceCents,
                offer.minOrderQty(),
                offer.purchaseStep(),
                effectiveMinQty,
                mixedWaivable,
                stats.lastPurchasedQty(),
                specSummary);
    }

    private FrequentPurchaseItemResponseDTO hydrateClearance(
            FrequentPurchaseListingSummary stats,
            ClearanceLot lot,
            Map<String, InventoryItem> stocks,
            Map<String, Merchant> merchants,
            Map<String, Storefront> storefronts,
            Map<String, Category> categories,
            Map<String, Supplier> suppliers,
            Instant now) {
        InventoryItem stock = stocks.get(lot.stockId());
        Merchant merchant = merchants.get(lot.merchantId());
        String merchantName = resolveMerchantName(lot.merchantId(), merchants, storefronts);
        int available = stock == null ? 0 : stock.available();

        boolean purchasable = runtime.settings().isSceneEnabled(MarketScene.CLEARANCE.name())
                && lot.isPublished()
                && now.isBefore(lot.expiresAt())
                && merchant != null
                && merchant.isActive()
                && runtime.settings().isSellerTypeAllowed(merchant.sellerType())
                && merchant.categories().contains(lot.category())
                && isCategoryAllowed(lot.category(), MarketScene.CLEARANCE.name(), categories)
                && isDropshipSupplierActive(lot.merchantId(), lot.fulfillmentMode(), lot.supplierId(), suppliers)
                && available > 0;

        String image = lot.disclosure() != null && !lot.disclosure().images().isEmpty()
                ? lot.disclosure().images().get(0)
                : "";
        String specSummary = buildClearanceSpecSummary(lot);
        return new FrequentPurchaseItemResponseDTO(
                lot.id(),
                MarketScene.CLEARANCE.name(),
                lot.title(),
                lot.merchantId(),
                merchantName,
                image,
                resolveClearanceUnit(lot),
                stats.orderCount(),
                stats.totalPurchasedQty(),
                stats.lastUnitPriceCents(),
                stats.lastPurchasedAt(),
                purchasable,
                available,
                lot.unitOrLotPriceCents(),
                1,
                1,
                1,
                false,
                stats.lastPurchasedQty(),
                specSummary);
    }

    private static String resolveMerchantName(
            String merchantId, Map<String, Merchant> merchants, Map<String, Storefront> storefronts) {
        if (merchantId == null || merchantId.isBlank()) {
            return "";
        }
        Storefront storefront = storefronts.get(merchantId);
        if (storefront != null && storefront.shopName() != null && !storefront.shopName().isBlank()) {
            return storefront.shopName();
        }
        Merchant merchant = merchants.get(merchantId);
        return merchant != null ? merchant.legalName() : "";
    }

    private static String buildWholesaleSpecSummary(WholesaleOffer offer) {
        if (offer.specs() != null && !offer.specs().isEmpty()) {
            var parts = new ArrayList<String>(offer.specs().size());
            for (String value : offer.specs().values()) {
                if (value != null && !value.isBlank()) {
                    parts.add(value.strip());
                }
            }
            if (!parts.isEmpty()) {
                return String.join(" / ", parts);
            }
        }
        String pkg = offer.packagingRule() != null ? offer.packagingRule().packagingSpecText() : null;
        return pkg == null ? "" : pkg.strip();
    }

    private static String buildClearanceSpecSummary(ClearanceLot lot) {
        String pkg = lot.packagingRule() != null ? lot.packagingRule().packagingSpecText() : null;
        if (pkg != null && !pkg.isBlank()) {
            return pkg.strip();
        }
        return ClearanceSaleMode.TAKE_ALL.name().equals(lot.saleMode()) ? "整批打包" : "按件清仓";
    }

    private static String resolveClearanceUnit(ClearanceLot lot) {
        if (ClearanceSaleMode.TAKE_ALL.name().equals(lot.saleMode())) {
            return "整批";
        }
        if (lot.assets() == null || lot.assets().isEmpty()) {
            return "件";
        }
        String assetUnit = lot.assets().get(0).unit();
        return assetUnit == null || assetUnit.isBlank() ? "件" : assetUnit;
    }

    private static boolean isMixedMoqWaivable(WholesaleOffer offer, MixedBatchPolicy policy) {
        return !offer.mixedGroupId().isBlank()
                && policy != null
                && policy.enabled()
                && policy.merchantId().equals(offer.merchantId())
                && policy.waiveSkuMinimum()
                && (!policy.thresholdTypeEnum().isQuantity()
                        || policy.quantityUnit().equals(offer.unit()));
    }

    private static final class ListingStats {
        private final String listingId;
        private final String scene;
        private final Set<String> orderIds = new HashSet<>();
        private int totalPurchasedQty;
        private int lastPurchasedQty = 1;
        private long lastUnitPriceCents;
        private Instant lastPurchasedAt = Instant.EPOCH;
        private String lastOrderId = "";
        private String lastMerchantId = "";
        private String lastTitle = "";

        private ListingStats(String listingId, String scene) {
            this.listingId = listingId;
            this.scene = scene;
        }

        void record(TradeOrder order, OrderLine line) {
            orderIds.add(order.id());
            totalPurchasedQty = saturateAdd(totalPurchasedQty, line.quantity());
            Instant createdAt = order.createdAt() != null ? order.createdAt() : Instant.EPOCH;
            boolean isNewer = lastOrderId.isEmpty()
                    || createdAt.isAfter(lastPurchasedAt)
                    || (createdAt.equals(lastPurchasedAt) && order.id().compareTo(lastOrderId) > 0);
            if (isNewer) {
                lastPurchasedAt = createdAt;
                lastOrderId = order.id();
                lastPurchasedQty = Math.max(1, line.quantity());
                lastUnitPriceCents = Math.max(1L, line.goodsCents() / Math.max(1, line.quantity()));
                lastMerchantId = order.merchantId() == null ? "" : order.merchantId();
                lastTitle = line.title() == null ? "" : line.title();
            }
        }

        String listingId() {
            return listingId;
        }

        int orderCount() {
            return orderIds.size();
        }

        Instant lastPurchasedAt() {
            return lastPurchasedAt;
        }

        FrequentPurchaseListingSummary toSummary() {
            return new FrequentPurchaseListingSummary(
                    listingId,
                    scene,
                    orderCount(),
                    totalPurchasedQty,
                    lastUnitPriceCents,
                    lastPurchasedQty,
                    lastPurchasedAt,
                    lastMerchantId,
                    lastTitle);
        }

        private static int saturateAdd(int a, int b) {
            long sum = (long) a + (long) b;
            return sum > Integer.MAX_VALUE ? Integer.MAX_VALUE : (int) sum;
        }
    }
}
