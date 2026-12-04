package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.CheckoutCases;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.types.BusinessException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.CoreVerification.BUYER;
import static com.yifulu.market.verification.CoreVerification.OTHER;
import static com.yifulu.market.verification.CoreVerification.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * F-LC-07 P1 独立回归测试（先 RED 后 GREEN）：
 * 多个 Listing 共享同一 stockId 同单结算时：
 * 1) preview 必须按 stockId 汇总需求量校验可用库存，避免单行满足而总和超卖；
 * 2) place 必须按去重升序 stockId 加锁并累计写入 StockReservation.quantities，
 *    确保取消订单全额释放、支付确认全额扣减、并发库存不足时原子拒绝零泄漏。
 */
class CheckoutSharedStockIdReservationTest {

    @Test
    void sharedStockIdCancelReleasesFullSummedReservationWithoutLeak() {
        try (var f = new CoreVerification.Fixture()) {
            SharedStockFixture shared = setupSharedStockListings(f, "stk_shared_cancel", 10);

            CheckoutQuote quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(shared.listingA(), 2, ""),
                            new Commands.Selection(shared.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));
            TradeOrder order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));

            StockReservation hold = f.get(StockReservation.class, order.id());
            assertEquals(Map.of(shared.stockId(), 5), hold.quantities());
            InventoryItem afterPlace = f.get(InventoryItem.class, shared.stockId());
            assertEquals(10, afterPlace.onHand());
            assertEquals(5, afterPlace.reserved());
            assertEquals(5, afterPlace.available());

            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(order.id()));
            InventoryItem afterCancel = f.get(InventoryItem.class, shared.stockId());
            assertEquals(10, afterCancel.onHand());
            assertEquals(0, afterCancel.reserved());
            assertEquals(10, afterCancel.available());
        }
    }

    @Test
    void sharedStockIdPaymentConfirmDeductsFullSummedReservationWithoutLeak() {
        try (var f = new CoreVerification.Fixture()) {
            SharedStockFixture shared = setupSharedStockListings(f, "stk_shared_paid", 10);

            CheckoutQuote quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(shared.listingA(), 2, ""),
                            new Commands.Selection(shared.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));
            TradeOrder order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            f.paid(order);

            InventoryItem afterPaid = f.get(InventoryItem.class, shared.stockId());
            assertEquals(5, afterPaid.onHand());
            assertEquals(0, afterPaid.reserved());
            assertEquals(5, afterPaid.sold());
            assertEquals(5, afterPaid.available());
        }
    }

    @Test
    void sharedStockIdPreviewRejectsWhenSummedQuantityExceedsAvailable() {
        try (var f = new CoreVerification.Fixture()) {
            SharedStockFixture shared = setupSharedStockListings(f, "stk_shared_preview", 8);

            // 单行 6 <= 8 均满足，但共享同一 stockId 汇总 6 + 6 = 12 > 8，preview 必须拒绝 OUT_OF_STOCK
            BusinessException ex = assertThrows(BusinessException.class, () -> f.checkout.preview(
                    BUYER, f.key(), new Commands.Preview(
                            List.of(
                                    new Commands.Selection(shared.listingA(), 6, ""),
                                    new Commands.Selection(shared.listingB(), 6, "")),
                            CoreVerification.delivery("SHIP"), null, false)));
            assertEquals("OUT_OF_STOCK", ex.code());
        }
    }

    @Test
    void sharedStockIdPlaceRejectsAtomicallyWhenRemainingAvailableIsBelowSum() {
        try (var f = new CoreVerification.Fixture()) {
            SharedStockFixture shared = setupSharedStockListings(f, "stk_shared_race", 10);

            // 买家 A 预览 2 + 3 = 5（当前可用 10，成功）
            CheckoutQuote buyerAQuote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(shared.listingA(), 2, ""),
                            new Commands.Selection(shared.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));

            // 并发买家 B 抢先占用 7 件，剩余可用 3（每单行 2<=3、3<=3 仍成立，但合计 5>3）
            CheckoutQuote buyerBQuote = f.checkout.preview(OTHER, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(shared.listingA(), 7, "")),
                    CoreVerification.delivery("SHIP"), null, false));
            f.checkout.place(OTHER, f.key(), new ScalarRequests.PlaceOrder(buyerBQuote.id()));

            BusinessException ex = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(buyerAQuote.id())));
            assertEquals("OUT_OF_STOCK", ex.code());
            InventoryItem afterReject = f.get(InventoryItem.class, shared.stockId());
            assertEquals(7, afterReject.reserved());
            assertEquals(3, afterReject.available());
        }
    }

    @Test
    void sharedStockIdPlaceLocksDistinctStocksOnceInAscendingOrder() {
        try (var f = new CoreVerification.Fixture()) {
            SharedStockFixture shared = setupSharedStockListings(f, "stk_m_shared", 10);
            String lowListingId = "lst_d_low";
            String highListingId = "lst_b_high";
            String lowStockId = "stk_a_low";
            String highStockId = "stk_z_high";
            String img = f.proof(SELLER, "PRODUCT").id();
            var offerLow = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-low", "SKU-LOW", "低序库存商品", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                    Set.of(DeliveryMethod.SHIP), 100, "说明", List.of(img), 10));
            var offerHigh = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-high", "SKU-HIGH", "高序库存商品", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                    Set.of(DeliveryMethod.SHIP), 100, "说明", List.of(img), 10));
            f.db.transact(tx -> {
                tx.save(new InventoryItem(lowStockId, 0, f.merchant.id(), 10, 0, 0, true), -1);
                tx.save(new InventoryItem(highStockId, 0, f.merchant.id(), 10, 0, 0, true), -1);
                tx.save(new Listing(lowListingId, 0, f.merchant.id(), "WHOLESALE", offerLow.id(), offerLow.version(),
                        "PUBLISHED", "通过", f.time.instant(), lowStockId), -1);
                tx.save(new Listing(highListingId, 0, f.merchant.id(), "WHOLESALE", offerHigh.id(),
                        offerHigh.version(), "PUBLISHED", "通过", f.time.instant(), highStockId), -1);
                return null;
            });

            var lockedOrder = new ArrayList<String>();
            var instrumented = new CheckoutCases(f.s, tx -> recordingStockRepo(tx, lockedOrder));
            CheckoutQuote quote = instrumented.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(highListingId, 1, ""),
                            new Commands.Selection(shared.listingA(), 2, ""),
                            new Commands.Selection(lowListingId, 4, ""),
                            new Commands.Selection(shared.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));

            TradeOrder order = instrumented.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            assertEquals(List.of(lowStockId, shared.stockId(), highStockId), lockedOrder);
            assertEquals(Map.of(lowStockId, 4, shared.stockId(), 5, highStockId, 1),
                    f.get(StockReservation.class, order.id()).quantities());
            assertEquals(1L, f.get(InventoryItem.class, shared.stockId()).version());
            assertEquals(5, f.get(InventoryItem.class, shared.stockId()).reserved());
        }
    }

    private record SharedStockFixture(String stockId, String listingA, String listingB) {}

    private static SharedStockFixture setupSharedStockListings(
            CoreVerification.Fixture f, String stockId, int onHand) {
        String img = f.proof(SELLER, "PRODUCT").id();
        var offerA = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                f.merchant.id(), "spu-sh-a-" + stockId, "SKU-SH-A", "共享库存商品A", "GENERAL", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                Set.of(DeliveryMethod.SHIP), 200, "说明A", List.of(img), onHand));
        var offerB = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                f.merchant.id(), "spu-sh-b-" + stockId, "SKU-SH-B", "共享库存商品B", "GENERAL", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 1500)), "",
                Set.of(DeliveryMethod.SHIP), 300, "说明B", List.of(img), onHand));
        String listingA = "lst_a_" + stockId;
        String listingB = "lst_c_" + stockId;
        f.db.transact(tx -> {
            tx.save(new InventoryItem(stockId, 0, f.merchant.id(), onHand, 0, 0, true), -1);
            tx.save(new Listing(listingA, 0, f.merchant.id(), "WHOLESALE", offerA.id(), offerA.version(),
                    "PUBLISHED", "通过", f.time.instant(), stockId), -1);
            tx.save(new Listing(listingB, 0, f.merchant.id(), "WHOLESALE", offerB.id(), offerB.version(),
                    "PUBLISHED", "通过", f.time.instant(), stockId), -1);
            return null;
        });
        return new SharedStockFixture(stockId, listingA, listingB);
    }

    private static CheckoutStockRepository recordingStockRepo(Repository tx, List<String> lockedOrder) {
        CheckoutStockRepository delegate = new TransactionalCheckoutStockRepository(tx);
        return new CheckoutStockRepository() {
            @Override
            public int availableQuantity(String stockId) {
                return delegate.availableQuantity(stockId);
            }

            @Override
            public InventoryItem lockForReservation(String stockId) {
                lockedOrder.add(stockId);
                return delegate.lockForReservation(stockId);
            }

            @Override
            public void reserve(InventoryItem current, int quantity) {
                delegate.reserve(current, quantity);
            }
        };
    }
}
