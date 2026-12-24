package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.operations.AdminJobRunResponseDTO;
import com.yifulu.market.api.dto.cart.CartViewResponseDTO;
import com.yifulu.market.api.dto.catalog.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.operations.CommandReceiptResponseDTO;
import com.yifulu.market.api.dto.operations.DashboardResponseDTO;
import com.yifulu.market.api.dto.identity.IdentityMeResponseDTO;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupPreviewResponseDTO;
import com.yifulu.market.api.dto.operations.PiiEncryptionStatusResponseDTO;
import com.yifulu.market.api.dto.operations.ReencryptPiiResponseDTO;
import com.yifulu.market.api.dto.merchant.ShopResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierApiKeyResponseDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierReconciliationReportResponseDTO;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.operations.CommandReceiptQueryService;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.cases.operations.PlatformMaintenanceCases;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.merchant.SupplierReconciliationQueryService;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** 专用只读与运维视图到 {@code market-api} 强类型顶层 {@code *ResponseDTO} 的无框架纯 JDK 映射器。 */
public final class SpecialResponseMapper {
    private SpecialResponseMapper() {
    }

    public static ShopResponseDTO toShop(CatalogQueryService.ShopView view) {
        return new ShopResponseDTO(
                view.merchantId(),
                view.sellerType(),
                view.legalName(),
                view.shopName(),
                view.logoRef(),
                view.intro(),
                view.servicePhone(),
                view.pickupAddress(),
                view.categories(),
                view.pickupPoints().stream().map(SpecialResponseMapper::toPickupPoint).toList(),
                CommandResponseMapper.from(view.taxPolicy()),
                view.readinessState(),
                view.readinessMissingItems());
    }

    public static ShopResponseDTO.PickupPointDTO toPickupPoint(CatalogQueryService.PickupPointView view) {
        return new ShopResponseDTO.PickupPointDTO(
                view.id(),
                view.merchantId(),
                view.name(),
                view.address(),
                view.contactPhone(),
                view.businessHours(),
                view.supportsHeavyClearance());
    }

    public static PageResponseDTO<CatalogItemResponseDTO> toCatalogPage(ReadPage page) {
        List<CatalogItemResponseDTO> items = page.items().stream()
                .map(item -> toCatalogItem((CatalogItemView) item))
                .toList();
        return new PageResponseDTO<>(items, page.nextCursor());
    }

