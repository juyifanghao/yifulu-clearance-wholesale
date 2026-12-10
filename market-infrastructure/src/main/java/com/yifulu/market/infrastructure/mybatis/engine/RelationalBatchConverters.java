package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ListingRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferSpecRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferTierRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesEvidenceRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesTimelineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceDocumentRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationMismatchRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeMyBatisSupport;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderLineRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * 批量水合行记录到领域聚合的纯转换器（严格复刻各领域仓储的 AAD 字段解密、UTC 时间还原与子表聚合语义）。
 */
final class RelationalBatchConverters {
    private RelationalBatchConverters() {
    }

    static TradeOrder toTradeOrder(
            FieldCryptoSupport crypto, TradeOrderRow header, List<TradeOrderLineRow> lineRows) {
        Delivery delivery = TradeMyBatisSupport.decryptDelivery(
                crypto, "trade_order", header.id(), header.deliveryMethod(),
                header.receiverEnc(), header.phoneEnc(), header.addressEnc(),
                header.pickupPointId(), header.pickupPointName(),
                header.pickupPointPhoneEnc(), header.pickupPointHours());
        String payeeRef = crypto.decryptField("trade_order", header.id(), "payee_ref_enc", header.payeeRefEnc());
        var lines = new ArrayList<OrderLine>(lineRows.size());
        var shipped = new TreeMap<String, Integer>();
        var received = new TreeMap<String, Integer>();
        for (TradeOrderLineRow row : lineRows) {
            lines.add(toOrderLine(row));
            putPositiveInt(shipped, row.lineId(), row.shippedQty());
            putPositiveInt(received, row.lineId(), row.receivedQty());
        }
        return new TradeOrder(
                header.id(), header.version(), header.ownerId(), header.merchantId(), header.scene(),
                lines, header.goodsCents(), header.freightCents(), header.totalCents(),
                delivery, payeeRef, header.state(), header.paymentState(),
                shipped, received, toRefundBudget(header, lineRows),
                toInstant(header.createdAt()), toInstant(header.expiresAt()), header.sellerType());
    }

    static PaymentOrder toPaymentOrder(FieldCryptoSupport crypto, PaymentOrderRow row) {
        String id = row.id();
        String payeeRef = crypto.decryptField("payment_order", id, "payee_ref_enc", row.payeeRefEnc());
        String payerOpenId = row.payerOpenIdEnc() == null
                ? ""
                : crypto.decryptField("payment_order", id, "payer_open_id_enc", row.payerOpenIdEnc());
        return new PaymentOrder(
                id, row.version(), row.ownerId(), row.merchantId(), row.orderId(), row.channel(),
                payeeRef, row.amountCents(), row.state(), row.providerTradeNo(),
                toInstant(row.paidAt()), row.refundedCents(),
                toInstant(row.voucherDeadlineAt()), toInstant(row.verificationDeadlineAt()),
                toInstant(row.prepayRequestedAt()), payerOpenId);
    }

    static RefundOrder toRefundOrder(RefundOrderRow row) {
        return new RefundOrder(
                row.id(), row.version(), row.ownerId(), row.merchantId(), row.orderId(),
                row.paymentId(), row.afterSalesId(), row.amountCents(), row.state(),
                row.providerRefundNo(), toInstant(row.confirmedAt()),
                nonNull(row.requestedBy()), row.authorizedBy(), toInstant(row.authorizedAt()),
                toInstant(row.providerRefundedAt()), nonNull(row.settlementChannel()),
                nonNull(row.providerStatus()));
    }

    static PaymentVoucher toPaymentVoucher(
            FieldCryptoSupport crypto, PaymentVoucherRow row, List<String> evidenceIds) {
        String id = row.id();
        String payerNote = crypto.decryptField("payment_voucher", id, "payer_note_enc", row.payerNoteEnc());
        String bankRef = row.bankReferenceEnc() == null
                ? null
                : crypto.decryptField("payment_voucher", id, "bank_reference_enc", row.bankReferenceEnc());
        return new PaymentVoucher(
                id, row.version(), row.ownerId(), row.merchantId(), row.paymentId(),
                evidenceIds, payerNote, row.state(), row.reviewedBy(), bankRef, toInstant(row.submittedAt()));
    }

