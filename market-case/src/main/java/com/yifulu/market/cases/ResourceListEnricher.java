package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;

/** 通用资源列表的批量富化与派单视图投影，避免逐行 N+1 查询。 */
final class ResourceListEnricher {
    private static final Set<String> STAFF_SCOPES = Set.of("platform", "merchant", "supplier");
    private static final Set<String> MERCHANT_INVENTORY_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_INVENTORY_ADJUST);

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final ResourceMaskingPolicy maskingPolicy;

    ResourceListEnricher(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, ResourceMaskingPolicy maskingPolicy) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.maskingPolicy = Objects.requireNonNull(maskingPolicy, "maskingPolicy");
    }

    ReadPage projectDispatchPage(ReadRepository tx, ReadPage page, Function<SupplierDispatchView, ?> mapper) {
        var dispatches = page.items().stream().map(FulfillmentDispatch.class::cast).toList();
        var orderIds = dispatches.stream().map(FulfillmentDispatch::orderId).distinct().toList();
        var orders = tx.findAll(TradeOrder.class, orderIds);
        return new ReadPage(
                dispatches.stream()
                        .map(dispatch -> SupplierDispatchView.of(dispatch, orders.get(dispatch.orderId())))
                        .map(mapper)
                        .toList(),
                page.nextCursor());
    }

    ReadPage enrich(ReadRepository tx, Actor actor, String view, String scope, ReadPage page) {
        if (page.items().isEmpty()) {
            return page;
        }
        boolean staffScope = STAFF_SCOPES.contains(scope);
        return switch (view) {
            case "listings" -> enrichListings(tx, actor, page, "platform".equals(scope));
            case "merchants" -> enrichMerchants(tx, page);
            case "quotes" -> enrichQuotes(tx, scope, page);
            case "aftersales" -> enrichAfterSales(tx, actor, page, "platform".equals(scope));
            case "payments", "vouchers", "refunds", "reconciliation", "invoices" ->
                staffScope ? enrichFinanceMerchants(tx, page) : page;
            case "roleBindings" -> staffScope ? enrichRoleBindings(tx, page) : page;
            default -> page;
        };
    }

    private record ListingEnrichmentBatch(
            List<Listing> listings,
            Map<String, WholesaleOffer> offers,
            Map<String, ClearanceLot> lots,
            Map<String, InventoryItem> inventories,
            Map<String, Merchant> merchants,
            Map<String, Storefront> storefronts,
            Map<String, Boolean> invPermByMerchant,
            boolean canReviewCondition) {}

    ReadPage enrichListings(ReadRepository tx, Actor actor, ReadPage page, boolean platformScope) {
        var batch = loadListingEnrichmentBatch(tx, actor, page.items(), platformScope);
        Instant now = runtime.now();
        var enriched = new ArrayList<Object>(batch.listings().size());
        for (var listing : batch.listings()) {
            enriched.add(enrichListingRow(listing, batch, now));
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private ListingEnrichmentBatch loadListingEnrichmentBatch(
            ReadRepository tx, Actor actor, List<?> items, boolean platformScope) {
        var listings = new ArrayList<Listing>(items.size());
        var wholesaleIds = new ArrayList<String>();
        var clearanceIds = new ArrayList<String>();
        var merchantIds = new LinkedHashSet<String>();
        boolean isAdmin = authorization.platformRoles(tx, actor).contains("ADMIN");
        boolean canReviewCondition = platformScope
                && authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_CLEARANCE_REVIEW);
        var invPermByMerchant = new HashMap<String, Boolean>();
        var allowedStockIds = new ArrayList<String>();
        for (Object raw : items) {
            var listing = (Listing) raw;
            listings.add(listing);
            if (listing.sceneEnum() == MarketScene.WHOLESALE) {
                wholesaleIds.add(listing.targetId());
            } else {
                clearanceIds.add(listing.targetId());
            }
            merchantIds.add(listing.merchantId());
            boolean canReadInv = invPermByMerchant.computeIfAbsent(
                    listing.merchantId(),
                    merchantId -> isAdmin
                            || authorization.hasMerchantAny(tx, actor, merchantId, MERCHANT_INVENTORY_PERMISSIONS));
            if (canReadInv || canReviewCondition && listing.sceneEnum() == MarketScene.CLEARANCE) {
                allowedStockIds.add(listing.stockId());
            }
        }
        var offers = wholesaleIds.isEmpty()
                ? Map.<String, WholesaleOffer>of()
                : tx.findAll(WholesaleOffer.class, wholesaleIds);
        var lots = clearanceIds.isEmpty()
                ? Map.<String, ClearanceLot>of()
                : tx.findAll(ClearanceLot.class, clearanceIds);
        var inventories = allowedStockIds.isEmpty()
                ? Map.<String, InventoryItem>of()
                : tx.findAll(InventoryItem.class, allowedStockIds);
        var merchants = tx.findAll(Merchant.class, merchantIds);
        var storefronts = tx.findAll(Storefront.class, merchantIds);
        return new ListingEnrichmentBatch(
                listings, offers, lots, inventories, merchants, storefronts, invPermByMerchant, canReviewCondition);
    }

    private Object enrichListingRow(Listing listing, ListingEnrichmentBatch batch, Instant now) {
        var row = recordToMap(listing);
        Object detail = listing.sceneEnum() == MarketScene.WHOLESALE
                ? batch.offers().get(listing.targetId())
                : batch.lots().get(listing.targetId());
        boolean canReadInv = Boolean.TRUE.equals(batch.invPermByMerchant().get(listing.merchantId()));
        var merchant = batch.merchants().get(listing.merchantId());
        var storefront = batch.storefronts().get(listing.merchantId());
        String merchantName = resolveMerchantDisplayName(merchant, storefront);
        boolean expired = listing.sceneEnum() == MarketScene.CLEARANCE
                && detail instanceof ClearanceLot lot
                && lot.isExpired(now);
        String effectiveState = listing.stateEnum() == ListingState.PUBLISHED && expired
                ? "EXPIRED"
                : listing.state();
        row.put("_detail", detail);
        row.put("_inventory", canReadInv ? batch.inventories().get(listing.stockId()) : null);
        if (batch.canReviewCondition() && listing.sceneEnum() == MarketScene.CLEARANCE) {
            var stock = batch.inventories().get(listing.stockId());
            if (stock != null && stock.conditionReviewPending()) {
                row.put("_conditionReviewRequired", true);
            }
        }
        row.put("_merchantName", merchantName);
        row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
        row.put("_merchantActive", merchant != null && merchant.stateEnum() == MerchantState.ACTIVE);
        row.put("_expired", expired);
        row.put("_effectiveState", effectiveState);
        return row;
    }

    ReadPage enrichFinanceMerchants(ReadRepository tx, ReadPage page) {
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            if (raw instanceof Aggregate aggregate
                    && aggregate.merchantId() != null
                    && !aggregate.merchantId().isBlank()) {
                merchantIds.add(aggregate.merchantId());
            }
        }
        var merchants = merchantIds.isEmpty() ? Map.<String, Merchant>of() : tx.findAll(Merchant.class, merchantIds);
        var storefronts = merchantIds.isEmpty()
                ? Map.<String, Storefront>of()
                : tx.findAll(Storefront.class, merchantIds);
        var enriched = new ArrayList<Object>(page.items().size());
        for (Object raw : page.items()) {
            var aggregate = (Aggregate) raw;
            var row = recordToMap((Record) raw);
            if (raw instanceof PaymentOrder) {
                row.remove("payerOpenId");
            } else if (raw instanceof InvoiceRequest invoice) {
                row.remove("tracksDocumentsFromCreation");
                row.put("redAmountVerificationRequired", invoice.requiresRedAmountVerification());
            }
            var merchant = merchants.get(aggregate.merchantId());
            var storefront = storefronts.get(aggregate.merchantId());
            row.put("_merchantName", resolveMerchantDisplayName(merchant, storefront));
            row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    ReadPage enrichRoleBindings(ReadRepository tx, ReadPage page) {
        var ownerIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            if (raw instanceof RoleBinding binding && binding.ownerId() != null && !binding.ownerId().isBlank()) {
                ownerIds.add(binding.ownerId());
            }
        }
        var users = ownerIds.isEmpty() ? Map.<String, UserAccount>of() : tx.findAll(UserAccount.class, ownerIds);
        var enriched = new ArrayList<Object>(page.items().size());
        for (Object raw : page.items()) {
            var binding = (RoleBinding) raw;
            var row = recordToMap(binding);
            var user = users.get(binding.ownerId());
            boolean deleted = user != null && user.login() != null && user.login().startsWith("deleted_");
            String ownerLogin = (user != null && !deleted && user.login() != null && !user.login().isBlank())
                    ? user.login()
                    : null;
            String ownerStatus = user == null
                    ? null
                    : (deleted ? "DELETED" : (user.enabled() ? "ACTIVE" : "DISABLED"));
            row.put("_ownerLogin", ownerLogin);
            row.put("_ownerStatus", ownerStatus);
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    ReadPage enrichMerchants(ReadRepository tx, ReadPage page) {
        var merchants = new ArrayList<Merchant>(page.items().size());
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var merchant = (Merchant) raw;
            merchants.add(merchant);
            merchantIds.add(merchant.id());
        }
        var storefronts = tx.findAll(Storefront.class, merchantIds);
        var pickupCounts = tx.countByMerchant(PickupPoint.class, merchantIds, "ACTIVE");

        var enriched = new ArrayList<Object>(merchants.size());
        for (var merchant : merchants) {
            var row = recordToMap(merchant);
            var storefront = storefronts.get(merchant.id());
            row.put("_storefront", storefront);
            row.put(
                    "_shopName",
                    storefront != null && !storefront.shopName().isBlank()
                            ? storefront.shopName()
                            : merchant.legalName());
            row.put("_servicePhone", storefront != null ? storefront.servicePhone() : "");
            row.put("_pickupAddress", storefront != null ? storefront.pickupAddress() : "");
            row.put("_logoRef", storefront != null ? storefront.logoRef() : "");
            row.put("_pickupPointCount", Math.toIntExact(pickupCounts.getOrDefault(merchant.id(), 0L)));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    ReadPage enrichQuotes(ReadRepository tx, String scope, ReadPage page) {
        var quotes = new ArrayList<Quotation>(page.items().size());
        var lotIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var quotation = (Quotation) raw;
            quotes.add(quotation);
            lotIds.add(quotation.lotId());
        }
        var lots = tx.findAll(ClearanceLot.class, lotIds);
        var listings = tx.findAll(Listing.class, lotIds);
        Instant now = runtime.now();
        boolean buyerScope = !"platform".equals(scope) && !"merchant".equals(scope);
        var enriched = new ArrayList<Object>(quotes.size());
        for (var quotation : quotes) {
            var row = recordToMap(quotation);
            var lot = lots.get(quotation.lotId());
            var listing = listings.get(quotation.lotId());
            var validity = quotation.validity(
                    lot != null,
                    lot != null ? lot.version() : -1L,
                    lot != null ? lot.expiresAt() : null,
                    listing != null && listing.stateEnum() == ListingState.PUBLISHED,
                    now);
            String unit = lot != null && !lot.assets().isEmpty()
                    ? (lot.saleModeEnum() == ClearanceSaleMode.TAKE_ALL ? "批" : lot.assets().get(0).unit())
                    : "批";
            row.put("_lotTitle", lot != null ? lot.title() : "");
            row.put("_lotUnit", unit);
            row.put("_lot", lot == null ? null : (buyerScope ? recordToMap(lot.publicDisclosureMap()) : lot));
            row.put("_effectiveState", validity.effectiveState());
            row.put("_expired", validity.expired());
            row.put("_invalidReason", validity.invalidReason());
            row.put("_actionable", validity.actionable());
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    ReadPage enrichAfterSales(ReadRepository tx, Actor actor, ReadPage page, boolean platform) {
        var cases = new ArrayList<AfterSalesCase>(page.items().size());
        var orderIds = new LinkedHashSet<String>();
        var refundIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var afterSales = (AfterSalesCase) raw;
            cases.add(afterSales);
            orderIds.add(afterSales.orderId());
            refundIds.add("refund_" + afterSales.id());
        }
        var orders = tx.findAll(TradeOrder.class, orderIds);
        var refunds = tx.findAll(RefundOrder.class, refundIds);
        var shipmentsByOrder = new HashMap<String, List<Shipment>>();
        var parcelOptionsByOrder = new HashMap<String, Map<String, TransitRefundBalance>>();
        var openCasesByOrder = new HashMap<String, List<AfterSalesCase>>();
        var canSeeRawOrderByMerchant = new HashMap<String, Boolean>();
        var stockReviewById = new HashMap<String, Optional<LegacyStockReviewSummary>>();
        var enriched = new ArrayList<Object>(cases.size());
        for (var afterSales : cases) {
            var row = recordToMap(afterSales);
            row.remove("parcelRefundFact");
            row.remove("reviewedParcels");
            var order = orders.get(afterSales.orderId());
            var options = new TreeMap<String, Map<String, Integer>>();
            boolean independentReviewer = isIndependentAfterSalesReviewer(tx, actor, platform, afterSales, order);
            if (independentReviewer && order.refundBudget().pendingAttribution().containsKey(afterSales.id())) {
                var sourceOrder = order;
                var shipments = shipmentsByOrder.computeIfAbsent(
                        order.id(), ignored -> OrderShipments.list(tx, sourceOrder));
                var active = openCasesByOrder.computeIfAbsent(
                        order.id(), ignored -> AfterSalesCases.listOpenCasesForOrder(tx, sourceOrder));
                for (String line : order.refundBudget().pendingAttribution().get(afterSales.id()).keySet()) {
                    options.put(
                            line,
                            HistoricalRefundAllocation.options(
                                    tx, runtime.codec(), order, line, shipments, active, afterSales));
                }
            }
            row.put("_refundSourceOptions", options);
            if (independentReviewer && !order.refundBudget().inTransitRefundedQty().isEmpty()) {
                attachHistoricalShipmentOptions(
                        tx, afterSales, order, shipmentsByOrder, parcelOptionsByOrder, row);
            }
            if (independentReviewer && afterSales.legacyRestockSource() && order.sceneEnum() == MarketScene.CLEARANCE) {
                row.put("_legacyStockReviews", buildLegacyStockReviews(tx, afterSales, order, stockReviewById));
            }
            TradeOrder visibleOrder = order;
            if (order != null) {
                boolean merchantReader = canSeeRawOrderByMerchant.computeIfAbsent(
                        order.merchantId(),
                        merchantId -> maskingPolicy.isMerchantOrderReader(tx, actor, merchantId));
                visibleOrder = maskingPolicy.maskOrderForAfterSales(order, actor, merchantReader);
            }
            row.put("_order", visibleOrder);
            row.put("_refund", refunds.get("refund_" + afterSales.id()));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private boolean isIndependentAfterSalesReviewer(
            ReadRepository tx,
            Actor actor,
            boolean platform,
            AfterSalesCase afterSales,
            TradeOrder order) {
        return platform
                && order != null
                && order.merchantId().equals(afterSales.merchantId())
                && order.ownerId().equals(afterSales.ownerId())
                && !afterSales.ownerId().equals(actor.userId())
                && !authorization.isMerchantMember(tx, actor, afterSales.merchantId())
                && authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
    }

    private void attachHistoricalShipmentOptions(
            ReadRepository tx,
            AfterSalesCase afterSales,
            TradeOrder sourceOrder,
            Map<String, List<Shipment>> shipmentsByOrder,
            Map<String, Map<String, TransitRefundBalance>> parcelOptionsByOrder,
            Map<String, Object> row) {
        var balances = parcelOptionsByOrder.computeIfAbsent(sourceOrder.id(), ignored -> {
            var shipments = shipmentsByOrder.computeIfAbsent(
                    sourceOrder.id(), ignoredId -> OrderShipments.list(tx, sourceOrder));
            var byLine = new TreeMap<String, TransitRefundBalance>();
            for (String line : sourceOrder.refundBudget().inTransitRefundedQty().keySet()) {
                byLine.put(
                        line,
                        OrderShipments.refundBalance(tx, runtime.codec(), sourceOrder, shipments, line));
            }
            return byLine;
        });
        var proven = new TreeMap<String, Map<String, Integer>>();
        var documents = new TreeMap<String, Map<String, Integer>>();
        balances.forEach((line, balance) -> {
            if (balance.possible().containsKey(afterSales.id())) {
                var allowed = balance.proven().getOrDefault(afterSales.id(), Map.of());
                proven.put(line, allowed);
                var uncertain = new TreeMap<>(balance.possible().get(afterSales.id()));
                uncertain.keySet().removeAll(allowed.keySet());
                if (!uncertain.isEmpty()) {
                    documents.put(line, uncertain);
                }
            } else if (balance.unknown() && afterSales.allocation().quantities().containsKey(line)) {
                proven.put(line, Map.of());
            }
        });
        row.put("_historicalShipmentOptions", proven);
        row.put("_historicalShipmentEvidenceOptions", documents);
    }

    private Map<String, LegacyStockReviewSummary> buildLegacyStockReviews(
            ReadRepository tx,
            AfterSalesCase afterSales,
            TradeOrder order,
            Map<String, Optional<LegacyStockReviewSummary>> stockReviewById) {
        var reviews = new TreeMap<String, LegacyStockReviewSummary>();
        for (String lineId : afterSales.allocation().quantities().keySet()) {
            var stockId = order.line(lineId).stockId();
            var review = stockReviewById.computeIfAbsent(stockId, id -> {
                var stock = tx.get(InventoryItem.class, id);
                if (!stock.merchantId().equals(afterSales.merchantId())) {
                    return Optional.empty();
                }
                boolean required = LegacyStockReview.legacyStockReviewRequired(tx, stock);
                var count = stock.legacyStocktake();
                if (!required && count == null) {
                    return Optional.empty();
                }
                return Optional.of(new LegacyStockReviewSummary(
                        id,
                        tx.get(ClearanceLot.class, id).saleMode(),
                        stock.version(),
                        required,
                        stock.onHand(),
                        stock.reserved(),
                        count == null ? 0 : Math.min(count.releaseLimit(), stock.frozenLegacyRestockQuota()),
                        count == null ? List.of() : count.pendingOrders().stream().sorted().toList()));
            });
            review.ifPresent(summary -> reviews.put(lineId, summary));
        }
        return reviews;
    }

    static String resolveMerchantDisplayName(Merchant merchant, Storefront storefront) {
        if (storefront != null && storefront.shopName() != null && !storefront.shopName().isBlank()) {
            return storefront.shopName();
        }
        return merchant != null ? merchant.legalName() : "";
    }

    private static LinkedHashMap<String, Object> recordToMap(Record record) {
        var map = new LinkedHashMap<String, Object>();
        try {
            for (var component : record.getClass().getRecordComponents()) {
                map.put(component.getName(), component.getAccessor().invoke(record));
            }
        } catch (ReflectiveOperationException ex) {
            throw new IllegalStateException(ex);
        }
        return map;
    }
}