    public static CatalogItemResponseDTO toCatalogItem(CatalogItemView view) {
        List<ShopResponseDTO.PickupPointDTO> pickupPoints = view.pickupPoints() == null
                ? null
                : view.pickupPoints().stream().map(SpecialResponseMapper::toPickupPoint).toList();
        if (view instanceof CatalogItemView.ClearanceView clearance) {
            List<CatalogItemResponseDTO.PublicAssetDTO> assets = clearance.assets().stream()
                    .map(a -> new CatalogItemResponseDTO.PublicAssetDTO(
                            a.name(), a.quantity(), a.unit(), a.assetRef(), a.allocatedPriceCents()))
                    .toList();
            return new CatalogItemResponseDTO(
                    clearance.id(),
                    clearance.scene(),
                    clearance.merchantId(),
                    clearance.merchantName(),
                    clearance.sellerType(),
                    clearance.listingVersion(),
                    clearance.available(),
                    clearance.availability(),
                    clearance.title(),
                    clearance.category(),
                    clearance.saleMode(),
                    clearance.priceCents(),
                    null,
                    clearance.minPurchaseTotalCents(),
                    null,
                    null,
                    clearance.negotiable(),
                    CommandResponseMapper.from(clearance.disclosure()),
                    assets,
                    clearance.deliveryMethods(),
                    clearance.deliveryFeeCents(),
                    GovernanceResponseMapper.from(clearance.freightPolicy()),
                    clearance.fulfillmentMode(),
                    clearance.contentVersion(),
                    clearance.expiresAt(),
                    null,
                    null,
                    null,
                    clearance.unit(),
                    clearance.baseUnit(),
                    clearance.unitsPerPackage(),
                    clearance.packagingSpecText(),
                    clearance.referenceBaseUnitPriceText(),
                    clearance.supportsSingleUnit(),
                    clearance.supportsSampleBuy(),
                    null,
                    null,
                    clearance.supportsMixedBatch(),
                    clearance.supportsInspection(),
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    pickupPoints,
                    null);
        }
        CatalogItemView.WholesaleView wholesale = (CatalogItemView.WholesaleView) view;
        List<CatalogItemResponseDTO.SiblingSkuDTO> siblings = wholesale.siblingSkus() == null
                ? null
                : wholesale.siblingSkus().stream().map(SpecialResponseMapper::toSiblingSku).toList();
        return new CatalogItemResponseDTO(
                wholesale.id(),
                wholesale.scene(),
                wholesale.merchantId(),
                wholesale.merchantName(),
                wholesale.sellerType(),
                wholesale.listingVersion(),
                wholesale.available(),
                wholesale.availability(),
                wholesale.title(),
                wholesale.category(),
                null,
                wholesale.priceCents(),
                wholesale.moqUnitPriceCents(),
                wholesale.minPurchaseTotalCents(),
                wholesale.lowestUnitPriceCents(),
                wholesale.mixedMoqWaivable(),
                null,
                null,
                null,
                wholesale.deliveryMethods(),
                wholesale.deliveryFeeCents(),
                GovernanceResponseMapper.from(wholesale.freightPolicy()),
                wholesale.fulfillmentMode(),
                wholesale.contentVersion(),
                null,
                wholesale.spuId(),
                wholesale.skuCode(),
                wholesale.specs(),
                wholesale.unit(),
                wholesale.baseUnit(),
                wholesale.unitsPerPackage(),
                wholesale.packagingSpecText(),
                wholesale.referenceBaseUnitPriceText(),
                wholesale.supportsSingleUnit(),
                wholesale.supportsSampleBuy(),
                wholesale.sampleUnitPriceCents(),
                wholesale.maxSampleQty(),
                wholesale.supportsMixedBatch(),
                wholesale.supportsInspection(),
                wholesale.minOrderQty(),
                wholesale.purchaseStep(),
                wholesale.tiers().stream().map(CommandResponseMapper::from).toList(),
                wholesale.mixedGroupId(),
                wholesale.mixedPolicy() == null ? null : CommandResponseMapper.from(wholesale.mixedPolicy()),
                wholesale.description(),
                wholesale.images(),
                pickupPoints,
                siblings);
    }

    private static CatalogItemResponseDTO.SiblingSkuDTO toSiblingSku(CatalogItemView.SiblingSkuView sku) {
        return new CatalogItemResponseDTO.SiblingSkuDTO(
                sku.listingId(),
                sku.offerId(),
                sku.skuCode(),
                sku.title(),
                sku.specs(),
                sku.unit(),
                sku.baseUnit(),
                sku.unitsPerPackage(),
                sku.packagingSpecText(),
                sku.referenceBaseUnitPriceText(),
                sku.supportsSingleUnit(),
                sku.supportsSampleBuy(),
                sku.sampleUnitPriceCents(),
                sku.maxSampleQty(),
                sku.supportsMixedBatch(),
                sku.supportsInspection(),
                sku.minOrderQty(),
                sku.purchaseStep(),
                sku.tiers().stream().map(CommandResponseMapper::from).toList(),
                sku.priceCents(),
                sku.moqUnitPriceCents(),
                sku.minPurchaseTotalCents(),
                sku.lowestUnitPriceCents(),
                sku.mixedMoqWaivable(),
                sku.mixedGroupId(),
                sku.fulfillmentMode(),
                sku.deliveryFeeCents(),
                sku.available(),
                sku.availability());
    }