    static AfterSalesCase toAfterSalesCase(
            AfterSalesCaseRow row,
            List<AfterSalesLineRow> lineRows,
            List<AfterSalesEvidenceRow> evidenceRows,
            List<AfterSalesTimelineRow> timelineRows) {
        var quantities = new TreeMap<String, Integer>();
        var cents = new TreeMap<String, Long>();
        var unshipped = new TreeMap<String, Integer>();
        var postReceipt = new TreeMap<String, Integer>();
        var inTransit = new TreeMap<String, Integer>();
        var shipmentByLine = new TreeMap<String, String>();
        var settledUnshipped = new TreeMap<String, Integer>();
        for (AfterSalesLineRow line : lineRows) {
            quantities.put(line.lineId(), line.quantity());
            cents.put(line.lineId(), line.amountCents());
            collectAfterSalesPools(line, unshipped, postReceipt, inTransit, shipmentByLine, settledUnshipped);
        }
        AfterSalesCase.RefundTarget target = (unshipped.isEmpty() && postReceipt.isEmpty() && inTransit.isEmpty())
                ? null
                : new AfterSalesCase.RefundTarget(unshipped, postReceipt, inTransit, shipmentByLine);
        var allocation = new RefundBudget.Allocation(quantities, cents, row.freightCents());
        List<String> evidences = evidenceRows.stream().map(AfterSalesEvidenceRow::evidenceId).toList();
        List<AfterSalesCase.TimelineEntry> timeline = timelineRows.stream()
                .map(tl -> new AfterSalesCase.TimelineEntry(
                        toInstant(tl.occurredAt()), tl.actorId(), tl.actorRole(),
                        tl.action(), tl.targetState(), tl.note()))
                .toList();
        return new AfterSalesCase(
                row.id(), row.version(), row.ownerId(), row.merchantId(), row.orderId(), row.type(),
                allocation, row.reason(), evidences, row.state(), row.decisionReason(),
                row.returnCarrier(), row.returnTracking(), toInstant(row.createdAt()),
                toInstant(row.reviewDeadline()), timeline, target, settledUnshipped);
    }

    static Shipment toShipment(FieldCryptoSupport crypto, ShipmentRow row, List<ShipmentLineRow> lineRows) {
        var quantities = new TreeMap<String, Integer>();
        var received = new TreeMap<String, Integer>();
        var inTransitRefunded = new TreeMap<String, Integer>();
        for (ShipmentLineRow line : lineRows) {
            quantities.put(line.lineId(), line.quantity());
            putPositiveInt(received, line.lineId(), line.receivedQty());
            putPositiveInt(inTransitRefunded, line.lineId(), line.inTransitRefundedQty());
        }
        String pickupLoc = crypto.decryptNullableField(
                "shipment", row.id(), "pickup_location_enc", row.pickupLocationEnc());
        return new Shipment(
                row.id(), row.version(), row.ownerId(), row.merchantId(), row.orderId(),
                DeliveryMethod.parse(row.method()), quantities, received, row.carrier(), row.trackingNo(),
                pickupLoc, toInstant(row.pickupExpiresAt()), row.pickupHash(), row.state(),
                FulfillmentMode.parse(row.fulfillmentMode()), row.supplierId(), row.dispatchId(),
                row.trackingSource(), row.carrierCode(), row.externalShipmentNo(),
                row.trackingCorrectionCount(), row.previousCarrier(), row.previousTrackingNo(),
                inTransitRefunded, Set.of(), toInstant(row.createdAt()));
    }

