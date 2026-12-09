package com.yifulu.market;

import com.yifulu.market.domain.shared.*;
import com.yifulu.market.infrastructure.persistence.AggregateTypes;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.Map;
import java.nio.charset.StandardCharsets;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class AggregateCodeCompatibilityTest {
    // Historical aggregate codes still registered in AggregateTypes.ALL (5 A1 infra tables decoupled in Wave 2.2).
    private static final Map<String, Class<? extends Aggregate>> HISTORICAL = Map.ofEntries(
            Map.entry("UserAccount", UserAccount.class),
            Map.entry("RoleDefinition", RoleDefinition.class),
            Map.entry("RoleBinding", RoleBinding.class),
            Map.entry("PermissionRevision", PermissionRevision.class),
            Map.entry("Merchant", Merchant.class),
            Map.entry("Storefront", Storefront.class),
            Map.entry("PickupPoint", PickupPoint.class),
            Map.entry("Supplier", Supplier.class),
            Map.entry("Category", Category.class),
            Map.entry("ClearanceLot", ClearanceLot.class),
            Map.entry("Listing", Listing.class),
            Map.entry("WholesaleOffer", WholesaleOffer.class),
            Map.entry("MixedBatchPolicy", MixedBatchPolicy.class),
            Map.entry("InventoryItem", InventoryItem.class),
            Map.entry("StockReservation", StockReservation.class),
            Map.entry("Cart", Cart.class),
            Map.entry("Quotation", Quotation.class),
            Map.entry("TradeOrder", TradeOrder.class),
            Map.entry("CheckoutQuote", CheckoutQuote.class),
            Map.entry("PaymentOrder", PaymentOrder.class),
            Map.entry("PaymentVoucher", PaymentVoucher.class),
            Map.entry("RefundOrder", RefundOrder.class),
            Map.entry("Shipment", Shipment.class),
            Map.entry("FulfillmentDispatch", FulfillmentDispatch.class),
            Map.entry("WechatShippingSync", WechatShippingSync.class),
            Map.entry("AfterSalesCase", AfterSalesCase.class),
            Map.entry("CommandReceipt", CommandReceipt.class),
            Map.entry("OutboxEvent", OutboxEvent.class),
            Map.entry("Appointment", Appointment.class),
            Map.entry("Reconciliation", Reconciliation.class),
            Map.entry("InvoiceProfile", InvoiceProfile.class),
            Map.entry("InvoiceRequest", InvoiceRequest.class));

    @AggregateCode("OrderFixtureV1")
    private record RenamedFixture(String id, long version) implements Aggregate {}

    @Test
    void explicitBusinessCodeSurvivesJavaRenaming() {
        assertEquals("OrderFixtureV1", Aggregate.typeCode(RenamedFixture.class));
    }

    @Test
    void allHistoricalCodesRemainReadableAndUniquelyRoundTrip() {
        var current = AggregateTypes.ALL.stream().map(AggregateTypes::name).collect(Collectors.toSet());
        HISTORICAL.forEach((code, type) -> {
            assertEquals(code, AggregateTypes.name(type));
            assertSame(type, AggregateTypes.type(code));
        });
        assertEquals(AggregateTypes.ALL.size(), current.size());
        assertEquals(33, AggregateTypes.ALL.size());
        for (var type : AggregateTypes.ALL)
            assertSame(type, AggregateTypes.type(AggregateTypes.name(type)));
        // 5 A1 pure-infra tables are decoupled from Aggregate & AggregateTypes.ALL
        for (Class<?> infraType : java.util.List.of(
                Session.class, AuditEntry.class, InboxEntry.class, Evidence.class, ReviewRecord.class)) {
            assertFalse(Aggregate.class.isAssignableFrom(infraType),
                    infraType.getSimpleName() + " must not implement Aggregate");
            assertThrows(IllegalArgumentException.class, () -> AggregateTypes.name(infraType));
        }
        // Evidence keeps @AggregateCode("Evidence") for CommandReceipt resultType compatibility
        assertEquals("Evidence", Aggregate.typeCode(Evidence.class));
    }

    @Test
    void readsTheEncryptedCommandReceiptWrittenBy750b967() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret("unit-test-750b967-only-never-a-live-key", codec, false);
        try (var input = getClass().getResourceAsStream("/compat/750b967-command-receipt.json")) {
            assertNotNull(input);
            var envelope = new String(input.readAllBytes(), StandardCharsets.UTF_8);
            var plaintext = cipher.decrypt(AggregateTypes.name(CommandReceipt.class), "frozen-id", envelope);
            var receipt = codec.decodeSnapshot(plaintext, CommandReceipt.class);
            assertEquals("fixed-fingerprint", receipt.fingerprint());
            assertSame(Cart.class, AggregateTypes.type(receipt.resultType()));
            assertEquals("frozen-buyer", codec.decodeSnapshot(receipt.resultJson(), Cart.class).ownerId());
        }
    }
}