    public static IdentityMeResponseDTO toIdentityMe(IdentityQueryService.IdentityView view) {
        return new IdentityMeResponseDTO(
                view.id(),
                view.login(),
                view.phone(),
                view.workspaces(),
                view.platformRoles(),
                view.permissions(),
                view.platformRevision(),
                view.merchants().stream()
                        .map(m -> new IdentityMeResponseDTO.MerchantScopeDTO(
                                m.id(),
                                m.name(),
                                m.state(),
                                m.sellerType(),
                                m.owner(),
                                m.roles(),
                                m.permissions(),
                                m.revision()))
                        .toList(),
                view.suppliers().stream()
                        .map(s -> new IdentityMeResponseDTO.SupplierScopeDTO(
                                s.id(), s.merchantId(), s.name(), s.state()))
                        .toList());
    }

    @SuppressWarnings("unchecked")
    public static DashboardResponseDTO toDashboard(Map<String, Object> raw) {
        Map<String, String> defs = (Map<String, String>) raw.getOrDefault("metricDefinitions", Map.of());
        var metricDefs = new DashboardResponseDTO.MetricDefinitionsDTO(
                defs.get("ordersCreated"),
                defs.get("paidOrders"),
                defs.get("paidGmvCents"),
                defs.get("refundedCents"),
                defs.get("netPaidCents"),
                defs.get("confirmedPaymentCents"));

        Map<String, DashboardResponseDTO.DailyPaidSummaryDTO> paidByDay = null;
        if (raw.containsKey("paidByDay")) {
            var rawDaily = (Map<String, Map<String, Object>>) raw.get("paidByDay");
            paidByDay = new TreeMap<>();
            for (var entry : rawDaily.entrySet()) {
                Map<String, Object> dayVals = entry.getValue();
                paidByDay.put(entry.getKey(), new DashboardResponseDTO.DailyPaidSummaryDTO(
                        asLong(dayVals.get("paidOrders")),
                        asLong(dayVals.get("paidGmvCents"))));
            }
        }

        Map<String, Long> ordersByState = null;
        if (raw.containsKey("ordersByState")) {
            var rawStates = (Map<String, Object>) raw.get("ordersByState");
            ordersByState = new TreeMap<>();
            for (var entry : rawStates.entrySet()) {
                ordersByState.put(entry.getKey(), asLong(entry.getValue()));
            }
        }

        Map<String, Long> publishedByCategory = null;
        if (raw.containsKey("publishedByCategory")) {
            var rawCategories = (Map<String, Object>) raw.get("publishedByCategory");
            publishedByCategory = new TreeMap<>();
            for (var entry : rawCategories.entrySet()) {
                publishedByCategory.put(entry.getKey(), asLong(entry.getValue()));
            }
        }

        return new DashboardResponseDTO(
                (String) raw.get("scope"),
                (String) raw.get("merchantId"),
                (String) raw.get("window"),
                (Instant) raw.get("windowStart"),
                (Instant) raw.get("generatedAt"),
                metricDefs,
                paidByDay,
                ordersByState,
                optionalLong(raw, "ordersCreated"),
                optionalLong(raw, "paidOrders"),
                optionalLong(raw, "paidGmvCents"),
                optionalLong(raw, "refundedCents"),
                optionalLong(raw, "netPaidCents"),
                optionalLong(raw, "confirmedPaymentCents"),
                optionalLong(raw, "pendingPayments"),
                optionalLong(raw, "pendingInvoices"),
                optionalLong(raw, "pendingRedFlushVerifications"),
                optionalLong(raw, "pendingPaymentOrders"),
                optionalLong(raw, "pendingMerchantReviews"),
                optionalLong(raw, "activeMerchants"),
                optionalLong(raw, "suspendedMerchants"),
                optionalLong(raw, "pendingListingReviews"),
                optionalLong(raw, "pendingClearanceReviews"),
                optionalLong(raw, "pendingWholesaleReviews"),
                optionalLong(raw, "publishedClearanceListings"),
                optionalLong(raw, "publishedWholesaleListings"),
                publishedByCategory,
                optionalLong(raw, "suspendedListings"),
                optionalLong(raw, "pendingBankVouchers"),
                optionalLong(raw, "closingOrders"),
                optionalLong(raw, "paymentExceptions"),
                optionalLong(raw, "disputedAfterSales"),
                optionalLong(raw, "pendingRefunds"),
                optionalLong(raw, "reconciliationMismatches"),
                optionalLong(raw, "publishedListings"),
                optionalLong(raw, "pendingListings"),
                optionalLong(raw, "lowStockItems"),
                optionalLong(raw, "pendingShipments"),
                optionalLong(raw, "pendingQuotes"),
                optionalLong(raw, "pendingAppointments"),
                optionalLong(raw, "pendingAfterSales"),
                optionalLong(raw, "pendingPay"),
                optionalLong(raw, "pendingReceive"),
                optionalLong(raw, "pendingPickup"),
                optionalLong(raw, "invoiceCount"));
    }

