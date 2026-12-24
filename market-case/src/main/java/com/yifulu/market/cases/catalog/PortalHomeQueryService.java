package com.yifulu.market.cases.catalog;

import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO;
import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO.BannerDTO;
import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO.DualChannelSummaryDTO;
import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO.FlashDealDTO;
import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO.HotRankingDTO;
import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO.KingkongCategoryDTO;
import com.yifulu.market.api.dto.trade.FrequentPurchaseItemResponseDTO;
import com.yifulu.market.cases.commerce.BuyerPreferenceCases;
import com.yifulu.market.cases.commerce.FrequentPurchaseQueryService;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 旗舰首屏聚合只读 CQRS 查询服务（{@code GET /api/portal/home}）。
 *
 * <p>复用既有 {@link QueryFacade}、{@link ReadOnlyCaseRuntime} 与 {@link FrequentPurchaseQueryService}，
 * 在只读语义下聚合 6 大区块（轮播焦点、金刚区类目、双频道汇总、限时特惠、热销排行、常购快捷复购），
 * 支持 {@code actor == null} 游客免登录访问并受 {@code enabledScenes} / {@code allowedSellerTypes} 动态裁剪。
 */
@Service
@Transactional(readOnly = true)
public class PortalHomeQueryService {
    public static final String BRAND_NAME = "聚方好货";
    public static final String LEGAL_ENTITY_NAME = "江西聚方好智能科技有限公司";
    public static final String SUPPORT_PHONE = "400-800-1688";

    private static final long FLASH_WINDOW_MS = 8L * 3600L * 1000L;
    private static final int MAX_PAGES_PER_SCENE = 5;
    private static final int MAX_KINGKONG = 10;
    private static final int MAX_FLASH_DEALS = 6;
    private static final int MAX_HOT_RANKINGS = 8;
    private static final int MAX_QUICK_REBUY = 4;

    private final QueryFacade queries;
    private final ReadOnlyCaseRuntime runtime;
    private final FrequentPurchaseQueryService frequentPurchases;

    @Autowired
    public PortalHomeQueryService(
            QueryFacade queries,
            ReadOnlyCaseRuntime runtime,
            FrequentPurchaseQueryService frequentPurchases) {
        this.queries = Objects.requireNonNull(queries, "queries");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.frequentPurchases = Objects.requireNonNull(frequentPurchases, "frequentPurchases");
    }

    public PortalHomeResponseDTO loadHome(Actor actor) {
        Instant now = runtime.now();
        long nowEpochMs = now.toEpochMilli();
        long flashEndsAtEpochMs = ((nowEpochMs / FLASH_WINDOW_MS) + 1L) * FLASH_WINDOW_MS;
        Settings settings = runtime.settings();

        boolean wholesaleEnabled = settings.isSceneEnabled(MarketScene.WHOLESALE);
        boolean clearanceEnabled = settings.isSceneEnabled(MarketScene.CLEARANCE);

        List<CatalogItemView> wholesaleItems = wholesaleEnabled
                ? fetchSceneItems(MarketScene.WHOLESALE.name())
                : List.of();
        List<CatalogItemView> clearanceItems = clearanceEnabled
                ? fetchSceneItems(MarketScene.CLEARANCE.name())
                : List.of();

        var allItems = new ArrayList<CatalogItemView>(wholesaleItems.size() + clearanceItems.size());
        allItems.addAll(wholesaleItems);
        allItems.addAll(clearanceItems);

        Map<String, Integer> soldByListingId = loadSoldCounts(allItems);

        List<Category> categories = queries.categories(null);
        List<KingkongCategoryDTO> kingkongCategories = buildKingkongCategories(categories, allItems);
        DualChannelSummaryDTO dualChannels = buildDualChannelSummary(wholesaleItems, clearanceItems);
        List<BannerDTO> banners = buildBanners(wholesaleItems, clearanceItems, wholesaleEnabled, clearanceEnabled);
        List<FlashDealDTO> flashDeals = buildFlashDeals(wholesaleItems, clearanceItems, soldByListingId);
        List<HotRankingDTO> hotRankings = buildHotRankings(allItems, soldByListingId);

        List<FrequentPurchaseItemResponseDTO> quickRebuy = actor == null
                ? List.of()
                : frequentPurchases.query(actor, null, MAX_QUICK_REBUY).items();

        return new PortalHomeResponseDTO(
                nowEpochMs,
                BRAND_NAME,
                LEGAL_ENTITY_NAME,
                SUPPORT_PHONE,
                settings.siteNotice(),
                settings.enabledSceneNames(),
                settings.allowedSellerTypeNames(),
                banners,
                kingkongCategories,
                dualChannels,
                flashEndsAtEpochMs,
                flashDeals,
                hotRankings,
                quickRebuy);
    }

