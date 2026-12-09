package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.FinanceOrderResponseDTO;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import static com.yifulu.market.trigger.ReadContracts.DISCLOSURE;
import static com.yifulu.market.trigger.ReadContracts.ITEM;
import static com.yifulu.market.trigger.ReadContracts.MIXED_BATCH_POLICY;
import static com.yifulu.market.trigger.ReadContracts.TEXTS;
import static com.yifulu.market.trigger.ReadContracts.TIER;
import static com.yifulu.market.trigger.ResponseShape.FLAG;
import static com.yifulu.market.trigger.ResponseShape.INTEGER;
import static com.yifulu.market.trigger.ResponseShape.TEXT;
import static com.yifulu.market.trigger.ResponseShape.TIME;
import static com.yifulu.market.trigger.ResponseShape.alternatives;
import static com.yifulu.market.trigger.ResponseShape.dictionary;
import static com.yifulu.market.trigger.ResponseShape.dto;
import static com.yifulu.market.trigger.ResponseShape.fields;
import static com.yifulu.market.trigger.ResponseShape.list;

final class SpecialModels {
    private SpecialModels() {
    }

    static final ResponseShape POINT = fields()
            .add(TEXT, "id merchantId name address contactPhone businessHours")
            .build();

    static final ResponseShape SHOP = fields()
            .add(TEXT, "merchantId sellerType legalName shopName logoRef intro servicePhone pickupAddress")
            .add(TEXTS, "categories")
            .add(list(POINT), "pickupPoints")
            .build();

    static final ResponseShape SKU = fields()
            .add(TEXT, "listingId offerId skuCode title unit mixedGroupId fulfillmentMode availability")
            .add(INTEGER, "minOrderQty purchaseStep priceCents deliveryFeeCents available")
            .add(dictionary(TEXT), "specs")
            .add(list(TIER), "tiers")
            .build();

    static final ResponseShape PUBLIC_ASSET = fields()
            .add(TEXT, "name unit")
            .add(INTEGER, "quantity")
            .build();

    static final ResponseShape CATALOG_ITEM = fields()
            .add(TEXT,
                    "id scene merchantId merchantName sellerType availability title category saleMode fulfillmentMode spuId skuCode unit mixedGroupId description")
            .add(INTEGER,
                    "listingVersion available priceCents deliveryFeeCents contentVersion minOrderQty purchaseStep")
            .add(FLAG, "negotiable")
            .add(DISCLOSURE, "disclosure")
            .add(list(PUBLIC_ASSET), "assets")
            .add(TEXTS, "deliveryMethods images")
            .add(TIME, "expiresAt")
            .add(dictionary(TEXT), "specs")
            .add(list(TIER), "tiers")
            .add(MIXED_BATCH_POLICY, "mixedPolicy")
            .add(list(POINT), "pickupPoints")
            .add(list(SKU), "siblingSkus")
            .build();

    static final ResponseShape CART_LINE = fields()
            .add(TEXT, "listingId merchantId title statusCode skuCode spuId unit mixedGroupId")
            .add(INTEGER,
                    "quantity seenVersion minOrderQty purchaseStep matchedTierThreshold unitPriceCents lineSubtotalCents available")
            .add(FLAG, "selected purchasable versionChanged")
            .add(dictionary(TEXT), "specs")
            .add(TEXTS, "deliveryMethods")
            .build();

    static final ResponseShape PROGRESS = fields()
            .add(TEXT, "mixedGroupId thresholdType quantityUnit")
            .add(INTEGER, "minimum current shortfall")
            .add(FLAG, "satisfied waiveSkuMinimum skuMinimumWaived unitConflict")
            .build();

    static final ResponseShape CART_GROUP = fields()
            .add(TEXT, "merchantId merchantName sellerType")
            .add(FLAG, "merchantActive canCheckout")
            .add(INTEGER, "selectedCount selectedGoodsCents")
            .add(list(CART_LINE), "lines")
            .add(list(PROGRESS), "mixedProgress")
            .build();

    static final ResponseShape CART_VIEW = fields()
            .add(TEXT, "id ownerId")
            .add(INTEGER, "version")
            .add(list(ITEM), "items")
            .add(list(CART_GROUP), "merchantGroups")
            .build();

    static final ResponseShape MERCHANT_SCOPE = fields()
            .add(TEXT, "id name state sellerType")
            .add(FLAG, "owner")
            .add(TEXTS, "roles permissions")
            .add(INTEGER, "revision")
            .build();

    static final ResponseShape SUPPLIER_SCOPE = fields()
            .add(TEXT, "id merchantId name state")
            .build();

    static final ResponseShape ME = fields()
            .add(TEXT, "id login")
            .add(TEXTS, "workspaces platformRoles permissions")
            .add(INTEGER, "platformRevision")
            .add(list(MERCHANT_SCOPE), "merchants")
            .add(list(SUPPLIER_SCOPE), "suppliers")
            .build();

    static final ResponseShape BANK_PAYEE = fields()
            .add(TEXT, "accountName bankBranch accountNo")
            .add(FLAG, "simulated")
            .build();

