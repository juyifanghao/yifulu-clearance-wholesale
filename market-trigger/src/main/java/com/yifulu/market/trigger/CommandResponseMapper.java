package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Records.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.Allocation;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier;

final class CommandResponseMapper {
    private CommandResponseMapper() {
    }

    static CommandResponses.AfterSalesCase from(AfterSalesCase value) {
        return new CommandResponses.AfterSalesCase(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.type(),
                from(value.allocation()),
                value.reason(),
                value.evidenceIds(),
                value.state(),
                value.decisionReason(),
                value.returnCarrier(),
                value.returnTracking(),
                value.createdAt(),
                value.reviewDeadline(),
                value.timeline().stream().map(CommandResponseMapper::from).toList(), value.legacyRestockSource());
    }

    static CommandResponses.TimelineEntry from(TimelineEntry value) {
        return new CommandResponses.TimelineEntry(
                value.occurredAt(),
                value.actorId(),
                value.actorRole(),
                value.action(),
                value.targetState(),
                value.note());
    }

    static CommandResponses.Allocation from(Allocation value) {
        return new CommandResponses.Allocation(
                value.quantities(),
                value.cents(),
                value.freightCents());
    }

    static CommandResponses.Cart from(Cart value) {
        return new CommandResponses.Cart(
                value.id(),
                value.version(),
                value.ownerId(),
                value.items().stream().map(CommandResponseMapper::from).toList());
    }

    static CommandResponses.Item from(Item value) {
        return new CommandResponses.Item(
                value.listingId(),
                value.merchantId(),
                value.quantity(),
                value.seenVersion(),
                value.selected());
    }

    static CommandResponses.Category from(Category value) {
        return new CommandResponses.Category(
                value.id(),
                value.version(),
                value.code(),
                value.name(),
                value.parentCode(),
                value.scenes().stream().map(Enum::name).collect(java.util.stream.Collectors.toUnmodifiableSet()),
                value.sortOrder(),
                value.enabled());
    }

    static CommandResponses.ClearanceLot from(ClearanceLot value) {
        return new CommandResponses.ClearanceLot(
                value.id(),
                value.version(),
                value.merchantId(),
                value.title(),
                value.category(),
                value.saleMode(),
                value.assets().stream().map(CommandResponseMapper::from).toList(),
                value.unitOrLotPriceCents(),
                value.negotiable(),
                from(value.disclosure()),
                value.deliveryMethods().stream().map(Enum::name)
                        .collect(java.util.stream.Collectors.toUnmodifiableSet()),
                value.deliveryFeeCents(),
                value.expiresAt(),
                value.fulfillmentMode().name(),
                value.supplierId(),
                value.supplierSkuCode(),
                value.supplierCostCents());
    }

    static CommandResponses.AssetLine from(AssetLine value) {
        return new CommandResponses.AssetLine(
                value.assetRef(),
                value.name(),
                value.quantity(),
                value.unit());
    }

    static CommandResponses.Disclosure from(Disclosure value) {
        return new CommandResponses.Disclosure(
                value.condition(),
                value.defects(),
                value.manufactureYear(),
                value.publicLocation(),
                value.images(),
                value.handoverTerms(),
                value.afterSalesTerms(),
                value.policyVersion(),
                value.ownershipDeclaration());
    }

    static CommandResponses.Listing from(Listing value) {
        return new CommandResponses.Listing(
                value.id(),
                value.version(),
                value.merchantId(),
                value.scene(),
                value.targetId(),
                value.contentVersion(),
                value.state(),
                value.reviewReason(),
                value.publishedAt(),
                value.stockId());
    }

    static CommandResponses.Shipment from(Shipment value) {
        return new CommandResponses.Shipment(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.method().name(),
                value.quantities(),
                value.received(),
                value.carrier(),
                value.trackingNo(),
                value.pickupLocation(),
                value.pickupExpiresAt(),
                value.state(),
                value.fulfillmentMode().name(),
                value.supplierId(),
                value.dispatchId(),
                value.trackingSource(),
                value.carrierCode(),
                value.externalShipmentNo(),
                value.trackingCorrectionCount(),
                value.previousCarrier(),
                value.previousTrackingNo(), value.inTransitRefunded());
    }

