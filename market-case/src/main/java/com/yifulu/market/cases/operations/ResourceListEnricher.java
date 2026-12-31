package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.fulfillment.SupplierDispatchView;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/** 通用资源列表的批量富化与派单视图投影，避免逐行 N+1 查询。 */
public final class ResourceListEnricher {
    private static final Set<String> STAFF_SCOPES = Set.of("platform", "merchant", "supplier");
    private static final Set<String> MERCHANT_INVENTORY_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_INVENTORY_ADJUST);
    private static final Set<String> MERCHANT_CLEARANCE_LOCK_FLAG_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_CLEARANCE_CREATE, PermissionCatalog.MERCHANT_CLEARANCE_EDIT);
    private static final Set<String> MERCHANT_ORDER_READ_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_PICKUP_VERIFY);

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final ResourceMaskingPolicy maskingPolicy;
    private WechatPayPort wechatPayPort;

    public ResourceListEnricher(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, ResourceMaskingPolicy maskingPolicy) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.maskingPolicy = Objects.requireNonNull(maskingPolicy, "maskingPolicy");
    }

    public void setWechatPayPort(WechatPayPort wechatPayPort) {
        this.wechatPayPort = wechatPayPort;
    }

    public ReadPage projectDispatchPage(ReadRepository tx, ReadPage page, Function<SupplierDispatchView, ?> mapper) {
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

    public ReadPage enrich(ReadRepository tx, Actor actor, String view, String scope, ReadPage page) {
        if (page.items().isEmpty()) {
            return page;
        }
        boolean staffScope = STAFF_SCOPES.contains(scope);
        return switch (view) {
            case "orders" -> staffScope ? page : enrichBuyerOrders(tx, actor, page);
            case "listings" -> enrichListings(tx, actor, page, "platform".equals(scope));
            case "merchants" -> enrichMerchants(tx, page);
            case "quotes" -> enrichQuotes(tx, scope, page);
            case "appointments" -> enrichAppointments(tx, scope, page);
            case "aftersales" -> enrichAfterSales(tx, actor, scope, page);
            case "invoices" -> staffScope ? enrichFinanceMerchants(tx, page) : enrichBuyerInvoices(tx, page);
            case "payments", "vouchers", "refunds", "reconciliation" ->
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
            Map<String, Boolean> invPermByMerchant) {}

    public ReadPage enrichListings(ReadRepository tx, Actor actor, ReadPage page, boolean platformScope) {
        var batch = loadListingEnrichmentBatch(tx, actor, page.items());
        Instant now = runtime.now();
        var enriched = new ArrayList<Object>(batch.listings().size());
        for (var listing : batch.listings()) {
            enriched.add(enrichListingRow(listing, batch, now));
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private ListingEnrichmentBatch loadListingEnrichmentBatch(
            ReadRepository tx, Actor actor, List<?> items) {
        var listings = new ArrayList<Listing>(items.size());
        var wholesaleIds = new ArrayList<String>();
        var clearanceIds = new ArrayList<String>();
        var merchantIds = new LinkedHashSet<String>();
        AccessContext accessContext = authorization.accessContext(tx, actor);
        boolean isAdmin = accessContext.admin()
                || accessContext.platformRoles().contains(PermissionCatalog.ROLE_ADMIN);
        var invPermByMerchant = new HashMap<String, Boolean>();
        var clearanceLockPermByMerchant = new HashMap<String, Boolean>();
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
                            || hasAnyMerchantPermission(accessContext, merchantId, MERCHANT_INVENTORY_PERMISSIONS));
            boolean canReadClearanceLockFlags = listing.sceneEnum() == MarketScene.CLEARANCE
                    && (canReadInv
                            || clearanceLockPermByMerchant.computeIfAbsent(
                                    listing.merchantId(),
                                    merchantId -> hasAnyMerchantPermission(
                                            accessContext, merchantId, MERCHANT_CLEARANCE_LOCK_FLAG_PERMISSIONS)));
            if (canReadInv || canReadClearanceLockFlags) {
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
                listings, offers, lots, inventories, merchants, storefronts, invPermByMerchant);
    }

    private static boolean hasAnyMerchantPermission(
            AccessContext accessContext, String merchantId, Set<String> permissions) {
        MerchantScope scope = accessContext.merchants().get(merchantId);
        if (scope == null) {
            return false;
        }
        return permissions.stream().anyMatch(scope::allows);
    }

    private Object enrichListingRow(Listing listing, ListingEnrichmentBatch batch, Instant now) {
        var row = recordToMap(listing);
        Object detail = listing.sceneEnum() == MarketScene.WHOLESALE
                ? batch.offers().get(listing.targetId())
                : batch.lots().get(listing.targetId());
        boolean canReadInv = Boolean.TRUE.equals(batch.invPermByMerchant().get(listing.merchantId()));
        var stock = batch.inventories().get(listing.stockId());
        var merchant = batch.merchants().get(listing.merchantId());
        var storefront = batch.storefronts().get(listing.merchantId());
        String merchantName = resolveMerchantDisplayName(merchant, storefront);
        boolean expired = listing.sceneEnum() == MarketScene.CLEARANCE
                && detail instanceof ClearanceLot lot
                && lot.isExpired(now);
        boolean hasReserved = listing.sceneEnum() == MarketScene.CLEARANCE
                && stock != null
                && stock.reserved() > 0;
        boolean soldTakeAll = listing.sceneEnum() == MarketScene.CLEARANCE
                && detail instanceof ClearanceLot lot
                && lot.isTakeAll()
                && stock != null
                && stock.sold() > 0;
        String effectiveState = listing.stateEnum() == ListingState.PUBLISHED && expired
                ? "EXPIRED"
                : listing.state();
        row.put("_detail", detail);
        row.put("_inventory", canReadInv ? stock : null);
        row.put("_merchantName", merchantName);
        row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
        row.put("_merchantActive", merchant != null && merchant.stateEnum() == MerchantState.ACTIVE);
        row.put("_expired", expired);
        row.put("_effectiveState", effectiveState);
        row.put("_hasReserved", hasReserved);
        row.put("_soldTakeAll", soldTakeAll);
        return row;
    }

    public ReadPage enrichFinanceMerchants(ReadRepository tx, ReadPage page) {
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

    public ReadPage enrichRoleBindings(ReadRepository tx, ReadPage page) {
        var ownerIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            if (raw instanceof UserRoleBinding binding && binding.ownerId() != null && !binding.ownerId().isBlank()) {
                ownerIds.add(binding.ownerId());
            }
        }
        var users = ownerIds.isEmpty() ? Map.<String, UserAccount>of() : tx.findAll(UserAccount.class, ownerIds);
        var enriched = new ArrayList<Object>(page.items().size());
        for (Object raw : page.items()) {
            var binding = (UserRoleBinding) raw;
            var row = recordToMap(binding);
            populateOwnerAccountMeta(row, users.get(binding.ownerId()));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private static void populateOwnerAccountMeta(Map<String, Object> row, UserAccount user) {
        boolean deleted = user != null && user.login() != null && user.login().startsWith("deleted_");
        String ownerLogin = (user != null && !deleted && user.login() != null && !user.login().isBlank())
                ? user.login()
                : null;
        String ownerStatus = user == null
                ? null
                : (deleted ? "DELETED" : (user.enabled() ? "ACTIVE" : "DISABLED"));
        row.put("_ownerLogin", ownerLogin);
        row.put("_ownerStatus", ownerStatus);
    }

    public ReadPage enrichMerchants(ReadRepository tx, ReadPage page) {
        var merchants = new ArrayList<Merchant>(page.items().size());
        var merchantIds = new LinkedHashSet<String>();
        var ownerIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var merchant = (Merchant) raw;
            merchants.add(merchant);
            merchantIds.add(merchant.id());
            if (merchant.ownerId() != null && !merchant.ownerId().isBlank()) {
                ownerIds.add(merchant.ownerId());
            }
        }
        var storefronts = tx.findAll(Storefront.class, merchantIds);
        var pickupCounts = tx.countByMerchant(PickupPoint.class, merchantIds, "ACTIVE");
        var owners = ownerIds.isEmpty() ? Map.<String, UserAccount>of() : tx.findAll(UserAccount.class, ownerIds);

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
            populateOwnerAccountMeta(row, owners.get(merchant.ownerId()));
            var readiness = MerchantReadinessEvaluator.evaluate(merchant, runtime.settings(), wechatPayPort);
            row.put("readinessState", readiness.state().name());
            row.put("readinessMissingItems", readiness.missingItems());
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    public ReadPage enrichBuyerOrders(ReadRepository tx, Actor actor, ReadPage page) {
        var orders = new ArrayList<TradeOrder>(page.items().size());
        var orderIds = new ArrayList<String>(page.items().size());
        var merchantIds = new LinkedHashSet<String>();
        var wholesaleIds = new LinkedHashSet<String>();
        var clearanceIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var order = (TradeOrder) raw;
            orders.add(order);
            orderIds.add(order.id());
            merchantIds.add(order.merchantId());
            boolean clearance = MarketScene.CLEARANCE.name().equals(order.scene());
            for (OrderLine line : order.lines()) {
                if (clearance) {
                    clearanceIds.add(line.listingId());
                } else {
                    wholesaleIds.add(line.listingId());
                }
            }
        }
        var merchants = merchantIds.isEmpty() ? Map.<String, Merchant>of() : tx.findAll(Merchant.class, merchantIds);
        var storefronts = merchantIds.isEmpty()
                ? Map.<String, Storefront>of()
                : tx.findAll(Storefront.class, merchantIds);
        var offers = wholesaleIds.isEmpty()
                ? Map.<String, WholesaleOffer>of()
                : tx.findAll(WholesaleOffer.class, wholesaleIds);
        var lots = clearanceIds.isEmpty()
                ? Map.<String, ClearanceLot>of()
                : tx.findAll(ClearanceLot.class, clearanceIds);

        var shipmentsByOrder = new HashMap<String, List<Shipment>>();
        for (Shipment s : tx.findShipmentsByOrderIds(actor.userId(), orderIds)) {
            shipmentsByOrder.computeIfAbsent(s.orderId(), ignored -> new ArrayList<>()).add(s);
        }
        var latestPaymentByOrder = new HashMap<String, PaymentOrder>();
        var orderIdByPaymentId = new HashMap<String, String>();
        for (PaymentOrder p : tx.findPaymentOrdersByOrderIds(actor.userId(), orderIds)) {
            orderIdByPaymentId.put(p.id(), p.orderId());
            PaymentOrder prev = latestPaymentByOrder.get(p.orderId());
            if (prev == null || (p.isPaid() && !prev.isPaid())) {
                latestPaymentByOrder.put(p.orderId(), p);
            }
        }
        var paymentIds = orderIdByPaymentId.keySet().stream().toList();
        var latestVoucherByOrder = new HashMap<String, PaymentVoucher>();
        if (!paymentIds.isEmpty()) {
            for (PaymentVoucher v : tx.findPaymentVouchersByPaymentIds(actor.userId(), paymentIds)) {
                String orderId = orderIdByPaymentId.get(v.paymentId());
                if (orderId != null && shouldPreferVoucher(v, latestVoucherByOrder.get(orderId))) {
                    latestVoucherByOrder.put(orderId, v);
                }
            }
        }
        var latestInvoiceByOrder = new HashMap<String, InvoiceRequest>();
        for (InvoiceRequest inv : tx.findInvoiceRequestsByOrderIds(actor.userId(), orderIds)) {
            latestInvoiceByOrder.putIfAbsent(inv.orderId(), inv);
        }

        Instant now = runtime.now();
        var enriched = new ArrayList<Object>(orders.size());
        for (TradeOrder order : orders) {
            var row = recordToMap(order);
            row.put("_sourceOrder", order);
            Merchant merchant = merchants.get(order.merchantId());
            row.put("_shopName", resolveMerchantDisplayName(merchant, storefronts.get(order.merchantId())));
            row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
            row.put("_taxPolicy", merchant != null ? merchant.taxPolicy() : null);
            row.put("_lineImages", resolveOrderLineImages(order, offers, lots));
            List<Shipment> orderShipments = shipmentsByOrder.getOrDefault(order.id(), List.of());
            row.put("_shipments", orderShipments.stream().map(ResourceListEnricher::toShipmentSummaryMap).toList());
            PaymentOrder latestPayment = latestPaymentByOrder.get(order.id());
            row.put("_latestPayment", latestPayment);
            row.put("_latestVoucher", latestVoucherByOrder.get(order.id()));
            InvoiceRequest latestInvoice = latestInvoiceByOrder.get(order.id());
            String invoiceState = latestInvoice != null ? latestInvoice.state() : null;
            row.put("_invoiceState", invoiceState);
            row.put("_latestInvoice", latestInvoice);
            row.put("_allowedActions",
                    computeBuyerAllowedActions(order, orderShipments, latestPayment, invoiceState, now));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private static boolean shouldPreferVoucher(PaymentVoucher candidate, PaymentVoucher current) {
        if (current == null) {
            return true;
        }
        int candRank = voucherRank(candidate.state());
        int curRank = voucherRank(current.state());
        if (candRank != curRank) {
            return candRank > curRank;
        }
        Instant candTime = candidate.submittedAt();
        Instant curTime = current.submittedAt();
        if (!Objects.equals(candTime, curTime)) {
            if (candTime == null) {
                return false;
            }
            if (curTime == null) {
                return true;
            }
            return candTime.isAfter(curTime);
        }
        return candidate.version() > current.version();
    }

    private static int voucherRank(String state) {
        return "PRE_VERIFIED".equals(state) ? 2 : "SUBMITTED".equals(state) ? 1 : 0;
    }

    private static Map<String, String> resolveOrderLineImages(
            TradeOrder order, Map<String, WholesaleOffer> offers, Map<String, ClearanceLot> lots) {
        var images = new LinkedHashMap<String, String>();
        boolean clearance = MarketScene.CLEARANCE.name().equals(order.scene());
        for (OrderLine line : order.lines()) {
            String first = clearance
                    ? firstLotImage(lots.get(line.listingId()))
                    : firstOfferImage(offers.get(line.listingId()));
            if (!first.isEmpty()) {
                images.putIfAbsent(line.listingId(), first);
            }
        }
        return images;
    }

    private static Map<String, Object> toShipmentSummaryMap(Shipment s) {
        var map = new LinkedHashMap<String, Object>();
        map.put("id", s.id());
        map.put("orderId", s.orderId() == null ? "" : s.orderId());
        map.put("merchantId", s.merchantId() == null ? "" : s.merchantId());
        map.put("method", s.method().name());
        map.put("state", s.state());
        map.put("fulfillmentMode", s.fulfillmentMode() == null ? "" : s.fulfillmentMode().name());
        map.put("carrier", s.carrier() == null ? "" : s.carrier());
        map.put("trackingNo", s.trackingNo() == null ? "" : s.trackingNo());
        map.put("previousCarrier", s.previousCarrier() == null ? "" : s.previousCarrier());
        map.put("previousTrackingNo", s.previousTrackingNo() == null ? "" : s.previousTrackingNo());
        map.put("trackingCorrectionCount", s.trackingCorrectionCount() == null ? 0 : s.trackingCorrectionCount());
        map.put("pickupLocation", s.pickupLocation() == null ? "" : s.pickupLocation());
        map.put("quantities", s.quantities() == null ? Map.of() : s.quantities());
        map.put("received", s.received() == null ? Map.of() : s.received());
        map.put("inTransitRefunded", s.inTransitRefunded() == null ? Map.of() : s.inTransitRefunded());
        map.put("pickupExpiresAt", s.pickupExpiresAt());
        map.put("shippedAt", s.shippedAt());
        return map;
    }

    private static List<String> computeBuyerAllowedActions(
            TradeOrder order,
            List<Shipment> shipments,
            PaymentOrder latestPayment,
            String invoiceState,
            Instant now) {
        var actions = new ArrayList<String>();
        TradeOrderState state = order.stateEnum();
        OrderPaymentState payState = order.paymentStateEnum();
        if (state == TradeOrderState.AWAITING_FREIGHT_CONFIRM) {
            actions.add("CONFIRM_FREIGHT");
        }
        if (payState == OrderPaymentState.UNPAID && state.isPayableWindow()) {
            actions.add("PAY");
            if (latestPayment != null && "BANK".equals(latestPayment.channel()) && latestPayment.isPending()) {
                actions.add("UPLOAD_VOUCHER");
            }
        }
        if (payState == OrderPaymentState.UNPAID && state.isCancellableUnpaidWindow()) {
            actions.add("CANCEL");
        }
        if (shipments.stream().anyMatch(s -> "SHIPPED".equals(s.state()) && s.method() == DeliveryMethod.SHIP)) {
            actions.add("CONFIRM_RECEIPT");
        }
        if (state == TradeOrderState.ACTIVE
                && order.refundBudget().held() == 0L
                && shipments.stream().anyMatch(s -> "READY".equals(s.state())
                        && s.method() == DeliveryMethod.PICKUP
                        && s.pickupExpiresAt() != null
                        && now.isBefore(s.pickupExpiresAt()))) {
            actions.add("VIEW_PICKUP_CODE");
        }
        long remainingRefundable = order.totalCents() - order.refundBudget().held() - order.refundBudget().refunded();
        if (payState == OrderPaymentState.PAID && (state.isActive() || state.isCompleted())
                && remainingRefundable > 0L) {
            actions.add("OPEN_AFTERSALES");
        }
        if (payState == OrderPaymentState.PAID && state.isCompleted()
                && (invoiceState == null || "REJECTED".equals(invoiceState))) {
            actions.add("APPLY_INVOICE");
        }
        return actions;
    }

    public ReadPage enrichBuyerInvoices(ReadRepository tx, ReadPage page) {
        var merchantIds = new LinkedHashSet<String>();
        var orderIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            if (raw instanceof InvoiceRequest inv) {
                if (inv.merchantId() != null && !inv.merchantId().isBlank()) {
                    merchantIds.add(inv.merchantId());
                }
                if (inv.orderId() != null && !inv.orderId().isBlank()) {
                    orderIds.add(inv.orderId());
                }
            }
        }
        var merchants = merchantIds.isEmpty() ? Map.<String, Merchant>of() : tx.findAll(Merchant.class, merchantIds);
        var storefronts = merchantIds.isEmpty()
                ? Map.<String, Storefront>of()
                : tx.findAll(Storefront.class, merchantIds);
        var orders = orderIds.isEmpty() ? Map.<String, TradeOrder>of() : tx.findAll(TradeOrder.class, orderIds);
        var enriched = new ArrayList<Object>(page.items().size());
        for (Object raw : page.items()) {
            var inv = (InvoiceRequest) raw;
            var row = recordToMap(inv);
            row.remove("tracksDocumentsFromCreation");
            row.put("redAmountVerificationRequired", inv.requiresRedAmountVerification());
            Merchant merchant = merchants.get(inv.merchantId());
            row.put("_shopName", resolveMerchantDisplayName(merchant, storefronts.get(inv.merchantId())));
            row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
            row.put("_taxPolicy", merchant != null ? merchant.taxPolicy() : null);
            row.put("_order", orders.get(inv.orderId()));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    public ReadPage enrichQuotes(ReadRepository tx, String scope, ReadPage page) {
        var quotes = new ArrayList<Quotation>(page.items().size());
        var lotIds = new LinkedHashSet<String>();
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var quotation = (Quotation) raw;
            quotes.add(quotation);
            lotIds.add(quotation.lotId());
            merchantIds.add(quotation.merchantId());
        }
        var lots = tx.findAll(ClearanceLot.class, lotIds);
        var stockIds = new LinkedHashSet<String>();
        for (var lot : lots.values()) {
            stockIds.add(lot.stockId());
        }
        var inventories = stockIds.isEmpty()
                ? Map.<String, InventoryItem>of()
                : tx.findAll(InventoryItem.class, stockIds);
        Instant now = runtime.now();
        boolean buyerScope = !"platform".equals(scope) && !"merchant".equals(scope);
        var merchants = buyerScope && !merchantIds.isEmpty()
                ? tx.findAll(Merchant.class, merchantIds)
                : Map.<String, Merchant>of();
        var storefronts = buyerScope && !merchantIds.isEmpty()
                ? tx.findAll(Storefront.class, merchantIds)
                : Map.<String, Storefront>of();
        var enriched = new ArrayList<Object>(quotes.size());
        for (var quotation : quotes) {
            var row = recordToMap(quotation);
            var lot = lots.get(quotation.lotId());
            var stock = lot != null ? inventories.get(lot.stockId()) : null;
            int availableStock = stock != null ? stock.available() : 0;
            var validity = quotation.validity(
                    lot != null,
                    lot != null ? lot.version() : -1L,
                    lot != null ? lot.expiresAt() : null,
                    lot != null && lot.isPublished(),
                    availableStock,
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
            if (buyerScope) {
                Merchant merchant = merchants.get(quotation.merchantId());
                row.put("_shopName", resolveMerchantDisplayName(merchant, storefronts.get(quotation.merchantId())));
                row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
                row.put("_firstImage", firstLotImage(lot));
            }
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    public ReadPage enrichAppointments(ReadRepository tx, ReadPage page) {
        return enrichAppointments(tx, "merchant", page);
    }

    public ReadPage enrichAppointments(ReadRepository tx, String scope, ReadPage page) {
        var appointments = new ArrayList<Appointment>(page.items().size());
        var lotIds = new LinkedHashSet<String>();
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var appointment = (Appointment) raw;
            appointments.add(appointment);
            lotIds.add(appointment.lotId());
            merchantIds.add(appointment.merchantId());
        }
        var lots = tx.findAll(ClearanceLot.class, lotIds);
        var stockIds = new LinkedHashSet<String>();
        for (var lot : lots.values()) {
            stockIds.add(lot.stockId());
        }
        var inventories = stockIds.isEmpty()
                ? Map.<String, InventoryItem>of()
                : tx.findAll(InventoryItem.class, stockIds);
        boolean buyerScope = !"platform".equals(scope) && !"merchant".equals(scope);
        var merchants = buyerScope && !merchantIds.isEmpty()
                ? tx.findAll(Merchant.class, merchantIds)
                : Map.<String, Merchant>of();
        var storefronts = buyerScope && !merchantIds.isEmpty()
                ? tx.findAll(Storefront.class, merchantIds)
                : Map.<String, Storefront>of();
        Instant now = runtime.now();
        var enriched = new ArrayList<Object>(appointments.size());
        for (var appointment : appointments) {
            var row = recordToMap(appointment);
            var lot = lots.get(appointment.lotId());
            var stock = lot != null ? inventories.get(lot.stockId()) : null;
            int availableStock = stock != null ? stock.available() : 0;
            var validity = appointment.validity(
                    lot != null,
                    lot != null ? lot.expiresAt() : null,
                    lot != null && lot.isPublished(),
                    availableStock,
                    now);
            row.put("_lotTitle", lot != null ? lot.title() : "");
            row.put("_effectiveState", validity.effectiveState());
            row.put("_expired", validity.expired());
            row.put("_invalidReason", validity.invalidReason());
            row.put("_actionable", validity.actionable());
            if (buyerScope) {
                Merchant merchant = merchants.get(appointment.merchantId());
                row.put("_shopName", resolveMerchantDisplayName(merchant, storefronts.get(appointment.merchantId())));
                row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
                row.put("_firstImage", firstLotImage(lot));
            }
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    public ReadPage enrichAfterSales(ReadRepository tx, Actor actor, ReadPage page, boolean platform) {
        return enrichAfterSales(tx, actor, platform ? "platform" : "merchant", page);
    }

    public ReadPage enrichAfterSales(ReadRepository tx, Actor actor, String scope, ReadPage page) {
        var cases = new ArrayList<AfterSalesCase>(page.items().size());
        var orderIds = new LinkedHashSet<String>();
        var refundIds = new LinkedHashSet<String>();
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var afterSales = (AfterSalesCase) raw;
            cases.add(afterSales);
            orderIds.add(afterSales.orderId());
            refundIds.add("refund_" + afterSales.id());
            merchantIds.add(afterSales.merchantId());
        }
        var orders = tx.findAll(TradeOrder.class, orderIds);
        var refunds = tx.findAll(RefundOrder.class, refundIds);
        boolean buyerScope = !"platform".equals(scope) && !"merchant".equals(scope);
        var merchants = buyerScope && !merchantIds.isEmpty()
                ? tx.findAll(Merchant.class, merchantIds)
                : Map.<String, Merchant>of();
        var storefronts = buyerScope && !merchantIds.isEmpty()
                ? tx.findAll(Storefront.class, merchantIds)
                : Map.<String, Storefront>of();
        AccessContext accessContext = authorization.accessContext(tx, actor);
        boolean platformCanSeeCost = accessContext.admin()
                || accessContext.platformRoles().contains(PermissionCatalog.ROLE_ADMIN)
                || accessContext.platformPermissions().contains(PermissionCatalog.PLATFORM_RECONCILIATION_READ);
        boolean platformOrderOps = accessContext.platformPermissions().contains(PermissionCatalog.PLATFORM_ORDER_READ)
                || accessContext.platformPermissions().contains(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
        var canSeeRawOrderByMerchant = new HashMap<String, Boolean>();
        var enriched = new ArrayList<Object>(cases.size());
        for (var afterSales : cases) {
            var row = recordToMap(afterSales);
            var order = orders.get(afterSales.orderId());
            TradeOrder visibleOrder = order;
            if (order != null) {
                boolean merchantReader = canSeeRawOrderByMerchant.computeIfAbsent(
                        order.merchantId(),
                        merchantId -> hasAnyMerchantPermission(
                                accessContext, merchantId, MERCHANT_ORDER_READ_PERMISSIONS));
                if (!merchantReader && !order.ownerId().equals(actor.userId())) {
                    visibleOrder = maskingPolicy.maskOrderForAfterSales(
                            order, actor, false, platformCanSeeCost, platformOrderOps);
                } else {
                    visibleOrder = maskingPolicy.maskOrderForAfterSales(order, actor, merchantReader, false, false);
                }
            }
            row.put("_order", visibleOrder);
            row.put("_refund", refunds.get("refund_" + afterSales.id()));
            if (buyerScope) {
                Merchant merchant = merchants.get(afterSales.merchantId());
                row.put("_shopName", resolveMerchantDisplayName(merchant, storefronts.get(afterSales.merchantId())));
                row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
            }
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private static String firstLotImage(ClearanceLot lot) {
        if (lot == null || lot.disclosure() == null || lot.disclosure().images() == null
                || lot.disclosure().images().isEmpty()) {
            return "";
        }
        String first = lot.disclosure().images().get(0);
        return first == null ? "" : first;
    }

    private static String firstOfferImage(WholesaleOffer offer) {
        if (offer == null || offer.images() == null || offer.images().isEmpty()) {
            return "";
        }
        String first = offer.images().get(0);
        return first == null ? "" : first;
    }

    public static String resolveMerchantDisplayName(Merchant merchant, Storefront storefront) {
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