    static FulfillmentDispatch toDispatch(
            FieldCryptoSupport crypto, FulfillmentDispatchRow row, List<FulfillmentDispatchLineRow> lineRows) {
        String id = row.id();
        var lines = new ArrayList<FulfillmentDispatch.DispatchLine>(lineRows.size());
        var shipped = new TreeMap<String, Integer>();
        var refunded = new TreeMap<String, Integer>();
        for (FulfillmentDispatchLineRow line : lineRows) {
            lines.add(new FulfillmentDispatch.DispatchLine(
                    line.lineId(), line.listingId(), line.title(),
                    line.supplierSkuCode(), line.quantity(), line.supplierCostCents()));
            putPositiveInt(shipped, line.lineId(), line.shippedQty());
            putPositiveInt(refunded, line.lineId(), line.refundedQty());
        }
        return new FulfillmentDispatch(
                id, row.version(), row.merchantId(), row.orderId(), row.supplierId(), row.scene(), lines,
                crypto.decryptField("fulfillment_dispatch", id, "receiver_enc", row.receiverEnc()),
                crypto.decryptField("fulfillment_dispatch", id, "phone_enc", row.phoneEnc()),
                crypto.decryptField("fulfillment_dispatch", id, "address_enc", row.addressEnc()),
                shipped, row.state(), toInstant(row.createdAt()), refunded);
    }

    static PickupPoint toPickupPoint(FieldCryptoSupport crypto, PickupPointEntityRow row) {
        String id = row.id();
        return new PickupPoint(
                id, row.version(), row.merchantId(), row.name(),
                crypto.decryptField("pickup_point", id, "address_enc", row.addressEnc()),
                crypto.decryptField("pickup_point", id, "contact_phone_enc", row.contactPhoneEnc()),
                row.businessHours(), row.enabled(), toInstant(row.updatedAt()));
    }

    static Listing toListing(ListingRow row) {
        return new Listing(
                row.id(), row.version(), row.merchantId(), row.scene(), row.targetId(),
                row.contentVersion(), row.state(), row.reviewReason(),
                toInstant(row.publishedAt()), row.stockId());
    }

    static ClearanceLot toClearanceLot(
            ClearanceLotRow row,
            List<ClearanceLotAssetRow> assetRows,
            List<ClearanceLotImageRow> imageRows,
            ListingRow listingRow) {
        List<ClearanceLot.AssetLine> assets = assetRows.stream()
                .map(a -> new ClearanceLot.AssetLine(a.assetRef(), a.name(), a.quantity(), a.unit()))
                .toList();
        List<String> images = imageRows.stream().map(ClearanceLotImageRow::imageRef).toList();
        var disclosure = new Disclosure(
                row.disclosureCondition(), row.disclosureDefects(), row.disclosureManufactureYear(),
                row.disclosurePublicLocation(), images, row.disclosureHandoverTerms(),
                row.disclosureAfterSalesTerms(), row.disclosurePolicyVersion(),
                row.disclosureOwnershipDeclaration());
        ClearanceLot lot = new ClearanceLot(
                row.id(), row.version(), row.merchantId(), row.title(), row.categoryCode(),
                row.saleMode(), assets, row.unitOrLotPriceCents(), row.negotiable(), disclosure,
                decodeDeliveryMethods(row.supportsShip(), row.supportsPickup()),
                row.deliveryFeeCents(), toInstant(row.expiresAt()),
                FulfillmentMode.parse(row.fulfillmentMode()),
                nonNull(row.supplierId()), nonNull(row.supplierSkuCode()), row.supplierCostCents());
        if (listingRow == null) {
            return lot;
        }
        return lot.withReviewProjection(
                listingRow.state(), listingRow.reviewReason(), toInstant(listingRow.publishedAt()),
                listingRow.stockId());
    }