    static CommandResponses.WechatShippingSync from(WechatShippingSync value) {
        return new CommandResponses.WechatShippingSync(
                value.id(),
                value.version(),
                value.buyerUserId(),
                value.merchantId(),
                value.orderId(),
                value.shipmentId(),
                value.paymentId(),
                value.transactionId(),
                value.logisticsType(),
                value.expressCompany(),
                value.trackingNo(),
                value.state(),
                value.attempts(),
                value.waitingForFinalReport() ? "WECHAT_SHIPPING_WAITING_FOR_FINAL" : value.lastError(),
                value.providerTraceId(),
                value.nextAttemptAt(),
                value.syncedAt(),
                value.updatedAt());
    }

    static CommandResponses.RoleBinding from(RoleBinding value) {
        return new CommandResponses.RoleBinding(
                value.id(),
                value.version(),
                value.ownerId(),
                value.scopeType(),
                value.scopeId(),
                value.roleId(),
                value.enabled());
    }

    static CommandResponses.RoleDefinition from(RoleDefinition value) {
        return new CommandResponses.RoleDefinition(
                value.id(),
                value.version(),
                value.scopeType(),
                value.scopeId(),
                value.code(),
                value.name(),
                value.permissions(),
                value.enabled());
    }

    static CommandResponses.UserAccount from(UserAccount value) {
        return new CommandResponses.UserAccount(
                value.id(),
                value.version(),
                value.login(),
                value.platformRoles(),
                value.enabled());
    }

    static CommandResponses.InventoryItem from(InventoryItem value) {
        return new CommandResponses.InventoryItem(
                value.id(),
                value.version(),
                value.merchantId(),
                value.onHand(),
                value.reserved(),
                value.sold(),
                value.replenishable(),
                value.refundRestockQuota(), value.frozenLegacyRestockQuota());
    }

    static CommandResponses.InvoiceProfile from(InvoiceProfile value) {
        return new CommandResponses.InvoiceProfile(
                value.id(),
                value.version(),
                value.ownerId(),
                value.invoiceType(),
                value.buyerKind(),
                value.title(),
                value.taxId(),
                value.email(),
                value.bankName(),
                value.bankAccount(),
                value.registerAddress(),
                value.registerPhone(),
                value.state(),
                value.updatedAt());
    }

    static CommandResponses.InvoiceRequest from(InvoiceRequest value) {
        return new CommandResponses.InvoiceRequest(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.amountCents(),
                value.invoiceType(),
                value.buyerKind(),
                value.title(),
                value.taxId(),
                value.email(),
                value.bankName(),
                value.bankAccount(),
                value.registerAddress(),
                value.registerPhone(),
                value.state(),
                value.invoiceNo(),
                value.evidenceId(),
                value.issuedBy(),
                value.issuedAt(),
                value.rejectReason(),
                value.redFlushReason(),
                value.redFlushInvoiceNo(),
                value.redFlushEvidenceId(),
                value.redFlushedBy(),
                value.redFlushedAt(),
                value.createdAt(),
                value.updatedAt());
    }

    static CommandResponses.Merchant from(Merchant value) {
        return new CommandResponses.Merchant(
                value.id(),
                value.version(),
                value.ownerId(),
                value.legalName(),
                value.qualificationRef(),
                value.categories(),
                value.members(),
                value.state(),
                value.reason(),
                value.payeeRef(),
                value.selfOperated(),
                value.sellerType().name());
    }

    static CommandResponses.PickupPoint from(PickupPoint value) {
        return new CommandResponses.PickupPoint(
                value.id(),
                value.version(),
                value.merchantId(),
                value.name(),
                value.address(),
                value.contactPhone(),
                value.businessHours(),
                value.enabled(),
                value.updatedAt());
    }

    static CommandResponses.Storefront from(Storefront value) {
        return new CommandResponses.Storefront(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.shopName(),
                value.logoRef(),
                value.intro(),
                value.servicePhone(),
                value.pickupAddress(),
                value.updatedAt());
    }