    static final ResponseShape HEALTH = fields()
            .add(TEXT,
                    "status storageStatus diskStatus schedulerStatus wechatPayMode wechatShippingMode logisticsTrackingProvider waybillProvider")
            .add(FLAG,
                    "liveMode testPayments bankTransfer wechatLogin wechatPayments wechatPaySimulator wechatShippingUpload wechatShippingSimulator logisticsTrackingConfigured waybillConfigured pcStorefrontEnabled")
            .add(TEXTS, "enabledScenes allowedSellerTypes")
            .add(BANK_PAYEE, "bankPayee")
            .build();

    static final ResponseShape METRICS = fields()
            .add(TEXT, "ordersCreated paidOrders paidGmvCents refundedCents netPaidCents confirmedPaymentCents")
            .build();

    static final ResponseShape DASHBOARD = fields()
            .add(TEXT, "scope merchantId window")
            .add(TIME, "windowStart generatedAt")
            .add(METRICS, "metricDefinitions")
            .add(dictionary(fields().add(INTEGER, "paidOrders paidGmvCents").build()), "paidByDay")
            .add(dictionary(INTEGER), "ordersByState")
            .add(INTEGER,
                    "ordersCreated paidOrders paidGmvCents refundedCents netPaidCents confirmedPaymentCents pendingPayments pendingInvoices pendingRedFlushVerifications pendingPaymentOrders pendingMerchantReviews activeMerchants suspendedMerchants pendingListingReviews pendingClearanceReviews pendingWholesaleReviews publishedClearanceListings publishedWholesaleListings suspendedListings pendingBankVouchers closingOrders paymentExceptions disputedAfterSales pendingRefunds reconciliationMismatches publishedListings pendingListings lowStockItems pendingShipments pendingQuotes pendingAppointments pendingAfterSales")
            .build();

    static final ResponseShape REPORT_LINE = fields()
            .add(TEXT,
                    "dispatchId merchantId supplierId supplierName orderId scene lineId title supplierSkuCode dispatchState orderState paymentState trackingSummary")
            .add(TIME, "createdAt")
            .add(INTEGER,
                    "orderedQty shippedQty receivedQty refundedQty netShippedQty netReceivedQty pendingAttributionQty pendingUnshippedQty shippableQty")
            .add(INTEGER.nullable(), "unitCostCents shippedCostCents receivedCostCents")
            .build();

    static final ResponseShape REPORT_TOTAL = fields()
            .add(INTEGER,
                    "rowCount orderedQty shippedQty receivedQty refundedQty netShippedQty netReceivedQty pendingAttributionQty pendingUnshippedQty shippableQty refundedOrderCount")
            .add(INTEGER.nullable(), "estimatedShippedCostCents estimatedReceivedCostCents")
            .build();

    static final ResponseShape REPORT = fields()
            .add(TEXT, "merchantId supplierId")
            .add(TIME, "generatedAt")
            .add(REPORT_TOTAL, "summary")
            .add(list(REPORT_LINE), "rows")
            .build();

    static final ResponseShape KEY = fields()
            .add(TEXT, "supplierId apiKeyPrefix apiKey")
            .build();

    static final ResponseShape PICKUP_LINE = fields()
            .add(TEXT, "lineId title")
            .add(INTEGER, "shipmentQty orderedQty receivedQty")
            .build();

    static final ResponseShape PICKUP = fields()
            .add(TEXT, "shipmentId orderId merchantId receiver phone pickupLocation")
            .add(TIME, "pickupExpiresAt")
            .add(list(PICKUP_LINE), "lines")
            .add(FLAG, "willCompleteOrder")
            .build();

    static final ResponseShape CODE = fields()
            .add(TEXT, "code")
            .build();

    static final ResponseShape LOGOUT = fields()
            .add(FLAG, "loggedOut")
            .build();

    static final ResponseShape WX_SWEEP = fields()
            .add(INTEGER, "checked failures abnormalRefunds")
            .build();

    static final ResponseShape SHIP_SWEEP = fields()
            .add(INTEGER, "synced failed skipped")
            .build();

    static final ResponseShape JOBS = fields()
            .add(INTEGER, "expiredOrders deliveredEvents")
            .add(WX_SWEEP, "wechatSweep")
            .add(SHIP_SWEEP, "wechatShippingSweep")
            .build();

    static final ResponseShape PII_STATUS = fields()
            .add(INTEGER, "sensitiveTypeCount unencryptedCount staleKeyCount")
            .add(TEXT, "activeKeyId")
            .add(FLAG, "allowPlaintextRead fullyEncrypted")
            .build();

    static final ResponseShape REENCRYPT = fields()
            .add(INTEGER, "reencrypted batchLimit remainingUnencrypted remainingStaleKey")
            .add(TEXT, "activeKeyId")
            .build();

    static final ResponseShape COMMAND_RECEIPT = fields()
            .add(TEXT, "status command idempotencyKey")
            .add(TEXT.nullable(), "resultId resultType resultState quoteStatus")
            .add(TIME.nullable(), "committedAt")
            .add(TIME, "serverNow")
            .require("status command idempotencyKey serverNow")
            .build();

    private static final ResponseShape BUYER_CLOSE = dto(TradeOrderResponseDTO.class);
    private static final ResponseShape FINANCE_CLOSE = dto(FinanceOrderResponseDTO.class);
    static final ResponseShape CLOSED_ORDER = alternatives(
            v -> v instanceof TradeOrderResponseDTO ? BUYER_CLOSE : FINANCE_CLOSE,
            BUYER_CLOSE, FINANCE_CLOSE);
}