    static WholesaleOffer toWholesaleOffer(
            WholesaleOfferRow row,
            List<WholesaleOfferTierRow> tierRows,
            List<WholesaleOfferImageRow> imageRows,
            List<WholesaleOfferSpecRow> specRows,
            ListingRow listingRow) {
        List<WholesaleOffer.Tier> tiers = tierRows.stream()
                .map(t -> new WholesaleOffer.Tier(t.threshold(), t.unitPriceCents()))
                .toList();
        List<String> images = imageRows.stream().map(WholesaleOfferImageRow::imageRef).toList();
        var specs = new TreeMap<String, String>();
        for (WholesaleOfferSpecRow spec : specRows) {
            specs.put(spec.specKey(), spec.specValue());
        }
        WholesaleOffer offer = new WholesaleOffer(
                row.id(), row.version(), row.merchantId(), row.spuId(), row.skuCode(), row.title(),
                row.categoryCode(), row.unit(), row.minOrderQty(), row.purchaseStep(), tiers,
                nonNull(row.mixedGroupId()), decodeDeliveryMethods(row.supportsShip(), row.supportsPickup()),
                row.deliveryFeeCents(), row.description(), images, specs,
                FulfillmentMode.parse(row.fulfillmentMode()),
                nonNull(row.supplierId()), nonNull(row.supplierSkuCode()), row.supplierCostCents());
        if (listingRow == null) {
            return offer;
        }
        return offer.withReviewProjection(
                listingRow.state(), listingRow.reviewReason(), toInstant(listingRow.publishedAt()),
                listingRow.stockId());
    }

    static InventoryItem toInventoryItem(InventoryItemRow row) {
        return new InventoryItem(
                row.id(), row.version(), row.merchantId(), row.onHand(),
                row.reserved(), row.sold(), row.replenishable(), row.refundRestockQuota());
    }

    static Category toCategory(CategoryRow row, Set<MarketScene> scenes) {
        return new Category(
                row.code(), row.version(), row.code(), row.name(),
                row.parentCode(), scenes, row.sortOrder(), row.enabled());
    }

    static MixedBatchPolicy toMixedBatchPolicy(MixedBatchPolicyRow row) {
        return new MixedBatchPolicy(
                row.id(), row.version(), row.merchantId(), row.thresholdType(),
                row.minimumValue(), row.waiveSkuMinimum(), nonNull(row.quantityUnit()), row.enabled());
    }

    static Merchant toMerchant(FieldCryptoSupport crypto, MerchantRow row, List<String> categoryCodes) {
        String id = row.id();
        Set<String> categories = categoryCodes.isEmpty()
                ? Set.of()
                : Collections.unmodifiableSet(new LinkedHashSet<>(categoryCodes));
        String legalName = crypto.decryptField("merchant", id, "legal_name_enc", row.legalNameEnc());
        String qualification = crypto.decryptField("merchant", id, "qualification_ref_enc", row.qualificationRefEnc());
        String payeeRef = row.payeeRefEnc() == null
                ? ""
                : crypto.decryptField("merchant", id, "payee_ref_enc", row.payeeRefEnc());
        SellerType sellerType = SellerType.parse(row.sellerType());
        return new Merchant(
                id, row.version(), row.ownerId(), legalName, qualification, categories, Map.of(),
                row.state(), nonNull(row.reason()), payeeRef, sellerType == SellerType.SELF_OPERATED, sellerType);
    }

    static Storefront toStorefront(FieldCryptoSupport crypto, StorefrontRow row) {
        String merchantId = row.merchantId();
        String phone = row.servicePhoneEnc() == null
                ? ""
                : crypto.decryptField("storefront", merchantId, "service_phone_enc", row.servicePhoneEnc());
        String pickupAddress = row.pickupAddressEnc() == null
                ? ""
                : crypto.decryptField("storefront", merchantId, "pickup_address_enc", row.pickupAddressEnc());
        return new Storefront(
                merchantId, row.version(), row.ownerId(), merchantId,
                row.shopName(), row.logoRef(), row.intro(), phone, pickupAddress, toInstant(row.updatedAt()));
    }

    static Supplier toSupplier(FieldCryptoSupport crypto, SupplierRow row, Set<String> members) {
        String id = row.id();
        return new Supplier(
                id, row.version(), row.merchantId(), row.name(),
                decryptOptionalEmpty(crypto, "supplier", id, "contact_name_enc", row.contactNameEnc()),
                decryptOptionalEmpty(crypto, "supplier", id, "contact_phone_enc", row.contactPhoneEnc()),
                row.state(), members,
                decryptOptionalEmpty(crypto, "supplier", id, "api_key_hash_enc", row.apiKeyHashEnc()),
                row.apiKeyPrefix(),
                decryptOptionalEmpty(crypto, "supplier", id, "note_enc", row.noteEnc()));
    }

