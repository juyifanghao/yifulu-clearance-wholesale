package com.yifulu.market.verification;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.IdentityCases.LoginResult;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.*;
import static com.yifulu.market.verification.MarketTestWorld.*;

/** Expected identities come from writes and their committed events, independently of either HTTP read path. */
final class ReadTenantFixture {
    record Row(String id, String field, Object value) {}
    final Map<String, Row> rows = new LinkedHashMap<>();
    final LoginResult buyer;
    final LoginResult staff;
    final String merchant;
    final Actor seller;
    final String readerRole;
    final String supplier;

    ReadTenantFixture(MarketTestWorld f, String label, Actor seller, String merchant) {
        this.seller = seller;
        this.merchant = merchant;
        buyer = f.identity.register(label + "_buyer", "ContractPass#1234");
        staff = f.identity.register(label + "_staff", "ContractPass#1234");
        var customer = new Actor(buyer.userId());
        f.merchantCases.changeSellerType(REVIEWER, f.key(),
                new Commands.MerchantSellerTypeChange(merchant, "SELF_OPERATED", "fixture"));
        var role = f.authorization.create(seller, f.key(), new RoleCreateRequestDTO("MERCHANT", merchant,
                "VIEW_READER", "View reader", Set.of("merchant.order.read", "merchant.staff.manage",
                        "merchant.inventory.read", "merchant.quote.read", "merchant.aftersales.read")));
        readerRole = role.id();
        var binding = f.authorization.bind(seller, f.key(),
                new RoleBindingChangeRequestDTO(staff.userId(), role.id(), "MERCHANT", merchant, true));
        row("roles", role.id(), "scopeId", merchant);
        row("roleBindings", binding.id(), "roleId", role.id());
        row("merchants", merchant, "ownerId", seller.userId());
        row("storefronts", merchant, "merchantId", merchant);
        var point = f.merchantCases.createPickupPoint(seller, f.key(),
                new PickupPointCreateRequestDTO(merchant, label + " pickup", label + " address", "13800000000"));
        row("pickupPoints", point.id(), "address", point.address());
        var partner = f.suppliers.create(seller, f.key(),
                new SupplierCreateRequestDTO(merchant, label, "", "", ""));
        supplier = partner.id();
        row("suppliers", supplier, "merchantId", merchant);
        var photo = f.proof(seller, "PRODUCT");
        var offer = f.listings.wholesale(seller, f.key(), new Commands.WholesaleCreate(merchant, label + "-spu",
                label + "-sku", label + " offer", "GENERAL", "unit", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)),
                "", Set.of(DeliveryMethod.SHIP), 0, "fixture", List.of(photo.id()), 20, Map.of(),
                "SUPPLIER_DROPSHIP", supplier, "fixture-sku", 300L));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "approved"));
        row("listings", offer.id(), "targetId", offer.id());
        row("offers", offer.id(), "skuCode", offer.skuCode());
        row("inventory", offer.id(), "merchantId", merchant);
        var review = f.db
                .readOnly(tx -> f.s.reviewRecordStore().listKeyset(merchant, null, null, null, 100).items()
                        .stream().filter(r -> offer.id().equals(r.targetId())).findFirst().orElseThrow());
        row("reviews", review.id(), "targetId", offer.id());
        var lot = f.listings.clearance(seller, f.key(), new Commands.ClearanceCreate(merchant, label + " lot",
                "EQUIPMENT", "PIECE", List.of(new ClearanceLot.AssetLine(label, "chair", 4, "unit")),
                9000, true, new Disclosure("USED_EQUIPMENT", "scratches", 2020, "local", List.of(photo.id()),
                        "pickup", "inspection", "fixture"),
                Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400)));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(lot.id(), lot.version(), true, "approved"));
        row("lots", lot.id(), "merchantId", merchant);
        var mixed = f.listings.mixed(seller, f.key(),
                new MixedCreateRequestDTO(merchant, "QUANTITY", 2, true, "unit"));
        row("mixed", mixed.id(), "merchantId", merchant);
        var quote = f.quotations.requestQuote(customer, f.key(),
                new QuoteRequestDTO(lot.id(), 1, "inquiry"));
        row("quotes", quote.id(), "lotId", lot.id());
        var appointment = f.appointments.appointment(customer, f.key(),
                new AppointmentCreateRequestDTO(lot.id(), f.time.instant().plusSeconds(600), "visit"));
        row("appointments", appointment.id(), "lotId", lot.id());

        var order = f.checkout.place(customer, f.key(),
                Commands.PlaceOrder.fromQuote(f.preview(customer, offer.id(), 3)));
        var paid = f.paid(order);
        row("orders", order.id(), "merchantId", merchant);
        row("payments", paid.id(), "orderId", order.id());
        var profile = f.invoices.saveProfile(customer, f.key(), new InvoiceProfileSaveRequestDTO(null, "NORMAL",
                "PERSONAL", label + " buyer", "", label + "@example.org", "", "", "", ""));
        row("invoiceProfiles", profile.id(), "title", profile.title());
        var invoice = f.invoices.request(customer, f.key(),
                InvoiceRequestCreateRequestDTO.fromProfile(order.id(), profile.id()));
        row("invoices", invoice.id(), "orderId", order.id());
        var shipment = f.fulfill.ship(seller, f.key(), new ShipRequestDTO(order.id(), Map.of(offer.id(), 1),
                "fixture carrier", label + "-tracking", null, null));
        row("shipments", shipment.id(), "trackingNo", shipment.trackingNo());
        row("dispatches", shipment.dispatchId(), "supplierId", supplier);
        var after = f.after.open(customer, f.key(), new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY",
                Map.of(offer.id(), 1), false, "fixture refund", List.of(f.proof(customer, "AFTERSALES").id())));
        f.after.review(seller, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "approved"));
        var refund = f.after.requestRefund(seller, f.key(), new AfterSalesIdRequestDTO(after.id()));
        row("aftersales", after.id(), "orderId", order.id());
        row("refunds", refund.id(), "paymentId", paid.id());
        var bankOrder = f.checkout.place(customer, f.key(),
                Commands.PlaceOrder.fromQuote(f.preview(customer, offer.id(), 1)));
        var bank = f.pay.create(customer, f.key(), new PaymentCreateRequestDTO(bankOrder.id(), "BANK"));
        var voucher = f.pay.voucher(customer, f.key(), new VoucherSubmitRequestDTO(bank.id(),
                List.of(f.proof(customer, "PAYMENT").id()), label + " payment"));
        row("vouchers", voucher.id(), "paymentId", bank.id());
        var recon = f.reconciliation.reconcile(FINANCE, f.key(),
                new ReconcileRequestDTO(merchant, label + " statement", List.of()));
        row("reconciliation", recon.id(), "sourceReference", recon.sourceReference());
        f.jobs.dispatch();
        var tenantRows = new Repository.Query(null, merchant, null, null, 100);
        var audit = f.db.readOnly(tx -> f.s.auditLogStore().listKeyset(null, null, 200).items().stream()
                .filter(entry -> merchant.equals(entry.merchantId())
                        && entry.targetId().equals(shipment.id())
                        && entry.command().equals("CreateShipment"))
                .findFirst().orElseThrow());
        var event = f.db.readOnly(tx -> tx.query(OutboxEvent.class, tenantRows).stream()
                .filter(entry -> entry.aggregateId().equals(shipment.id()) && entry.eventType().equals("GoodsShipped"))
                .findFirst().orElseThrow());
        row("inbox", f.s.security.hash(event.id() + ":" + customer.userId()), "targetId", shipment.id());
        row("audit", audit.id(), "targetId", shipment.id());
        row("outbox", event.id(), "aggregateId", shipment.id());
        row("wechatShipping", WechatShippingSync.idForShipment(shipment.id()), "shipmentId", shipment.id());
    }

    private void row(String view, String id, String field, Object value) {
        rows.put(view, new Row(id, field, value));
    }
}