    public static CartViewResponseDTO toCartView(CatalogQueryService.CartView view) {
        return new CartViewResponseDTO(
                view.id(),
                view.version(),
                view.ownerId(),
                view.items().stream().map(CommandResponseMapper::from).toList(),
                view.merchantGroups().stream().map(SpecialResponseMapper::toCartMerchantGroup).toList());
    }

    private static CartViewResponseDTO.CartMerchantGroupDTO toCartMerchantGroup(
            CatalogQueryService.CartMerchantGroupView group) {
        return new CartViewResponseDTO.CartMerchantGroupDTO(
                group.merchantId(),
                group.merchantName(),
                group.sellerType(),
                group.merchantActive(),
                group.lines().stream().map(SpecialResponseMapper::toCartLine).toList(),
                group.mixedProgress().stream().map(SpecialResponseMapper::toMixedProgress).toList(),
                group.selectedCount(),
                group.selectedGoodsCents(),
                group.canCheckout());
    }

    private static CartViewResponseDTO.CartLineDTO toCartLine(CatalogQueryService.CartLineView line) {
        if (line instanceof CatalogQueryService.PricedCartLineView priced) {
            return new CartViewResponseDTO.CartLineDTO(
                    priced.listingId(),
                    priced.merchantId(),
                    priced.quantity(),
                    priced.seenVersion(),
                    priced.selected(),
                    priced.title(),
                    priced.skuCode(),
                    priced.spuId(),
                    priced.specs(),
                    priced.unit(),
                    priced.minOrderQty(),
                    priced.purchaseStep(),
                    priced.matchedTierThreshold(),
                    priced.unitPriceCents(),
                    priced.lineSubtotalCents(),
                    priced.available(),
                    priced.mixedGroupId(),
                    priced.waiveSkuMinimum(),
                    priced.purchasable(),
                    priced.versionChanged(),
                    priced.statusCode(),
                    priced.deliveryMethods(),
                    priced.firstImage());
        }
        return new CartViewResponseDTO.CartLineDTO(
                line.listingId(),
                line.merchantId(),
                line.quantity(),
                line.seenVersion(),
                line.selected(),
                line.title(),
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                line.purchasable(),
                null,
                line.statusCode(),
                null,
                null);
    }

    private static CartViewResponseDTO.MixedBatchProgressDTO toMixedProgress(
            CatalogQueryService.MixedBatchProgressView progress) {
        return new CartViewResponseDTO.MixedBatchProgressDTO(
                progress.mixedGroupId(),
                progress.thresholdType(),
                progress.minimum(),
                progress.current(),
                progress.shortfall(),
                progress.satisfied(),
                progress.waiveSkuMinimum(),
                progress.skuMinimumWaived(),
                progress.quantityUnit(),
                progress.unitConflict());
    }

    public static CommandReceiptResponseDTO toCommandReceipt(CommandReceiptQueryService.CommandReceiptView view) {
        return new CommandReceiptResponseDTO(
                view.status(),
                view.command(),
                view.idempotencyKey(),
                view.resultId(),
                view.resultType(),
                view.resultState(),
                view.quoteStatus(),
                view.committedAt(),
                view.serverNow());
    }