    static UserAccount toUserAccount(FieldCryptoSupport crypto, UserAccountRow row) {
        String id = row.id();
        String login = crypto.decryptField("user_account", id, "login_enc", row.loginEnc());
        String openId = crypto.decryptNullableField("user_account", id, "open_id_enc", row.openIdEnc());
        String normalizedOpenId = (openId == null || openId.isBlank()) ? "" : openId;
        return new UserAccount(
                id, row.version(), login, nonNull(row.passwordHash()), normalizedOpenId, Set.of(), row.enabled());
    }

    static Quotation toQuotation(FieldCryptoSupport crypto, QuotationRow row) {
        String message = crypto.decryptField("quotation", row.id(), "message_enc", row.messageEnc());
        return new Quotation(
                row.id(), row.version(), row.ownerId(), row.merchantId(), row.lotId(), row.lotVersion(),
                row.saleMode(), row.quantity(), row.goodsTotalCents(), message, row.state(),
                toInstant(row.expiresAt()), row.orderId());
    }

    static InvoiceRequest toInvoiceRequest(
            FieldCryptoSupport crypto, InvoiceRequestRow row, List<InvoiceDocumentRow> docRows) {
        String id = row.id();
        List<TaxInvoiceDocument> history = docRows.stream()
                .map(doc -> new TaxInvoiceDocument(
                        doc.documentNo(), doc.blueInvoiceNo(), nonNull(doc.evidenceId()),
                        doc.amountCents(), doc.registeredBy(), toInstant(doc.registeredAt()),
                        doc.verifiedBy(), toInstant(doc.verifiedAt())))
                .toList();
        return new InvoiceRequest(
                id, row.version(), row.ownerId(), row.merchantId(), row.orderId(), row.amountCents(),
                row.invoiceType(), row.buyerKind(),
                crypto.decryptField("invoice_request", id, "title_enc", row.titleEnc()),
                decryptOptionalEmpty(crypto, "invoice_request", id, "tax_id_enc", row.taxIdEnc()),
                decryptOptionalEmpty(crypto, "invoice_request", id, "email_enc", row.emailEnc()),
                decryptOptionalEmpty(crypto, "invoice_request", id, "bank_name_enc", row.bankNameEnc()),
                decryptOptionalEmpty(crypto, "invoice_request", id, "bank_account_enc", row.bankAccountEnc()),
                decryptOptionalEmpty(crypto, "invoice_request", id, "register_address_enc", row.registerAddressEnc()),
                decryptOptionalEmpty(crypto, "invoice_request", id, "register_phone_enc", row.registerPhoneEnc()),
                row.state(), nonNull(row.invoiceNo()), nonNull(row.evidenceId()), row.issuedBy(),
                toInstant(row.issuedAt()), row.rejectReason(), row.redFlushReason(),
                nonNull(row.redFlushInvoiceNo()), nonNull(row.redFlushEvidenceId()), row.redFlushedBy(),
                toInstant(row.redFlushedAt()), toInstant(row.createdAt()), toInstant(row.updatedAt()), history, true);
    }

    static Reconciliation toReconciliation(
            FieldCryptoSupport crypto, ReconciliationRow row, List<ReconciliationMismatchRow> mismatchRows) {
        String id = row.id();
        String payeeRef = crypto.decryptNullableField("reconciliation", id, "payee_ref_enc", row.payeeRefEnc());
        var mismatches = new ArrayList<String>(mismatchRows.size());
        for (ReconciliationMismatchRow mismatch : mismatchRows) {
            mismatches.add(crypto.decryptField(
                    "reconciliation_mismatch", id + ":" + mismatch.seqNo(), "detail_enc", mismatch.detailEnc()));
        }
        return new Reconciliation(
                id, row.version(), row.ownerId(), row.merchantId(), toInstant(row.createdAt()),
                row.sourceReference(), mismatches, row.comparedRows(), toInstant(row.periodStart()),
                toInstant(row.periodEnd()), row.channel(), payeeRef,
                row.comparedPayments(), row.comparedRefunds(), row.status());
    }