    private List<CatalogItemView> fetchSceneItems(String scene) {
        var collected = new ArrayList<CatalogItemView>();
        String cursor = null;
        for (int pageIndex = 0; pageIndex < MAX_PAGES_PER_SCENE; pageIndex++) {
            ReadPage page = queries.catalog(
                    scene, null, null, null, null, null, cursor, null, null, null, null, null, null);
            for (Object item : page.items()) {
                if (item instanceof CatalogItemView view) {
                    collected.add(view);
                }
            }
            if (page.nextCursor() == null || page.nextCursor().isBlank()) {
                break;
            }
            if (page.nextCursor().equals(cursor)) {
                break;
            }
            cursor = page.nextCursor();
        }
        return collected;
    }

    private Map<String, Integer> loadSoldCounts(List<CatalogItemView> items) {
        if (items.isEmpty()) {
            return Map.of();
        }
        List<String> listingIds = items.stream().map(CatalogItemView::id).distinct().toList();
        return runtime.readOnly(tx -> {
            Map<String, WholesaleOffer> offers = tx.findAll(WholesaleOffer.class, listingIds);
            Map<String, ClearanceLot> lots = tx.findAll(ClearanceLot.class, listingIds);
            var stockIdByListingId = new LinkedHashMap<String, String>(listingIds.size());
            var stockIds = new LinkedHashSet<String>(listingIds.size());
            for (String listingId : listingIds) {
                WholesaleOffer offer = offers.get(listingId);
                if (offer != null && offer.stockId() != null && !offer.stockId().isBlank()) {
                    stockIdByListingId.put(listingId, offer.stockId());
                    stockIds.add(offer.stockId());
                    continue;
                }
                ClearanceLot lot = lots.get(listingId);
                if (lot != null && lot.stockId() != null && !lot.stockId().isBlank()) {
                    stockIdByListingId.put(listingId, lot.stockId());
                    stockIds.add(lot.stockId());
                }
            }
            if (stockIds.isEmpty()) {
                return Map.of();
            }
            Map<String, InventoryItem> stocks = tx.findAll(InventoryItem.class, new ArrayList<>(stockIds));
            var soldMap = new LinkedHashMap<String, Integer>(stockIdByListingId.size());
            for (var entry : stockIdByListingId.entrySet()) {
                InventoryItem stock = stocks.get(entry.getValue());
                soldMap.put(entry.getKey(), stock == null ? 0 : Math.max(0, stock.sold()));
            }
            return soldMap;
        });
    }

    private static List<KingkongCategoryDTO> buildKingkongCategories(
            List<Category> categories, List<CatalogItemView> allItems) {
        var countsByCategory = new LinkedHashMap<String, Integer>();
        for (CatalogItemView item : allItems) {
            if (item.category() != null && !item.category().isBlank()) {
                countsByCategory.merge(item.category(), 1, Integer::sum);
            }
        }
        var result = new ArrayList<KingkongCategoryDTO>();
        for (Category category : categories) {
            if (result.size() >= MAX_KINGKONG) {
                break;
            }
            result.add(new KingkongCategoryDTO(
                    category.code(),
                    category.name(),
                    resolveIconKey(category.code()),
                    countsByCategory.getOrDefault(category.code(), 0)));
        }
        return result;
    }

    private static String resolveIconKey(String code) {
        String normalized = code == null ? "" : code.strip().toUpperCase(Locale.ROOT);
        return switch (normalized) {
            case "PACKAGING" -> "box";
            case "EQUIPMENT" -> "gear";
            case "ELECTRONICS" -> "chip";
            case "HOME", "DAILY" -> "home";
            case "OFFICE" -> "briefcase";
            case "RAW_MATERIAL", "MATERIAL" -> "layers";
            default -> "grid";
        };
    }

    private static DualChannelSummaryDTO buildDualChannelSummary(
            List<CatalogItemView> wholesaleItems, List<CatalogItemView> clearanceItems) {
        long lowestWholesale = wholesaleItems.stream()
                .mapToLong(item -> item instanceof CatalogItemView.WholesaleView w
                        ? Math.min(w.moqUnitPriceCents(), w.lowestUnitPriceCents())
                        : item.priceCents())
                .filter(price -> price > 0L)
                .min()
                .orElse(0L);
        int negotiableCount = (int) clearanceItems.stream()
                .filter(item -> item instanceof CatalogItemView.ClearanceView c && c.negotiable())
                .count();
        return new DualChannelSummaryDTO(
                wholesaleItems.size(),
                clearanceItems.size(),
                lowestWholesale,
                negotiableCount);
    }