    static CommandResponses.Supplier from(Supplier value) {
        return new CommandResponses.Supplier(
                value.id(),
                value.version(),
                value.merchantId(),
                value.name(),
                value.contactName(),
                value.contactPhone(),
                value.state(),
                value.memberUserIds(),
                value.apiKeyPrefix(),
                value.note());
    }

    static CommandResponses.Evidence from(Evidence value) {
        return new CommandResponses.Evidence(
                value.id(),
                value.version(),
                value.ownerId(),
                value.mediaType(),
                value.sha256(),
                value.sizeBytes(),
                value.purpose(),
                value.createdAt());
    }

    static CommandResponses.Appointment from(Appointment value) {
        return new CommandResponses.Appointment(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.lotId(),
                value.requestedAt(),
                value.message(),
                value.state(),
                value.reply());
    }

    static CommandResponses.Reconciliation from(Reconciliation value) {
        return new CommandResponses.Reconciliation(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.createdAt(),
                value.sourceReference(),
                value.mismatches(),
                value.comparedRows(),
                value.periodStart(),
                value.periodEnd(),
                value.channel(),
                value.payeeRef(),
                value.comparedPayments(),
                value.comparedRefunds(),
                value.status());
    }

    static CommandResponses.PaymentOrder from(PaymentOrder value) {
        return new CommandResponses.PaymentOrder(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.channel(),
                value.payeeRef(),
                value.amountCents(),
                value.state(),
                value.providerTradeNo(),
                value.paidAt(),
                value.refundedCents(),
                value.voucherDeadlineAt(),
                value.verificationDeadlineAt(),
                value.prepayRequestedAt());
    }

    static CommandResponses.PaymentVoucher from(PaymentVoucher value) {
        return new CommandResponses.PaymentVoucher(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.paymentId(),
                value.evidenceIds(),
                value.payerNote(),
                value.state(),
                value.reviewedBy(),
                value.bankReference(),
                value.submittedAt());
    }

    static CommandResponses.RefundOrder from(RefundOrder value) {
        return new CommandResponses.RefundOrder(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.paymentId(),
                value.afterSalesId(),
                value.amountCents(),
                value.state(),
                value.providerRefundNo(),
                value.confirmedAt(),
                value.requestedBy(),
                value.authorizedBy(),
                value.authorizedAt(),
                value.providerRefundedAt(),
                value.settlementChannel(),
                value.providerStatus());
    }

    static CommandResponses.Quotation from(Quotation value) {
        return new CommandResponses.Quotation(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.lotId(),
                value.lotVersion(),
                value.saleMode(),
                value.quantity(),
                value.goodsTotalCents(),
                value.message(),
                value.state(),
                value.expiresAt(),
                value.orderId());
    }

    static CommandResponses.MixedBatchPolicy from(MixedBatchPolicy value) {
        return new CommandResponses.MixedBatchPolicy(
                value.id(),
                value.version(),
                value.merchantId(),
                value.thresholdType(),
                value.minimum(),
                value.waiveSkuMinimum(),
                value.quantityUnit(),
                value.enabled());
    }

    static CommandResponses.WholesaleOffer from(WholesaleOffer value) {
        return new CommandResponses.WholesaleOffer(
                value.id(),
                value.version(),
                value.merchantId(),
                value.spuId(),
                value.skuCode(),
                value.title(),
                value.category(),
                value.unit(),
                value.minOrderQty(),
                value.purchaseStep(),
                value.tiers().stream().map(CommandResponseMapper::from).toList(),
                value.mixedGroupId(),
                value.deliveryMethods().stream().map(Enum::name)
                        .collect(java.util.stream.Collectors.toUnmodifiableSet()),
                value.deliveryFeeCents(),
                value.description(),
                value.images(),
                value.specs(),
                value.fulfillmentMode().name(),
                value.supplierId(),
                value.supplierSkuCode(),
                value.supplierCostCents());
    }

    static CommandResponses.Tier from(Tier value) {
        return new CommandResponses.Tier(
                value.threshold(),
                value.unitPriceCents());
    }
}