    private static OrderLine toOrderLine(TradeOrderLineRow row) {
        return new OrderLine(
                row.lineId(), row.listingId(), row.stockId(), row.contentVersion(), row.title(),
                row.quantity(), row.goodsCents(), row.priceBasis(), row.disclosureSnapshot(),
                row.quotationId(), FulfillmentMode.parse(row.fulfillmentMode()),
                row.supplierId(), row.supplierSkuCode(), row.supplierCostCents());
    }

    private static RefundBudget toRefundBudget(TradeOrderRow header, List<TradeOrderLineRow> lineRows) {
        var heldQty = new TreeMap<String, Integer>();
        var paidQty = new TreeMap<String, Integer>();
        var heldCents = new TreeMap<String, Long>();
        var paidCents = new TreeMap<String, Long>();
        var unshippedRefunded = new TreeMap<String, Integer>();
        var inTransitRefunded = new TreeMap<String, Integer>();
        for (TradeOrderLineRow row : lineRows) {
            putPositiveInt(heldQty, row.lineId(), row.heldQty());
            putPositiveInt(paidQty, row.lineId(), row.paidRefundQty());
            putPositiveLong(heldCents, row.lineId(), row.heldCents());
            putPositiveLong(paidCents, row.lineId(), row.paidRefundCents());
            putPositiveInt(unshippedRefunded, row.lineId(), row.unshippedRefundedQty());
            putPositiveInt(inTransitRefunded, row.lineId(), row.inTransitRefundedQty());
        }
        return new RefundBudget(
                heldQty, paidQty, heldCents, paidCents,
                header.freightHeldCents(), header.freightPaidCents(),
                unshippedRefunded, inTransitRefunded);
    }

    private static void collectAfterSalesPools(
            AfterSalesLineRow line,
            Map<String, Integer> unshipped,
            Map<String, Integer> postReceipt,
            Map<String, Integer> inTransit,
            Map<String, String> shipmentByLine,
            Map<String, Integer> settledUnshipped) {
        putPositiveInt(unshipped, line.lineId(), line.unshippedQty());
        putPositiveInt(postReceipt, line.lineId(), line.postReceiptQty());
        if (line.inTransitQty() > 0) {
            inTransit.put(line.lineId(), line.inTransitQty());
            shipmentByLine.put(line.lineId(), line.targetShipmentId());
        }
        putPositiveInt(settledUnshipped, line.lineId(), line.settledUnshippedQty());
    }

    private static Set<DeliveryMethod> decodeDeliveryMethods(boolean supportsShip, boolean supportsPickup) {
        var methods = EnumSet.noneOf(DeliveryMethod.class);
        if (supportsShip) {
            methods.add(DeliveryMethod.SHIP);
        }
        if (supportsPickup) {
            methods.add(DeliveryMethod.PICKUP);
        }
        return Set.copyOf(methods);
    }

    private static String decryptOptionalEmpty(
            FieldCryptoSupport crypto, String table, String id, String col, String ciphertext) {
        return ciphertext == null ? "" : crypto.decryptField(table, id, col, ciphertext);
    }

    private static void putPositiveInt(Map<String, Integer> target, String key, int value) {
        if (value > 0) {
            target.put(key, value);
        }
    }

    private static void putPositiveLong(Map<String, Long> target, String key, long value) {
        if (value > 0L) {
            target.put(key, value);
        }
    }

    private static String nonNull(String value) {
        return value == null ? "" : value;
    }

    private static Instant toInstant(LocalDateTime dateTime) {
        return dateTime == null ? null : dateTime.toInstant(ZoneOffset.UTC);
    }
}