    private static List<BannerDTO> buildBanners(
            List<CatalogItemView> wholesaleItems,
            List<CatalogItemView> clearanceItems,
            boolean wholesaleEnabled,
            boolean clearanceEnabled) {
        var banners = new ArrayList<BannerDTO>(2);
        if (wholesaleEnabled) {
            CatalogItemView pick = firstInStock(wholesaleItems);
            banners.add(new BannerDTO(
                    "bnr_wholesale",
                    "源头批发",
                    "阶梯直供 · 混批起订",
                    "厂家一手货源，按箱/按件灵活配单",
                    "逛批发频道",
                    MarketScene.WHOLESALE.name(),
                    pick != null ? pick.category() : "",
                    pick != null ? pick.id() : ""));
        }
        if (clearanceEnabled) {
            CatalogItemView pick = firstInStock(clearanceItems);
            banners.add(new BannerDTO(
                    "bnr_clearance",
                    "尾货清仓",
                    "瑕疵透明 · 整批议价",
                    "实拍成色披露，高性价比工业与日用余货",
                    "淘清仓专场",
                    MarketScene.CLEARANCE.name(),
                    pick != null ? pick.category() : "",
                    pick != null ? pick.id() : ""));
        }
        return banners;
    }

    private static CatalogItemView firstInStock(List<CatalogItemView> items) {
        for (CatalogItemView item : items) {
            if (item.available() > 0) {
                return item;
            }
        }
        return items.isEmpty() ? null : items.get(0);
    }

    private static List<FlashDealDTO> buildFlashDeals(
            List<CatalogItemView> wholesaleItems,
            List<CatalogItemView> clearanceItems,
            Map<String, Integer> soldByListingId) {
        var candidates = new ArrayList<CatalogItemView>();
        for (CatalogItemView item : clearanceItems) {
            if (item.available() > 0) {
                candidates.add(item);
            }
        }
        for (CatalogItemView item : wholesaleItems) {
            if (item.available() > 0) {
                candidates.add(item);
            }
        }
        candidates.sort(Comparator
                .comparingInt((CatalogItemView item) -> promoPriority(item))
                .thenComparingInt((CatalogItemView item) -> soldByListingId.getOrDefault(item.id(), 0)).reversed()
                .thenComparing(CatalogItemView::id));

        var deals = new ArrayList<FlashDealDTO>(Math.min(MAX_FLASH_DEALS, candidates.size()));
        for (CatalogItemView item : candidates) {
            if (deals.size() >= MAX_FLASH_DEALS) {
                break;
            }
            long unitPrice;
            long originalPrice;
            int minOrderQty;
            String promoTag;
            if (item instanceof CatalogItemView.WholesaleView w) {
                unitPrice = w.lowestUnitPriceCents();
                originalPrice = Math.max(unitPrice, w.moqUnitPriceCents());
                minOrderQty = Math.max(1, w.minOrderQty());
                promoTag = originalPrice > unitPrice ? "阶梯特惠" : (w.supportsMixedBatch() ? "支持混批" : "源头直供");
            } else {
                CatalogItemView.ClearanceView c = (CatalogItemView.ClearanceView) item;
                unitPrice = c.priceCents();
                originalPrice = c.priceCents();
                minOrderQty = 1;
                promoTag = c.negotiable() ? "可议价" : "尾货清仓";
            }
            deals.add(new FlashDealDTO(
                    item.id(),
                    item.scene(),
                    item.title(),
                    promoTag,
                    unitPrice,
                    originalPrice,
                    minOrderQty,
                    item.unit(),
                    soldByListingId.getOrDefault(item.id(), 0),
                    BuyerPreferenceCases.extractFirstImage(item),
                    item.merchantId(),
                    item.merchantName()));
        }
        return deals;
    }

    private static int promoPriority(CatalogItemView item) {
        if (item instanceof CatalogItemView.ClearanceView c && c.negotiable()) {
            return 0;
        }
        if (item instanceof CatalogItemView.WholesaleView w && w.lowestUnitPriceCents() < w.moqUnitPriceCents()) {
            return 1;
        }
        return 2;
    }

    private static List<HotRankingDTO> buildHotRankings(
            List<CatalogItemView> allItems, Map<String, Integer> soldByListingId) {
        List<CatalogItemView> sorted = allItems.stream()
                .sorted(Comparator
                        .comparingInt((CatalogItemView item) -> soldByListingId.getOrDefault(item.id(), 0)).reversed()
                        .thenComparing(Comparator.comparingInt(CatalogItemView::available).reversed())
                        .thenComparing(CatalogItemView::id))
                .toList();

        var rankings = new ArrayList<HotRankingDTO>(Math.min(MAX_HOT_RANKINGS, sorted.size()));
        for (int i = 0; i < sorted.size() && i < MAX_HOT_RANKINGS; i++) {
            CatalogItemView item = sorted.get(i);
            int minOrderQty = item instanceof CatalogItemView.WholesaleView w
                    ? Math.max(1, w.minOrderQty())
                    : 1;
            long unitPrice = item instanceof CatalogItemView.WholesaleView w
                    ? w.moqUnitPriceCents()
                    : item.priceCents();
            rankings.add(new HotRankingDTO(
                    i + 1,
                    item.id(),
                    item.scene(),
                    item.title(),
                    unitPrice,
                    item.unit(),
                    minOrderQty,
                    soldByListingId.getOrDefault(item.id(), 0),
                    BuyerPreferenceCases.extractFirstImage(item),
                    item.merchantName()));
        }
        return rankings;
    }
}