    public static SupplierReconciliationReportResponseDTO toSupplierReconciliation(
            SupplierReconciliationQueryService.ReconciliationReport report) {
        var s = report.summary();
        var summaryDto = new SupplierReconciliationReportResponseDTO.ReportSummaryDTO(
                s.rowCount(),
                s.orderedQty(),
                s.shippedQty(),
                s.receivedQty(),
                s.refundedQty(),
                s.pendingAttributionQty(),
                s.pendingUnshippedQty(),
                s.shippableQty(),
                s.netShippedQty(),
                s.netReceivedQty(),
                s.estimatedShippedCostCents(),
                s.estimatedReceivedCostCents(),
                s.refundedOrderCount());
        var rowDtos = report.rows().stream()
                .map(r -> new SupplierReconciliationReportResponseDTO.ReportRowDTO(
                        r.dispatchId(),
                        r.merchantId(),
                        r.supplierId(),
                        r.supplierName(),
                        r.orderId(),
                        r.scene(),
                        r.lineId(),
                        r.title(),
                        r.supplierSkuCode(),
                        r.orderedQty(),
                        r.shippedQty(),
                        r.receivedQty(),
                        r.refundedQty(),
                        r.pendingAttributionQty(),
                        r.pendingUnshippedQty(),
                        r.shippableQty(),
                        r.netShippedQty(),
                        r.netReceivedQty(),
                        r.unitCostCents(),
                        r.shippedCostCents(),
                        r.receivedCostCents(),
                        r.dispatchState(),
                        r.orderState(),
                        r.paymentState(),
                        r.trackingSummary(),
                        r.createdAt()))
                .toList();
        return new SupplierReconciliationReportResponseDTO(
                report.merchantId(),
                report.supplierId(),
                report.generatedAt(),
                summaryDto,
                rowDtos);
    }

    public static SupplierApiKeyResponseDTO toSupplierApiKey(SupplierCases.SupplierApiKeyView view) {
        return new SupplierApiKeyResponseDTO(view.supplierId(), view.apiKeyPrefix(), view.apiKey());
    }

    public static PickupPreviewResponseDTO toPickupPreview(FulfillmentCases.PickupLookupView view) {
        return new PickupPreviewResponseDTO(
                view.shipmentId(),
                view.orderId(),
                view.merchantId(),
                view.receiver(),
                view.phone(),
                view.pickupLocation(),
                view.pickupExpiresAt(),
                view.lines().stream()
                        .map(l -> new PickupPreviewResponseDTO.PickupLineDTO(
                                l.lineId(), l.title(), l.shipmentQty(), l.orderedQty(), l.receivedQty()))
                        .toList(),
                view.willCompleteOrder());
    }

    public static AdminJobRunResponseDTO toAdminJobRun(PlatformMaintenanceCases.AdminJobRunResult result) {
        var wx = result.wechatSweep();
        var ship = result.wechatShippingSweep();
        return new AdminJobRunResponseDTO(
                result.expiredOrders(),
                result.deliveredEvents(),
                new AdminJobRunResponseDTO.WechatSweepDTO(
                        wx.getOrDefault("checked", 0),
                        wx.getOrDefault("failures", 0),
                        wx.getOrDefault("abnormalRefunds", 0)),
                new AdminJobRunResponseDTO.WechatShippingSweepDTO(
                        ship.getOrDefault("synced", 0),
                        ship.getOrDefault("failed", 0),
                        ship.getOrDefault("skipped", 0)));
    }

    public static PiiEncryptionStatusResponseDTO toPiiEncryptionStatus(
            PlatformMaintenanceCases.PiiEncryptionStatusView view) {
        return new PiiEncryptionStatusResponseDTO(
                view.sensitiveTypeCount(),
                view.unencryptedCount(),
                view.staleKeyCount(),
                view.activeKeyId(),
                view.allowPlaintextRead(),
                view.fullyEncrypted());
    }

    public static ReencryptPiiResponseDTO toReencryptPii(PlatformMaintenanceCases.RotationResult result) {
        return new ReencryptPiiResponseDTO(
                result.reencrypted(),
                result.batchLimit(),
                result.remainingUnencrypted(),
                result.remainingStaleKey(),
                result.activeKeyId());
    }

    private static Long optionalLong(Map<String, Object> raw, String key) {
        Object val = raw.get(key);
        return val == null ? null : asLong(val);
    }

    private static long asLong(Object val) {
        return ((Number) val).longValue();
    }
}
