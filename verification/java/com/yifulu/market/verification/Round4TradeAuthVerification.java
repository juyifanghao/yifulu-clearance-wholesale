package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.cases.*;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.function.Consumer;
import java.util.function.Function;
import static com.yifulu.market.verification.CoreVerification.*;

/**
 * PR #60 (Round 4) Trade / Fulfillment / After-Sales Conservation & RBAC Verification Suite.
 */
public final class Round4TradeAuthVerification {
    private static int r4Passed;
    private static int r4Failed;
    private static final List<String> r4Failures = new ArrayList<>();

    private Round4TradeAuthVerification() {
    }

    private static void verifyAfterSalesResponse(Fixture f, Actor actor, TradeOrder order, boolean merchant) {
        String token = f.key();
        f.db.transact(tx -> {
            tx.save(new com.yifulu.market.domain.identity.model.aggregate.Session(f.s.security.hash(token), 0,
                    actor.userId(),
                    f.time.instant().plusSeconds(300), false), -1);
            return null;
        });
        var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                f.evidenceCases, f.query, f.jobs, f.commands);
        var response = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/query",
                Map.of("view", "aftersales", "scope", merchant ? "merchant" : "buyer", "merchantId", order.merchantId(),
                        "enrich", "true", "orderId", order.id()),
                Map.of("authorization", "Bearer " + token), "", "local"));
        eq(response.status(), 200);
        var body = (Map<?, ?>) f.json.parse(new String(response.body(), java.nio.charset.StandardCharsets.UTF_8));
        var page = (Map<?, ?>) body.get("data");
        var row = (Map<?, ?>) ((List<?>) page.get("items")).get(0);
        var nested = (Map<?, ?>) row.get("_order");
        var line = (Map<?, ?>) ((List<?>) nested.get("lines")).get(0);
        for (var field : List.of("supplierId", "supplierSkuCode", "supplierCostCents")) {
            eq(line.containsKey(field), merchant);
        }
        if (merchant)
            eq(((Number) line.get("supplierCostCents")).longValue(), 1200L);
        eq(nested.get("id"), order.id());
    }

    private static void r4Check(String name, Runnable run) {
        try {
            run.run();
            r4Passed++;
            System.out.println("PASS " + name);
        } catch (Throwable e) {
            r4Failed++;
            r4Failures.add(name + ": " + e);
            System.out.println("FAIL " + name + ": " + e);
            e.printStackTrace(System.out);
        }
    }

    private static void r4Test(String name, Consumer<Fixture> test) {
        r4Check(name, () -> {
            try (var f = new Fixture()) {
                test.accept(f);
            }
        });
    }

    private static CatalogUnitOfWork trackingUow(CatalogUnitOfWork delegate, List<List<String>> txLocks) {
        return new CatalogUnitOfWork() {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                var current = new ArrayList<String>();
                T res = delegate.transact(tx -> work.apply(wrapRepo(tx, current)));
                if (!current.isEmpty()) {
                    txLocks.add(List.copyOf(current));
                }
                return res;
            }

            @Override
            public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
                return delegate.readCatalog(work);
            }

            @Override
            public void close() {
                delegate.close();
            }
        };
    }

    private static Repository wrapRepo(Repository tx, List<String> locks) {
        return new Repository() {
            @Override
            public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
                return tx.find(type, id);
            }

            @Override
            public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
                return tx.findAll(type, ids);
            }

            @Override
            public <T extends Aggregate> List<T> query(Class<T> type, Query query) {
                return tx.query(type, query);
            }

            @Override
            public Optional<String> claimOwner(String namespace, String key) {
                return tx.claimOwner(namespace, key);
            }

            @Override
            public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
                locks.add(Aggregate.typeCode(type) + ":" + id);
                return tx.findForUpdate(type, id);
            }

            @Override
            public void save(Aggregate aggregate, long expectedVersion) {
                tx.save(aggregate, expectedVersion);
            }

            @Override
            public void claim(String namespace, String key, String ownerId) {
                tx.claim(namespace, key, ownerId);
            }

            @Override
            public void releaseClaim(String namespace, String key, String ownerId) {
                tx.releaseClaim(namespace, key, ownerId);
            }
        };
    }

    public static void main(String[] args) {
        r4Passed = 0;
        r4Failed = 0;
        r4Failures.clear();

        // 1) [P0-01] Store-pickup full & partial READY refund cancels/reduces READY Shipment and blocks double-loss
        r4Test("R401_store_pickup_ready_refund_cancels_or_reduces_shipment_and_blocks_double_loss", f -> {
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new ScalarRequests.StorefrontSave(f.merchant.id(), "自提双损防护店", "", "简介", "13800001111",
                            "杭州市余杭区自提仓1号"));
            var img = f.proof(SELLER, "PRODUCT");
            var pickupOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-pu", "sku-pu-1", "门店自提周转箱", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP),
                    300, "支持门店自提", List.of(img.id()), 30));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(pickupOffer.id(), pickupOffer.version(), true, "通过"));

            // Case A: 100% READY pickup refund -> Shipment CANCELLED, order CLOSED, saved code rejected everywhere
            var q1 = f.previewPickup(pickupOffer.id(), 4);
            eq(q1.freightCents(), 0L);
            var o1 = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q1.id()));
            f.paid(o1);
            var sh1 = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    o1.id(), Map.of(pickupOffer.id(), 4), "", "", "余杭自提台", f.time.instant().plusSeconds(3600)));
            eq(sh1.state(), "READY");
            String preSavedCode = f.fulfill.pickupCode(BUYER, sh1.id());

            var ev = f.proof(BUYER, "AFTERSALES");
            var as1 = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    o1.id(), "REFUND_ONLY", Map.of(pickupOffer.id(), 4), false, "未提货申请全退", List.of(ev.id())));
            reject("AFTERSALES_BLOCKS_HANDOVER", () -> f.fulfill.pickupCode(BUYER, sh1.id()));
            reject("AFTERSALES_BLOCKS_HANDOVER",
                    () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), preSavedCode));
            reject("AFTERSALES_BLOCKS_HANDOVER",
                    () -> f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(sh1.id(), preSavedCode)));

            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as1.id(), true, "同意未提货全退"));
            var rf1 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as1.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf1.id(), "RF-PICKUP-FULL-1", rf1.amountCents()));

            var o1After = f.get(TradeOrder.class, o1.id());
            var sh1After = f.get(Shipment.class, sh1.id());
            eq(o1After.state(), "CLOSED");
            eq(o1After.shipped().getOrDefault(pickupOffer.id(), 0), 0);
            eq(o1After.refundBudget().unshippedRefundedQty().get(pickupOffer.id()), 4);
            eq(sh1After.state(), "CANCELLED");
            eq(sh1After.pickupHash(), "");
            reject("PICKUP_CODE_UNAVAILABLE", () -> f.fulfill.pickupCode(BUYER, sh1.id()));
            reject("INVALID_PICKUP_CODE", () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), preSavedCode));
            reject("PICKUP_ALREADY_USED_OR_UNAVAILABLE",
                    () -> f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(sh1.id(), preSavedCode)));

            // Case B: Partial READY pickup refund (3 of 5 refunded) -> READY reduced to 2, pickup hands over 2 & completes order
            var q2 = f.previewPickup(pickupOffer.id(), 5);
            var o2 = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q2.id()));
            f.paid(o2);
            var sh2 = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    o2.id(), Map.of(pickupOffer.id(), 5), "", "", "余杭自提台", f.time.instant().plusSeconds(3600)));
            String code2 = f.fulfill.pickupCode(BUYER, sh2.id());
            var as2 = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    o2.id(), "REFUND_ONLY", Map.of(pickupOffer.id(), 3), false, "未提货退3件留2件", List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as2.id(), true, "同意退3件"));
            var rf2 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as2.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf2.id(), "RF-PICKUP-PART-2", rf2.amountCents()));

            var sh2Reduced = f.get(Shipment.class, sh2.id());
            eq(sh2Reduced.state(), "READY");
            eq(sh2Reduced.quantities().get(pickupOffer.id()), 2);
            eq(f.get(TradeOrder.class, o2.id()).shipped().get(pickupOffer.id()), 2);

            var previewLookup = f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), code2);
            eq(previewLookup.get("willCompleteOrder"), true);
            @SuppressWarnings("unchecked")
            var previewLines = (List<Map<String, Object>>) previewLookup.get("lines");
            eq(previewLines.get(0).get("shipmentQty"), 2);

            var handed = f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(sh2.id(), code2));
            eq(handed.state(), "RECEIVED");
            eq(handed.received().get(pickupOffer.id()), 2);
            var o2Completed = f.get(TradeOrder.class, o2.id());
            eq(o2Completed.state(), "COMPLETED");
            eq(o2Completed.received().get(pickupOffer.id()), 2);
            eq(o2Completed.refundBudget().unshippedRefundedQty().get(pickupOffer.id()), 3);
        });

        // 2) [P0-01] Express in-transit REFUND_ONLY caps receivable quantity and prevents express double-loss
        r4Test("R402_express_in_transit_refund_caps_receipt_and_prevents_double_loss", f -> {
            var offer = f.offer(1, 1, 20);
            var ord = f.order(offer.id(), 4);
            f.paid(ord);
            var sh = f.ship(ord, 4);
            var ev = f.proof(BUYER, "AFTERSALES");
            var as = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "REFUND_ONLY", Map.of(offer.id(), 2), false, "物流途中丢损2件", List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "核实少货退2件"));
            var rf = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf.id(), "RF-EXP-TRANSIT-1", rf.amountCents()));

            var afterRefundOrder = f.get(TradeOrder.class, ord.id());
            eq(afterRefundOrder.state(), "ACTIVE");
            eq(afterRefundOrder.refundBudget().unshippedRefundedQty().getOrDefault(offer.id(), 0), 0);
            eq(afterRefundOrder.refundBudget().inTransitRefundedQty().get(offer.id()), 2);

            // Buyer cannot claim receipt of 3 or 4 units when 2 in-transit units were refunded
            reject("OVER_RECEIPT",
                    () -> f.fulfill.receive(BUYER, f.key(),
                            new ScalarRequests.Receive(sh.id(), Map.of(offer.id(), 3))));
            reject("OVER_RECEIPT",
                    () -> f.fulfill.receive(BUYER, f.key(),
                            new ScalarRequests.Receive(sh.id(), Map.of(offer.id(), 4))));

            // Receiving the remaining 2 non-refunded units completes the order cleanly
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(sh.id(), Map.of(offer.id(), 2)));
            var completed = f.get(TradeOrder.class, ord.id());
            eq(completed.state(), "COMPLETED");
            eq(completed.received().get(offer.id()), 2);
            reject("ORDER_NOT_ACTIVE",
                    () -> f.fulfill.receive(BUYER, f.key(),
                            new ScalarRequests.Receive(sh.id(), Map.of(offer.id(), 3))));
        });

        // 3) [P0-02] Partial shipment + RETURN_REFUND never swallows remaining unshipped units or triggers false OVERSHIP
        r4Test("R403_partial_shipment_return_refund_preserves_unshipped_balance_and_supplier_dispatch", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "分批履约直发厂", "林", "13912340001", ""));
            var supUser = f.identity.register("r4_sup_staff", "SafePass_123456!");
            f.suppliers.setMembers(SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(sup.id(), Set.of(supUser.userId())));
            Actor supActor = new Actor(supUser.userId());

            var img = f.proof(SELLER, "PRODUCT");
            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-p002", "sku-p002", "分批退货守恒箱", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1500)), "", Set.of(DeliveryMethod.SHIP), 200, "直发分批",
                    List.of(img.id()), 50, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "SUP-P002", 900L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "通过"));

            // Order 10 units -> ship 5 -> receive 5 -> RETURN_REFUND all 5 received units
            var ord = f.order(drop.id(), 10);
            f.paid(ord);
            var disp = (FulfillmentDispatch) f.query
                    .list(supActor, "dispatches", "supplier", null, null, null, "PENDING").items().get(0);

            var shBatch1 = f.fulfill.dispatchShip(supActor, f.key(),
                    new ScalarRequests.DispatchShip(disp.id(), Map.of(drop.id(), 5), "顺丰", "SF", "SF-B1-001"));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(shBatch1.id(), Map.of(drop.id(), 5)));
            eq(f.get(TradeOrder.class, ord.id()).state(), "ACTIVE");
            eq(f.get(FulfillmentDispatch.class, disp.id()).state(), "PARTIALLY_SHIPPED");

            var ev = f.proof(BUYER, "AFTERSALES");
            var ret = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "RETURN_REFUND", Map.of(drop.id(), 5), false, "首批发错规格退回5箱", List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(ret.id(), true, "同意退回首批5箱"));
            f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(ret.id(), "中通", "ZTO-RET-B1"));
            f.after.inspect(SELLER, f.key(), new ScalarRequests.ReturnInspect(ret.id(), true, "清点无误"));
            var rf = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(ret.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf.id(), "RF-P002-B1", rf.amountCents()));

            // Order MUST remain ACTIVE and dispatch PARTIALLY_SHIPPED so remaining 5 paid unshipped units are NOT swallowed!
            var midOrder = f.get(TradeOrder.class, ord.id());
            var midDisp = f.get(FulfillmentDispatch.class, disp.id());
            eq(midOrder.state(), "ACTIVE");
            eq(midOrder.refundBudget().paidQty().get(drop.id()), 5);
            eq(midOrder.refundBudget().unshippedRefundedQty().getOrDefault(drop.id(), 0), 0);
            eq(midDisp.state(), "PARTIALLY_SHIPPED");

            // Buyer cannot open another RETURN_REFUND on the same 5 already-returned units before Batch 2 arrives
            reject("RETURN_QUANTITY_EXCEEDS_RECEIPT", () -> f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "RETURN_REFUND", Map.of(drop.id(), 1), false, "重复退货拦截",
                            List.of(ev.id()))));

            // Supplier ships Batch 2 (5 units) without false OVERSHIP / SHIP_EXCEEDS_DISPATCH; overshipping 6 still rejected!
            reject("OVERSHIP", () -> f.fulfill.dispatchShip(supActor, f.key(),
                    new ScalarRequests.DispatchShip(disp.id(), Map.of(drop.id(), 6), "顺丰", "SF", "SF-B2-OVER")));
            var shBatch2 = f.fulfill.dispatchShip(supActor, f.key(),
                    new ScalarRequests.DispatchShip(disp.id(), Map.of(drop.id(), 5), "顺丰", "SF", "SF-B2-002"));
            eq(f.get(FulfillmentDispatch.class, disp.id()).state(), "SHIPPED");

            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(shBatch2.id(), Map.of(drop.id(), 5)));
            var finalOrder = f.get(TradeOrder.class, ord.id());
            eq(finalOrder.state(), "COMPLETED");
            eq(finalOrder.shipped().get(drop.id()), 10);
            eq(finalOrder.received().get(drop.id()), 10);
        });

        // 4) [P0-03] Clearance TAKE_ALL & PIECE refundRestockQuota unblocks revision & resale while preserving R-T14, plus lock order
        r4Check("R404_clearance_refund_restock_quota_and_global_lock_order", () -> {
            var txLocks = new ArrayList<List<String>>();
            try (var f = new Fixture(trackingUow(new MemoryUnitOfWork(), txLocks))) {
                var takeAll = f.lot("TAKE_ALL", 3);
                var pieceLot = f.lot("PIECE", 4);

                // TAKE_ALL order paid -> refunded -> R-T14 keeps onHand=0 until merchant adjusts within refundRestockQuota
                var oTake = f.order(takeAll.id(), 1);
                f.paid(oTake);
                eq(f.get(InventoryItem.class, takeAll.id()).onHand(), 0);
                eq(f.get(InventoryItem.class, takeAll.id()).sold(), 1);

                var asTake = f.refund(oTake, 1);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(asTake.id(), true, "未发货全退"));
                var rfTake = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(asTake.id()));
                txLocks.clear();
                f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(rfTake.id(), "RF-TAKEALL-1", rfTake.amountCents()));

                var distinctLocks = new ArrayList<String>(new LinkedHashSet<>(txLocks.get(0)));
                eq(distinctLocks.subList(0, 5), List.of(
                        "TradeOrder:" + oTake.id(),
                        "PaymentOrder:pay_" + oTake.id(),
                        "RefundOrder:" + rfTake.id(),
                        "AfterSalesCase:" + asTake.id(),
                        "InventoryItem:" + takeAll.id()));

                var invAfterRefund = f.get(InventoryItem.class, takeAll.id());
                eq(invAfterRefund.onHand(), 0);
                eq(invAfterRefund.sold(), 1);
                eq(invAfterRefund.refundRestockQuota(), 1);

                reject("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                        new ScalarRequests.StockAdjust(takeAll.id(), invAfterRefund.version(), 2, "超退货额度补货拦截")));
                var restoredInv = f.inventory.stock(SELLER, f.key(),
                        new ScalarRequests.StockAdjust(takeAll.id(), invAfterRefund.version(), 1, "未出库清仓批次核验返架"));
                eq(restoredInv.onHand(), 1);
                eq(restoredInv.sold(), 0);
                eq(restoredInv.refundRestockQuota(), 0);
                reject("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                        new ScalarRequests.StockAdjust(takeAll.id(), restoredInv.version(), 1, "配额耗尽后再补拦截")));

                // TAKE_ALL can now be suspended, revised (sold == 0), re-approved, and bought again!
                f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(takeAll.id(), "退款后重编披露"));
                var revised = f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(
                        takeAll.id(), takeAll.version(), "整批清仓重上架", 2800L, true, takeAll.disclosure(),
                        takeAll.deliveryMethods(), takeAll.deliveryFeeCents(),
                        f.time.instant().plus(Duration.ofDays(5))));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new ScalarRequests.ListingReview(takeAll.id(), revised.version(), true, "重审上架"));
                var rebuyQuote = f.preview(OTHER, takeAll.id(), 1);
                var rebuyOrd = f.checkout.place(OTHER, f.key(), new ScalarRequests.PlaceOrder(rebuyQuote.id()));
                f.paid(rebuyOrd);
                eq(f.get(InventoryItem.class, takeAll.id()).sold(), 1);

                // PIECE clearance lot partial refund + restock within quota
                var oPiece = f.order(pieceLot.id(), 3);
                f.paid(oPiece);
                var asPiece = f.refund(oPiece, 2);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(asPiece.id(), true, "退2件"));
                var rfPiece = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(asPiece.id()));
                f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(rfPiece.id(), "RF-PIECE-1", rfPiece.amountCents()));
                var pieceInv = f.get(InventoryItem.class, pieceLot.id());
                eq(pieceInv.onHand(), 1);
                eq(pieceInv.sold(), 3);
                eq(pieceInv.refundRestockQuota(), 2);
                var pieceRestored = f.inventory.stock(SELLER, f.key(),
                        new ScalarRequests.StockAdjust(pieceLot.id(), pieceInv.version(), 2, "清仓按件未发退回返架"));
                eq(pieceRestored.onHand(), 3);
                eq(pieceRestored.sold(), 1);
                eq(pieceRestored.refundRestockQuota(), 0);
            }
        });

        // 5) [P1-3] Non-divisible line single-active-aftersales mutex (prevents BOTH rounding-dust gaming AND parallel stranded cent)
        r4Check("R405_refund_budget_rounding_dust_defense_and_legacy_snapshot_upcast", () -> {
            // 3 units @ ¥10.00 (1000 cents): non-divisible negotiated line
            var nonDivLines = List.of(new OrderLine("l1", "lst1", "stk1", 0, "清仓议价非整除商品", 3, 1000L, "QUOTE", "{}", ""));
            var r1 = RefundBudget.empty().reserve(nonDivLines, Map.of("l1", 1), false, 0);
            eq(r1.allocation().total(), 333L);
            // Opening a 2nd concurrent after-sales on the same non-divisible line while 1st is held is strictly rejected
            reject("NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS",
                    () -> r1.budget().reserve(nonDivLines, Map.of("l1", 1), false, 0));
            reject("NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS",
                    () -> r1.budget().reserve(nonDivLines, Map.of("l1", 2), false, 0));

            // Withdrawing/releasing the 1st case immediately unblocks subsequent application
            var released = r1.budget().release(r1.allocation());
            var r1Retry = released.reserve(nonDivLines, Map.of("l1", 1), false, 0);
            eq(r1Retry.allocation().total(), 333L);

            // Sequential 3 x 1-unit refunds: 333 + 333 + 334 = 1000 cents (0 stranded cents!)
            var b1 = r1Retry.budget().confirm(r1Retry.allocation(), Map.of("l1", 1), Map.of());
            var r2 = b1.reserve(nonDivLines, Map.of("l1", 1), false, 0);
            eq(r2.allocation().total(), 333L);
            var b2 = r2.budget().confirm(r2.allocation(), Map.of("l1", 1), Map.of());
            var r3 = b2.reserve(nonDivLines, Map.of("l1", 1), false, 0);
            eq(r3.allocation().total(), 334L);
            var b3 = r3.budget().confirm(r3.allocation(), Map.of("l1", 1), Map.of());
            eq(b3.refunded(), 1000L);
            eq(b3.held(), 0L);

            // Divisible line (3 units @ 900 cents): parallel concurrent cases remain unrestricted and conserve 900 cents
            var divLines = List.of(new OrderLine("l2", "lst2", "stk2", 0, "批发整除商品", 3, 900L, "TIER", "{}", ""));
            var d1 = RefundBudget.empty().reserve(divLines, Map.of("l2", 1), false, 0);
            var d2 = d1.budget().reserve(divLines, Map.of("l2", 1), false, 0);
            var d3 = d2.budget().reserve(divLines, Map.of("l2", 1), false, 0);
            eq(d1.allocation().total(), 300L);
            eq(d2.allocation().total(), 300L);
            eq(d3.allocation().total(), 300L);
            var divFinal = d3.budget()
                    .confirm(d1.allocation(), Map.of("l2", 1), Map.of())
                    .confirm(d2.allocation(), Map.of("l2", 1), Map.of())
                    .confirm(d3.allocation(), Map.of("l2", 1), Map.of());
            eq(divFinal.refunded(), 900L);

            // Legacy JSON compatibility without unshippedRefundedQty / inTransitRefundedQty / refundRestockQuota / supplierCostCents
            var codec = new RecordJsonCodec();
            var legacyBudget = codec.decodeSnapshot(
                    "{\"heldQty\":{},\"paidQty\":{\"l1\":2},\"heldCents\":{},\"paidCents\":{\"l1\":200},\"freightHeld\":0,\"freightPaid\":0}",
                    RefundBudget.class);
            eq(legacyBudget.unshippedRefundedQty(), Map.of());
            eq(legacyBudget.inTransitRefundedQty(), Map.of());
            var legacyInv = codec.decodeSnapshot(
                    "{\"id\":\"s1\",\"version\":1,\"merchantId\":\"m1\",\"onHand\":5,\"reserved\":0,\"sold\":2,\"replenishable\":false}",
                    InventoryItem.class);
            eq(legacyInv.refundRestockQuota(), 0);
            var legacyCmdInspect = codec.decode("{\"afterSalesId\":\"as_1\",\"note\":\"ok\"}",
                    ScalarRequests.ReturnInspect.class);
            eq(legacyCmdInspect.approved(), null);
        });

        // 6) [P1-03] ReturnInspect(approved=false) -> REJECTED -> dispute/arbitrate or withdraw, plus RETURN_REQUIRED withdraw
        r4Test("R406_after_sales_return_inspect_rejection_arbitration_and_return_required_withdraw", f -> {
            var offer = f.offer(1, 1, 20);
            var ord = f.order(offer.id(), 4);
            f.paid(ord);
            var sh = f.ship(ord, 4);
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(sh.id(), Map.of(offer.id(), 4)));
            var ev = f.proof(BUYER, "AFTERSALES");

            // Path A: Buyer withdraws directly from RETURN_REQUIRED before shipping return parcel
            var as1 = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "RETURN_REFUND", Map.of(offer.id(), 2), false, "误申请退货", List.of(ev.id())));
            var reqRet = f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as1.id(), true, "请寄回"));
            eq(reqRet.state(), "RETURN_REQUIRED");
            var withdrawn = f.after.withdraw(BUYER, f.key(), new ScalarRequests.AfterSalesId(as1.id()));
            eq(withdrawn.state(), "CLOSED");
            eq(f.get(TradeOrder.class, ord.id()).refundBudget().held(), 0L);

            // Path B: Merchant rejects at ReturnInspect(approved=false) -> REJECTED -> buyer disputes -> platform approves -> APPROVED -> refunded
            var as2 = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "RETURN_REFUND", Map.of(offer.id(), 2), false, "2件瑕疵退回", List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as2.id(), true, "同意寄回验货"));
            f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(as2.id(), "顺丰", "SF-RET-R406"));
            f.time.add(8 * 86400); // Advance past original reviewDeadline to prove inspect rejection resets appeal window
            var rejectedInspect = f.after.inspect(SELLER, f.key(),
                    new ScalarRequests.ReturnInspect(as2.id(), false, "外包装磨损拒收"));
            eq(rejectedInspect.state(), "REJECTED");
            yes(rejectedInspect.reviewDeadline().isAfter(f.time.instant()));

            var disputed = f.after.dispute(BUYER, f.key(),
                    new ScalarRequests.AfterSalesDispute(as2.id(), "开箱视频证实寄出完好，申请平台介入"));
            eq(disputed.state(), "DISPUTED");
            var arbitrated = f.after.review(SUPPORT, f.key(),
                    new ScalarRequests.AfterSalesReview(as2.id(), true, "平台核实退货已妥投，支持退款"));
            eq(arbitrated.state(), "APPROVED");
            var rf2 = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(as2.id()));
            var rfDone = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(rf2.id(), "RF-R406-ARB", rf2.amountCents()));
            eq(rfDone.state(), "SUCCEEDED");

            // Path C: Merchant rejects at ReturnInspect(approved=false) -> buyer withdraws cleanly releasing held budget
            var as3 = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "RETURN_REFUND", Map.of(offer.id(), 1), false, "再退1件", List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as3.id(), true, "寄回验货"));
            f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(as3.id(), "圆通", "YTO-RET-R406"));
            f.after.inspect(SELLER, f.key(), new ScalarRequests.ReturnInspect(as3.id(), false, "非本店批次"));
            var withdrawnAfterInspect = f.after.withdraw(BUYER, f.key(), new ScalarRequests.AfterSalesId(as3.id()));
            eq(withdrawnAfterInspect.state(), "CLOSED");
            eq(f.get(TradeOrder.class, ord.id()).refundBudget().held(), 0L);
        });

        // 7) [P0-11a] RBAC lock order, disabled staff unbinding, duplicate RoleBinding prevention, and ex-staff read leak block
        r4Check("R407_rbac_lock_order_disabled_unbind_no_duplicate_bindings_and_ex_staff_read_block", () -> {
            var txLocks = new ArrayList<List<String>>();
            try (var f = new Fixture(trackingUow(new MemoryUnitOfWork(), txLocks))) {
                var staffReg = f.identity.register("r4_staff_1", "SafePass_123456!");
                Actor staffActor = new Actor(staffReg.userId());

                var customRole = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate(
                        "MERCHANT", f.merchant.id(), "CUSTOM_SHIPPER", "自定义发货员", Set.of("merchant.order.ship")));
                reject("ROLE_CODE_CONFLICT",
                        () -> f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate(
                                "MERCHANT", f.merchant.id(), "CUSTOM_SHIPPER", "重复角色码",
                                Set.of("merchant.order.ship"))));

                // Unbinding a never-bound role does NOT insert orphan disabled RoleBinding rows and still locks UserAccount first
                long bindingsBefore = f.count(RoleBinding.class);
                txLocks.clear();
                f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                        staffReg.userId(), customRole.id(), "MERCHANT", f.merchant.id(), false));
                eq(txLocks.get(0).get(0), "UserAccount:" + staffReg.userId());
                eq(f.count(RoleBinding.class), bindingsBefore);

                // Bind custom role + preset merchant role + platform role
                f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                        staffReg.userId(), customRole.id(), "MERCHANT", f.merchant.id(), true));
                eq(f.count(RoleBinding.class), bindingsBefore + 1);
                f.merchantCases.member(SELLER, f.key(),
                        new ScalarRequests.MemberChange(f.merchant.id(), staffReg.userId(), Set.of("FULFILLMENT")));
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(staffReg.userId(), Set.of("REVIEWER")));

                // Independent platform reviewer (not a merchant member) reviews dropship offer with confidential supplierCostCents
                var revTempReg = f.identity.register("r4_rev_temp", "SafePass_123456!");
                Actor revTempActor = new Actor(revTempReg.userId());
                f.identity.grant(ADMIN, f.key(),
                        new ScalarRequests.RoleChange(revTempReg.userId(), Set.of("REVIEWER")));
                var sup = f.suppliers.create(SELLER, f.key(),
                        new ScalarRequests.SupplierCreate(f.merchant.id(), "保密底价厂", "郑", "13900009999", ""));
                var img = f.proof(SELLER, "PRODUCT");
                var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                        f.merchant.id(), "spu-sec", "sku-sec", "机密底价品", "GENERAL", "箱", 1, 1,
                        List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                        List.of(img.id()), 10, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "SEC-01", 777777L));
                f.listings.reviewListing(revTempActor, f.key(),
                        new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "审核通过"));
                var reviewRecords = f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all()));
                var secretReview = reviewRecords.stream()
                        .filter(r -> r.ownerId().equals(revTempReg.userId()) && r.targetId().equals(drop.id()))
                        .findFirst().orElseThrow();
                yes(secretReview.snapshotJson().contains("777777"));
                // Active reviewer can read ReviewRecord
                eq(f.query.resource(revTempActor, "reviews", secretReview.id()).id(), secretReview.id());

                // Revoke REVIEWER role -> ex-reviewer MUST NOT read ReviewRecord via ownerId fast-path!
                txLocks.clear();
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(revTempReg.userId(), Set.of()));
                eq(txLocks.get(0).get(0), "UserAccount:" + revTempReg.userId());
                reject("NOT_FOUND", () -> f.query.resource(revTempActor, "reviews", secretReview.id()));

                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(staffReg.userId(), Set.of()));
                f.merchantCases.member(SELLER, f.key(),
                        new ScalarRequests.MemberChange(f.merchant.id(), staffReg.userId(), Set.of()));
                f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                        staffReg.userId(), customRole.id(), "MERCHANT", f.merchant.id(), false));

                // Also verify ex-FINANCE cannot read Reconciliation or AuditEntry via ownerId fast-path
                var finTemp = f.identity.register("r4_fin_temp", "SafePass_123456!");
                Actor finTempActor = new Actor(finTemp.userId());
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(finTemp.userId(), Set.of("FINANCE")));
                var recon = f.reconciliation.reconcile(finTempActor, f.key(),
                        new ScalarRequests.Reconcile(f.merchant.id(), "R4-RECON-1", List.of()));
                eq(recon.ownerId(), finTemp.userId());
                eq(f.query.resource(finTempActor, "reconciliation", recon.id()).id(), recon.id());
                var auditOwned = f.db.readOnly(tx -> tx.query(AuditEntry.class,
                        new Repository.Query(finTemp.userId(), null, null, null, 10))).get(0);
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(finTemp.userId(), Set.of()));
                reject("NOT_FOUND", () -> f.query.resource(finTempActor, "reconciliation", recon.id()));
                reject("NOT_FOUND", () -> f.query.resource(finTempActor, "audit", auditOwned.id()));

                // Re-grant staff roles, then DISABLE staff account -> merchant & admin CAN still unbind disabled staff!
                f.merchantCases.member(SELLER, f.key(),
                        new ScalarRequests.MemberChange(f.merchant.id(), staffReg.userId(), Set.of("FULFILLMENT")));
                f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                        staffReg.userId(), customRole.id(), "MERCHANT", f.merchant.id(), true));
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(staffReg.userId(), Set.of("SUPPORT")));
                f.identity.changeStatus(ADMIN, f.key(),
                        new ScalarRequests.UserStatusChange(staffReg.userId(), false, "员工离职停用账号"));

                reject("ACCOUNT_DISABLED", () -> f.merchantCases.member(SELLER, f.key(),
                        new ScalarRequests.MemberChange(f.merchant.id(), staffReg.userId(), Set.of("CATALOG"))));
                reject("ACCOUNT_DISABLED", () -> f.authorization.bind(SELLER, f.key(),
                        new ScalarRequests.RoleBindingChange(staffReg.userId(), customRole.id(), "MERCHANT",
                                f.merchant.id(),
                                true)));
                reject("ACCOUNT_DISABLED", () -> f.identity.grant(ADMIN, f.key(),
                        new ScalarRequests.RoleChange(staffReg.userId(), Set.of("FINANCE"))));

                txLocks.clear();
                f.merchantCases.member(SELLER, f.key(),
                        new ScalarRequests.MemberChange(f.merchant.id(), staffReg.userId(), Set.of()));
                eq(txLocks.get(0).get(0), "UserAccount:" + staffReg.userId());

                txLocks.clear();
                f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                        staffReg.userId(), customRole.id(), "MERCHANT", f.merchant.id(), false));
                eq(txLocks.get(0).get(0), "UserAccount:" + staffReg.userId());

                txLocks.clear();
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(staffReg.userId(), Set.of()));
                eq(txLocks.get(0).get(0), "UserAccount:" + staffReg.userId());
            }
        });

        // 8) [P1] Mixed-batch single-SKU guard, supplier active/snapshot/recon window, reprice lock, & deleteAccount unblocking
        r4Check("R408_mixed_batch_supplier_snapshot_recon_window_reprice_lock_and_delete_account_unblock", () -> {
            var txLocks = new ArrayList<List<String>>();
            try (var f = new Fixture(trackingUow(new MemoryUnitOfWork(), txLocks))) {
                // 8a) MixedBatchPolicy: waiveSkuMinimum ONLY applies when >= 2 SKUs in group are purchased together
                var mix = f.listings.mixed(SELLER, f.key(),
                        new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 4, true, "件"));
                var skuA = f.offer(10, 2, 100, mix.id(), "件");
                var skuB = f.offer(10, 2, 100, mix.id(), "件");

                // Single SKU with qty=6 >= mix.minimum(4) but < skuA.minOrderQty(10) MUST be rejected!
                reject("BELOW_MINIMUM", () -> f.checkout.preview(BUYER, f.key(),
                        new Commands.Preview(List.of(new Commands.Selection(skuA.id(), 6, "")), delivery("SHIP"))));
                var cSingle = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(skuA.id(), 6, -1, true));
                @SuppressWarnings("unchecked")
                var gSingle = ((List<Map<String, Object>>) f.query.cartView(BUYER).get("merchantGroups")).get(0);
                eq(gSingle.get("canCheckout"), false);

                // Adding 2nd SKU (skuA=4 + skuB=2 = 6 >= 4, 2 SKUs) unlocks mixed waiver!
                f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(skuB.id(), 2, cSingle.version(), true));
                @SuppressWarnings("unchecked")
                var gDual = ((List<Map<String, Object>>) f.query.cartView(BUYER).get("merchantGroups")).get(0);
                eq(gDual.get("canCheckout"), true);
                var dualQuote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                        new Commands.Selection(skuA.id(), 4, ""),
                        new Commands.Selection(skuB.id(), 2, "")), delivery("SHIP"), null, true));
                eq(dualQuote.goodsCents(), 6000L);

                // Domain-level defense-in-depth on MixedBatchPolicy.validate for legacy mismatched-unit offer
                var legacyBoxOffer = new WholesaleOffer("off_legacy_box", 0, f.merchant.id(), "spu-leg", "sku-leg",
                        "历史箱装品", "GENERAL", "箱", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), mix.id(),
                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(skuA.images().get(0)));
                reject("MIXED_UNIT_MISMATCH",
                        () -> mix.validate(List.of(skuA, legacyBoxOffer),
                                Map.of(skuA.id(), 4, legacyBoxOffer.id(), 2)));

                // 8b) ListingLifecycleCases.reprice locks InventoryItem FOR UPDATE
                txLocks.clear();
                var repricedA = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                        skuA.id(), skuA.version(), 8, 2, List.of(new WholesaleOffer.Tier(1, 1100))));
                yes(txLocks.get(0).contains("InventoryItem:" + skuA.id()));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new ScalarRequests.ListingReview(skuA.id(), repricedA.version(), true, "调价审核通过"));

                // 8c) Supplier guards, OrderLine supplierCostCents snapshot (masked from buyer), and [from, to) net reconciliation
                var sup = f.suppliers.create(SELLER, f.key(),
                        new ScalarRequests.SupplierCreate(f.merchant.id(), "对账与状态校验厂", "王", "13988887777", ""));
                var img = f.proof(SELLER, "PRODUCT");
                var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                        f.merchant.id(), "spu-s4", "sku-s4", "代发成本快照品", "GENERAL", "箱", 1, 1,
                        List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                        List.of(img.id()), 30, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "S4-01", 1200L));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "通过"));

                var preQuote = f.preview(BUYER, drop.id(), 5);
                eq(preQuote.lines().get(0).supplierCostCents(), 1200L);

                // Disabling supplier blocks both preview and place with SUPPLIER_DISABLED
                f.suppliers.setState(SELLER, f.key(),
                        new ScalarRequests.SupplierStateChange(sup.id(), "DISABLED", "停用供应商"));
                reject("SUPPLIER_DISABLED", () -> f.preview(BUYER, drop.id(), 2));
                reject("SUPPLIER_DISABLED",
                        () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(preQuote.id())));
                f.suppliers.setState(SELLER, f.key(),
                        new ScalarRequests.SupplierStateChange(sup.id(), "ACTIVE", "恢复供应商"));

                // Suspending merchant blocks SupplierCases mutations (update, setState, setMembers, rotateApiKey)
                var staffSup = f.identity.register("r4_sup_m", "SafePass_123456!");
                f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                        new ScalarRequests.MerchantStatusReason(f.merchant.id(), "临时冻结测试"));
                reject("MERCHANT_NOT_ACTIVE", () -> f.suppliers.update(SELLER, f.key(),
                        new ScalarRequests.SupplierUpdate(sup.id(), "新名", "王", "13988887777", "")));
                reject("MERCHANT_NOT_ACTIVE", () -> f.suppliers.setState(SELLER, f.key(),
                        new ScalarRequests.SupplierStateChange(sup.id(), "DISABLED", "冻结期改状态")));
                reject("MERCHANT_NOT_ACTIVE", () -> f.suppliers.setMembers(SELLER, f.key(),
                        new ScalarRequests.SupplierMembersSet(sup.id(), Set.of(staffSup.userId()))));
                reject("MERCHANT_NOT_ACTIVE", () -> f.suppliers.rotateApiKey(SELLER, sup.id()));
                f.merchantCases.restoreMerchant(REVIEWER, f.key(),
                        new ScalarRequests.MerchantStatusReason(f.merchant.id(), "恢复营业"));

                Instant tDispatch = f.time.instant().plusSeconds(60);
                f.time.value = tDispatch;
                var dropOrder = f.order(drop.id(), 5);
                f.paid(dropOrder);
                // Buyer order queries mask supplierCostCents, while internal TradeOrder & merchant views retain it
                var buyerViewOrder = (TradeOrder) f.query.resource(BUYER, "orders", dropOrder.id());
                eq(buyerViewOrder.lines().get(0).supplierCostCents(), null);
                var sellerViewOrder = (TradeOrder) f.query.resource(SELLER, "orders", dropOrder.id());
                eq(sellerViewOrder.lines().get(0).supplierCostCents(), 1200L);

                var shDrop = f.fulfill.ship(SELLER, f.key(),
                        new ScalarRequests.Ship(dropOrder.id(), Map.of(drop.id(), 5), "顺丰", "SF-S4-1", "", null, "SF"));
                f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(shDrop.id(), Map.of(drop.id(), 5)));
                var ev = f.proof(BUYER, "AFTERSALES");
                var retDrop = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                        dropOrder.id(), "RETURN_REFUND", Map.of(drop.id(), 2), false, "退回2箱", List.of(ev.id())));
                var buyerAfterSales = f.query.list(BUYER, "aftersales", "buyer", null, null, null, null,
                        dropOrder.id(), true);
                var sellerAfterSales = f.query.list(SELLER, "aftersales", "merchant", f.merchant.id(), null, null,
                        null, dropOrder.id(), true);
                var buyerNestedOrder = (TradeOrder) ((Map<?, ?>) buyerAfterSales.items().get(0)).get("_order");
                var sellerNestedOrder = (TradeOrder) ((Map<?, ?>) sellerAfterSales.items().get(0)).get("_order");
                eq(buyerNestedOrder.lines().get(0).supplierCostCents(), null);
                eq(sellerNestedOrder.lines().get(0).supplierCostCents(), 1200L);
                verifyAfterSalesResponse(f, BUYER, dropOrder, false);
                verifyAfterSalesResponse(f, SELLER, dropOrder, true);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(retDrop.id(), true, "同意退2箱"));
                f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(retDrop.id(), "顺丰", "SF-RET-S4"));
                f.after.inspect(SELLER, f.key(), new ScalarRequests.ReturnInspect(retDrop.id(), "验货通过"));
                var rfDrop = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(retDrop.id()));
                f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(rfDrop.id(), "RF-S4-NET", rfDrop.amountCents()));

                // Half-open [from, to): to == tDispatch excludes dispatch; [tDispatch, tDispatch+1s) includes it!
                var excludedAtUpper = f.query.supplierReconciliation(SELLER, f.merchant.id(), sup.id(),
                        tDispatch.minusSeconds(60), tDispatch);
                @SuppressWarnings("unchecked")
                var sumExcluded = (Map<String, Object>) excludedAtUpper.get("summary");
                eq(sumExcluded.get("rowCount"), 0);

                var includedNet = f.query.supplierReconciliation(SELLER, f.merchant.id(), sup.id(),
                        tDispatch, tDispatch.plusSeconds(1));
                @SuppressWarnings("unchecked")
                var sumIncluded = (Map<String, Object>) includedNet.get("summary");
                eq(sumIncluded.get("orderedQty"), 5L);
                eq(sumIncluded.get("shippedQty"), 5L);
                eq(sumIncluded.get("receivedQty"), 5L);
                eq(sumIncluded.get("refundedQty"), 2L);
                eq(sumIncluded.get("netShippedQty"), 3L);
                eq(sumIncluded.get("netReceivedQty"), 3L);
                eq(sumIncluded.get("estimatedShippedCostCents"), 3600L);
                eq(sumIncluded.get("estimatedReceivedCostCents"), 3600L);

                // 8d) Buyer quotation.withdraw & appointment.cancel + stale/disabled-scene unblock for deleteAccount
                var lot = f.lot("PIECE", 5);
                var b1Reg = f.identity.register("r4_del_self_cancel", "SafePass_123456!");
                Actor b1 = new Actor(b1Reg.userId());
                var qReq1 = f.quotations.requestQuote(b1, f.key(),
                        new ScalarRequests.QuoteRequest(lot.id(), 1, "买家自撤询价"));
                var apt1 = f.appointments.appointment(b1, f.key(),
                        new ScalarRequests.AppointmentCreate(lot.id(), f.time.instant().plus(Duration.ofHours(2)),
                                "买家自撤预约"));
                reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                        () -> f.identity.deleteAccount(b1, f.key(), new ScalarRequests.AccountDelete("DELETE")));
                eq(f.quotations.withdrawQuote(b1, f.key(), new ScalarRequests.QuoteId(qReq1.id())).state(),
                        "WITHDRAWN");
                eq(f.appointments.cancelAppointment(b1, f.key(), new ScalarRequests.AppointmentId(apt1.id())).state(),
                        "CANCELLED");
                var b1Del = f.identity.deleteAccount(b1, f.key(), new ScalarRequests.AccountDelete("DELETE"));
                yes(!b1Del.enabled());

                // Disabled CLEARANCE scene unblocks & auto-cleans lingering REQUESTED quotation & appointment
                var b2Reg = f.identity.register("r4_del_mode_a", "SafePass_123456!");
                Actor b2 = new Actor(b2Reg.userId());
                var qReq2 = f.quotations.requestQuote(b2, f.key(),
                        new ScalarRequests.QuoteRequest(lot.id(), 1, "切模式前询价"));
                var apt2 = f.appointments.appointment(b2, f.key(),
                        new ScalarRequests.AppointmentCreate(lot.id(), f.time.instant().plus(Duration.ofHours(3)),
                                "切模式前预约"));
                var wholesaleOnlySettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                        "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                        Duration.ofDays(7), Duration.ofHours(72), Set.of(MarketScene.WHOLESALE),
                        EnumSet.allOf(SellerType.class), true);
                var modeAFixture = new Fixture(f.db, wholesaleOnlySettings);
                modeAFixture.time.value = f.time.instant();
                var b2Del = modeAFixture.identity.deleteAccount(b2, modeAFixture.key(),
                        new ScalarRequests.AccountDelete("DELETE"));
                yes(!b2Del.enabled());
                eq(f.get(Quotation.class, qReq2.id()).state(), "WITHDRAWN");
                eq(f.get(Appointment.class, apt2.id()).state(), "CANCELLED");
            }
        });

        r4Test("R4_09_pr63_refund_ref_normalization_composite_cursor_and_rbac_guards", f -> {
            // 1) [Neon P1-2] AfterSalesCases.confirmRefund & applyRefundFact externalReference trim normalization
            var offer = f.offer(1, 1, 200);
            var ord = f.order(offer.id(), 2);
            f.paid(ord);
            String lineId = ord.lines().get(0).lineId();
            var ev = f.proof(BUYER, "AFTERSALES");
            var af1 = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "退1件A",
                            List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(af1.id(), true, "同意退1件A"));
            var rf1 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(af1.id()));

            var af2 = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "退1件B",
                            List.of(ev.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(af2.id(), true, "同意退1件B"));
            var rf2 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(af2.id()));

            String confirmKey = f.key();
            var confirmed1 = f.after.confirmRefund(FINANCE, confirmKey,
                    new ScalarRequests.RefundConfirm(rf1.id(), "  BANK-RF-001  ", rf1.amountCents()));
            eq(confirmed1.state(), "SUCCEEDED");
            eq(confirmed1.providerRefundNo(), "BANK-RF-001");

            // Replay with same idempotency key and trimmed string must succeed without IDEMPOTENCY_CONFLICT
            var replaySameKey = f.after.confirmRefund(FINANCE, confirmKey,
                    new ScalarRequests.RefundConfirm(rf1.id(), "BANK-RF-001", rf1.amountCents()));
            eq(replaySameKey.providerRefundNo(), "BANK-RF-001");

            // Replay with new idempotency key on SUCCEEDED refund (hits applyRefundFact) must succeed without mismatch
            var replayNewKey = f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf1.id(), "BANK-RF-001", rf1.amountCents()));
            eq(replayNewKey.providerRefundNo(), "BANK-RF-001");

            // Reusing trimmed/padded external reference on a different refund must hit UNIQUE_CLAIM_CONFLICT
            reject("UNIQUE_CLAIM_CONFLICT", () -> f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf2.id(), "BANK-RF-001", rf2.amountCents())));
            reject("UNIQUE_CLAIM_CONFLICT", () -> f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf2.id(), "\tBANK-RF-001\n", rf2.amountCents())));

            // 2) [Neon P1-3] Composite cursor (<updatedAtMs>:<id>) stability across anchor mutation + tenant isolation
            var buyerAReg = f.identity.register("r4_cur_buyer_a", "SafePass_123456!");
            var buyerBReg = f.identity.register("r4_cur_buyer_b", "SafePass_123456!");
            Actor buyerA = new Actor(buyerAReg.userId());
            Actor buyerB = new Actor(buyerBReg.userId());

            f.makeSelfOperated();
            var ordersA = new ArrayList<TradeOrder>();
            for (int i = 0; i < 102; i++) {
                var q = f.checkout.preview(buyerA, f.key(),
                        new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));
                ordersA.add(f.checkout.place(buyerA, f.key(), new ScalarRequests.PlaceOrder(q.id())));
            }
            var qb = f.checkout.preview(buyerB, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));
            var orderB = f.checkout.place(buyerB, f.key(), new ScalarRequests.PlaceOrder(qb.id()));

            var page1 = f.query.list(buyerA, "orders", "buyer", null, null, null);
            eq(page1.items().size(), 100);
            TradeOrder anchorOrder = ordersA.get(2); // 100th newest of 102 (indices 101..2 on page 1, 1..0 on page 2)
            yes(page1.nextCursor() != null && page1.nextCursor().endsWith(":" + anchorOrder.id()));

            // Mutate page-1 anchor order so its updated_at_ms jumps to newest BEFORE fetching page 2
            f.pay.create(buyerA, f.key(), new ScalarRequests.PaymentCreate(anchorOrder.id(), "BANK"));
            f.pay.cancel(buyerA, f.key(), new ScalarRequests.OrderId(anchorOrder.id()));

            var page2 = f.query.list(buyerA, "orders", "buyer", null, page1.nextCursor(), null);
            eq(page2.items().size(), 2);
            eq(((TradeOrder) page2.items().get(0)).id(), ordersA.get(1).id());
            eq(((TradeOrder) page2.items().get(1)).id(), ordersA.get(0).id());
            eq(page2.nextCursor(), null);

            // Cross-tenant plain cursor ID must not probe another buyer's order
            var crossPage = f.query.list(buyerA, "orders", "buyer", null, orderB.id(), null);
            eq(crossPage.items().size(), 0);
            eq(crossPage.nextCursor(), null);

            // 3) [Carbon P1-3] MerchantOnboardingCases.resubmitMerchant rejects non-admin under Mode-A SELF_OPERATED
            var candReg = f.identity.register("r4_mode_a_cand", "SafePass_123456!");
            Actor cand = new Actor(candReg.userId());
            var qualEv = f.proof(cand, "QUALIFICATION");
            var rejMer = f.merchantCases.apply(cand, f.key(),
                    new ScalarRequests.MerchantApply("测试待拒商行63", qualEv.id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(rejMer.id(), false, "资质待补", ""));
            var selfOnlySettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72), Set.of(MarketScene.WHOLESALE),
                    Set.of(SellerType.SELF_OPERATED), false);
            var selfOnlyFixture = new Fixture(f.db, selfOnlySettings);
            reject("SELLER_TYPE_NOT_ENABLED", () -> selfOnlyFixture.merchantCases.resubmitMerchant(cand,
                    selfOnlyFixture.key(),
                    new ScalarRequests.MerchantResubmit(rejMer.id(), qualEv.id(), Set.of("GENERAL"))));

            // 4) [Neon P2-1] Non-owner merchant staff manager can unbind a disabled employee
            var mgrReg = f.identity.register("r4_staff_mgr", "SafePass_123456!");
            var empReg = f.identity.register("r4_staff_emp", "SafePass_123456!");
            Actor mgr = new Actor(mgrReg.userId());
            Actor emp = new Actor(empReg.userId());
            var mgrPerms = new HashSet<String>(
                    com.yifulu.market.domain.identity.service.PermissionCatalog.preset("MERCHANT", "FULFILLMENT"));
            mgrPerms.add("merchant.staff.manage");
            var mgrRole = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(), "STAFF_MGR_63", "人事与履约主管", mgrPerms));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(mgr.userId(), mgrRole.id(), "MERCHANT", f.merchant.id(),
                            true));
            f.merchantCases.member(mgr, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), emp.userId(), Set.of("FULFILLMENT")));
            f.identity.changeStatus(ADMIN, f.key(),
                    new ScalarRequests.UserStatusChange(emp.userId(), false, "员工离职停用账号"));
            yes(!f.get(UserAccount.class, emp.userId()).enabled());
            f.merchantCases.member(mgr, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), emp.userId(), Set.of()));
            eq(f.s.merchantRolesForUser(f.db.readOnly(tx -> tx), emp.userId(), f.merchant.id()), Set.of());

            // 5) [Neon P2-2] Revoked ex-finance staffer cannot download INVOICE evidence via uploader ownerId
            f.makeSelfOperated();
            var finStaffReg = f.identity.register("r4_ex_finance", "SafePass_123456!");
            Actor finStaff = new Actor(finStaffReg.userId());
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(finStaff.userId(), Set.of("FINANCE")));
            var invOrd = f.order(offer.id(), 1);
            f.paid(invOrd);
            String invLineId = invOrd.lines().get(0).lineId();
            var invShip = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(invOrd.id(), Map.of(invLineId, 1), "顺丰", "SF-INV-63", "",
                            null, "SF"));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(invShip.id(), Map.of(invLineId, 1)));
            var prof = f.invoices.saveProfile(BUYER, f.key(), new ScalarRequests.InvoiceProfileSave(
                    null, "SPECIAL", "ENTERPRISE", "杭州测试买方有限公司", "91330100MA27Y6300X",
                    "buyer63@example.com", "招行杭州分行", "5719000011223344", "杭州市萧山区金城路88号", "0571-88886666"));
            var invReq = f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(invOrd.id(), prof.id()));
            var invPdf = f.invoicePdf(finStaff);
            f.invoices.issue(finStaff, f.key(),
                    new ScalarRequests.InvoiceIssue(invReq.id(), "INV-NO-2026-63", invPdf.id()));
            eq(f.evidenceCases.authorizedEvidence(finStaff, invPdf.id()).id(), invPdf.id());
            eq(f.evidenceCases.authorizedEvidence(BUYER, invPdf.id()).id(), invPdf.id());
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(finStaff.userId(), Set.of()));
            reject("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(finStaff, invPdf.id()));

            // 6) [Neon P2-4] Platform dashboard pendingRefunds includes ABNORMAL state
            f.db.transact(tx -> {
                var r = tx.getForUpdate(RefundOrder.class, rf2.id());
                tx.save(r.authorize(FINANCE.userId(), f.time.instant()).abnormal(), r.version());
                return null;
            });
            var dash = f.query.dashboard(ADMIN, "platform", null, "30d");
            eq(dash.get("pendingRefunds"), 1L);
        });

        // 10) [PR #64] End-to-end Clearance PIECE Quotation (3 units @ ¥10.00 = 1000 cents) single-active-aftersales mutex & 0-stranded-cent conservation
        r4Test("R410_clearance_quotation_non_divisible_refund_full_conservation", f -> {
            var lot = f.lot("PIECE", 3);
            var qReq = f.quotations.requestQuote(BUYER, f.key(),
                    new ScalarRequests.QuoteRequest(lot.id(), 3, "清仓议价3件打包10元"));
            var qIss = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(qReq.id(), 1000L, f.time.instant().plusSeconds(3600)));
            var qAcc = f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(qIss.id()));
            var prev = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 3, qAcc.id())),
                            CoreVerification.delivery("PICKUP")));
            var ord = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(prev.id()));
            eq(ord.totalCents(), 1000L);
            f.paid(ord);
            var ev = f.proof(BUYER, "AFTERSALES");
            String lineId = ord.lines().get(0).lineId();

            var as1 = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "第1件申请",
                            List.of(ev.id())));
            eq(as1.allocation().total(), 333L);
            reject("NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS", () -> f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "并发第2件拦截",
                            List.of(ev.id()))));

            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as1.id(), true, "同意第1件"));
            var rf1 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as1.id()));
            f.after.confirmRefund(FINANCE, f.key(), new ScalarRequests.RefundConfirm(rf1.id(), "RF-Q64-1", 333L));

            var as2 = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "第2件申请",
                            List.of(ev.id())));
            eq(as2.allocation().total(), 333L);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as2.id(), true, "同意第2件"));
            var rf2 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as2.id()));
            f.after.confirmRefund(FINANCE, f.key(), new ScalarRequests.RefundConfirm(rf2.id(), "RF-Q64-2", 333L));

            var as3 = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "第3件清尾差申请",
                            List.of(ev.id())));
            eq(as3.allocation().total(), 334L);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as3.id(), true, "同意第3件"));
            var rf3 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as3.id()));
            f.after.confirmRefund(FINANCE, f.key(), new ScalarRequests.RefundConfirm(rf3.id(), "RF-Q64-3", 334L));

            var closedOrd = f.get(TradeOrder.class, ord.id());
            eq(closedOrd.state(), "CLOSED");
            eq(closedOrd.refundBudget().refunded(), 1000L);
            eq(closedOrd.refundBudget().held(), 0L);
        });

        System.out.println("RESULT passed=" + r4Passed + " failed=" + r4Failed);
        if (r4Failed > 0) {
            throw new AssertionError(String.join("\n", r4Failures));
        }
    }
}
