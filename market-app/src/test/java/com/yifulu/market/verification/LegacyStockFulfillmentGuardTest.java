package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.Records.OutboxEvent;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyStockFulfillmentGuardTest {
    private static void hold(Fixture f, TradeOrder order) {
        f.db.transact(tx -> {
            var stock = tx.getForUpdate(InventoryItem.class, order.lines().get(0).stockId());
            tx.save(stock.recordStocktake(stock.onHand(), new InventoryItem.LegacyStocktake(true, 0, 0,
                    Set.of(order.id()))), stock.version());
            return null;
        });
    }

    @Test
    void supplierPortalAndApiReauthorizeReceiptsAndHoldNewShipments() {
        try (var f = new Fixture()) {
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreate(f.merchant.id(),
                    "清仓代发门店", "门店", "13933330001", ""));
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of(OTHER.userId())));
            String apiKey = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
            var disclosure = new Disclosure("USED_EQUIPMENT", "轻微划痕", 2025, "门店",
                    List.of(f.proof(SELLER, "PRODUCT").id()), "现场装卸", "按约定", "policy-v1");
            var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(f.merchant.id(), "清仓设备",
                    "EQUIPMENT", "PIECE", List.of(new ClearanceLot.AssetLine(f.key(), "设备", 5, "台")),
                    2000, false, disclosure, Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400),
                    "SUPPLIER_DROPSHIP", supplier.id(), "DEVICE", 900L));
            f.listings.reviewListing(REVIEWER, f.key(), new ListingReview(lot.id(), lot.version(), true, "通过"));
            var order = f.order(lot.id(), 4);
            f.paid(order);
            var dispatch = f.db.readOnly(tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all())).get(0);
            var one = Map.of(order.lines().get(0).lineId(), 1);
            var portal = new DispatchShip(dispatch.id(), one, "SF", "SF", "TRACK-A");
            var callback = new SupplierApiShip(dispatch.id(), "EXT-B", one, "SF", "SF", "TRACK-B");
            String key = f.key();
            var first = f.fulfill.dispatchShip(OTHER, key, portal);
            var second = f.fulfill.supplierApiShip(supplier.id(), apiKey, callback);
            hold(f, order);
            var before = f.get(FulfillmentDispatch.class, dispatch.id());
            long events = f.count(OutboxEvent.class);
            assertEquals(first, f.fulfill.dispatchShip(OTHER, key, portal));
            assertEquals(second, f.fulfill.supplierApiShip(supplier.id(), apiKey, callback));
            reject("LEGACY_FULFILLMENT_REVIEW_REQUIRED", () -> f.fulfill.dispatchShip(OTHER, f.key(), portal));
            reject("LEGACY_FULFILLMENT_REVIEW_REQUIRED", () -> f.fulfill.supplierApiShip(supplier.id(), apiKey,
                    new SupplierApiShip(dispatch.id(), "EXT-C", one, "SF", "SF", "TRACK-C")));
            assertEquals(events, f.count(OutboxEvent.class));
            assertEquals(before, f.get(FulfillmentDispatch.class, dispatch.id()));
            assertEquals(2, f.count(Shipment.class));
            f.suppliers.revokeApiKey(SELLER, f.key(), new SupplierId(supplier.id()));
            reject("UNAUTHORIZED", () -> f.fulfill.supplierApiShip(supplier.id(), apiKey, callback));
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of()));
            reject("FORBIDDEN", () -> f.fulfill.dispatchShip(OTHER, key, portal));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void heldOrderKeepsItsFactsAndAuthorizedReceipts(boolean pickup) {
        try (var f = new Fixture()) {
            var lot = f.lot("PIECE", 6);
            var order = pickup
                    ? f.checkout.place(BUYER, f.key(), new PlaceOrder(f.previewPickup(lot.id(), 4).id()))
                    : f.order(lot.id(), 4);
            f.paid(order);
            String line = order.lines().get(0).lineId();
            var send = new Ship(order.id(), Map.of(line, 2), "SF", "TRACK1", "门店", f.time.instant().plusSeconds(600));
            String shipKey = f.key();
            var parcel = f.fulfill.ship(SELLER, shipKey, send);
            String receiptKey = f.key();
            var received = new Receive(parcel.id(), Map.of(line, 1));
            var handover = pickup ? new Pickup(parcel.id(), f.fulfill.pickupCode(BUYER, parcel.id())) : null;
            Shipment previous = pickup
                    ? f.fulfill.pickup(SELLER, receiptKey, handover)
                    : f.fulfill.receive(BUYER, receiptKey, received);
            var ready = f.ship(order, 1);
            String code = pickup ? f.fulfill.pickupCode(BUYER, ready.id()) : null;
            var before = f.get(TradeOrder.class, order.id());
            hold(f, order);
            long events = f.count(OutboxEvent.class);
            String blocked = "LEGACY_FULFILLMENT_REVIEW_REQUIRED";
            assertEquals(parcel, f.fulfill.ship(SELLER, shipKey, send));
            var remaining = new Ship(order.id(), Map.of(line, 1), "SF", "TRACK2", "门店",
                    f.time.instant().plusSeconds(600));
            reject(blocked, () -> f.fulfill.ship(SELLER, f.key(), remaining));
            if (pickup) {
                assertEquals(previous, f.fulfill.pickup(SELLER, receiptKey, handover));
                reject("FORBIDDEN", () -> f.fulfill.pickup(OTHER, receiptKey, handover));
                reject(blocked, () -> f.fulfill.pickupCode(BUYER, ready.id()));
                reject(blocked, () -> f.fulfill.lookupPickupByCode(SELLER, ready.merchantId(), code));
                reject(blocked, () -> f.fulfill.pickup(SELLER, f.key(), new Pickup(ready.id(), code)));
                reject(blocked, () -> f.fulfill.extendPickup(SELLER, f.key(),
                        new ExtendPickup(ready.id(), ready.pickupExpiresAt().plusSeconds(1000), "延时")));
            } else {
                assertEquals(previous, f.fulfill.receive(BUYER, receiptKey, received));
                assertEquals(previous, f.fulfill.receive(BUYER, f.key(), received));
                reject(blocked, () -> f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), Map.of(line, 2))));
            }
            assertEquals(before, f.get(TradeOrder.class, order.id()));
            assertEquals(previous, f.get(Shipment.class, parcel.id()));
            assertEquals(ready, f.get(Shipment.class, ready.id()));
            assertEquals(events, f.count(OutboxEvent.class));
        }
    }
}
