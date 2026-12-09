package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.CoreVerification.BUYER;
import static com.yifulu.market.verification.CoreVerification.OTHER;
import static com.yifulu.market.verification.CoreVerification.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * F-LC-07 真实 MySQL 集成测试：
 * 验证共享 stockId 多挂牌同单结算在 InnoDB 行锁下的取消全额释放、支付全额扣减、preview 超量拒绝与并发无超卖无泄漏。
 */
class CheckoutSharedStockIdReservationIT {

    @Test
    void sharedStockIdCancelConfirmPreviewAndConcurrentContentionConserveInventoryOnMySql() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            // 1) 共享 stockId (onHand=10)，单笔下单 2+3=5 后取消，必须全额归零 reserved=0
            var cancelPair = setupSharedStock(f, "stk_it_cancel", 10);
            CheckoutQuote qCancel = f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(cancelPair.listingA(), 2, ""),
                            new Commands.Selection(cancelPair.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));
            TradeOrder oCancel = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(qCancel.id()));
            assertEquals(Map.of(cancelPair.stockId(), 5), f.get(StockReservation.class, oCancel.id()).quantities());
            assertEquals(5, f.get(InventoryItem.class, cancelPair.stockId()).reserved());
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(oCancel.id()));
            InventoryItem released = f.get(InventoryItem.class, cancelPair.stockId());
            assertEquals(10, released.onHand());
            assertEquals(0, released.reserved());

            // 2) 共享 stockId (onHand=8)，preview 6+6=12 必须直接拒绝 OUT_OF_STOCK
            var previewPair = setupSharedStock(f, "stk_it_preview", 8);
            BusinessException overPreview = assertThrows(BusinessException.class, () -> f.checkout.preview(
                    BUYER, f.key(), new Commands.Preview(
                            List.of(
                                    new Commands.Selection(previewPair.listingA(), 6, ""),
                                    new Commands.Selection(previewPair.listingB(), 6, "")),
                            CoreVerification.delivery("SHIP"), null, false)));
            assertEquals("OUT_OF_STOCK", overPreview.code());

            // 3) 共享 stockId (onHand=8)，双买家并发抢单各 2+3=5：InnoDB 排他行锁下恰好 1 成功 1 OUT_OF_STOCK，支付后守恒
            var racePair = setupSharedStock(f, "stk_it_race", 8);
            CheckoutQuote qBuyer = f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(racePair.listingA(), 2, ""),
                            new Commands.Selection(racePair.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));
            CheckoutQuote qOther = f.checkout.preview(OTHER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(racePair.listingA(), 2, ""),
                            new Commands.Selection(racePair.listingB(), 3, "")),
                    CoreVerification.delivery("SHIP"), null, false));
            var pool = Executors.newFixedThreadPool(2);
            var barrier = new CyclicBarrier(2);
            try {
                var key1 = f.key();
                var key2 = f.key();
                var r1 = pool.submit(() -> {
                    barrier.await(10, TimeUnit.SECONDS);
                    try {
                        return f.checkout.place(BUYER, key1, new ScalarRequests.PlaceOrder(qBuyer.id())).id();
                    } catch (BusinessException ex) {
                        return "ERR:" + ex.code();
                    }
                });
                var r2 = pool.submit(() -> {
                    barrier.await(10, TimeUnit.SECONDS);
                    try {
                        return f.checkout.place(OTHER, key2, new ScalarRequests.PlaceOrder(qOther.id())).id();
                    } catch (BusinessException ex) {
                        return "ERR:" + ex.code();
                    }
                });
                String out1 = r1.get(30, TimeUnit.SECONDS);
                String out2 = r2.get(30, TimeUnit.SECONDS);
                boolean firstWon = !out1.startsWith("ERR:");
                assertEquals(firstWon ? "ERR:OUT_OF_STOCK" : out1, firstWon ? out2 : "ERR:OUT_OF_STOCK");
                String winnerId = firstWon ? out1 : out2;
                InventoryItem afterRace = f.get(InventoryItem.class, racePair.stockId());
                assertEquals(5, afterRace.reserved());
                assertEquals(3, afterRace.available());
                assertEquals(Map.of(racePair.stockId(), 5), f.get(StockReservation.class, winnerId).quantities());

                f.paid(f.get(TradeOrder.class, winnerId));
                InventoryItem afterPaid = f.get(InventoryItem.class, racePair.stockId());
                assertEquals(3, afterPaid.onHand());
                assertEquals(0, afterPaid.reserved());
                assertEquals(5, afterPaid.sold());
            } finally {
                pool.shutdownNow();
            }
        });
    }

    private record Pair(String stockId, String listingA, String listingB) {}

    private static Pair setupSharedStock(CoreVerification.Fixture f, String stockId, int onHand) {
        String img = f.proof(SELLER, "PRODUCT").id();
        String offerAId = "off_a_" + stockId;
        String offerBId = "off_b_" + stockId;
        var offerA = new WholesaleOffer(
                offerAId, 0, f.merchant.id(), "spu-it-a-" + stockId, "SKU-IT-A-" + stockId, "IT共享A",
                "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                Set.of(DeliveryMethod.SHIP), 200, "说明A", List.of(img), Map.of(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var offerB = new WholesaleOffer(
                offerBId, 0, f.merchant.id(), "spu-it-b-" + stockId, "SKU-IT-B-" + stockId, "IT共享B",
                "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1500)), "",
                Set.of(DeliveryMethod.SHIP), 300, "说明B", List.of(img), Map.of(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        String listingA = "lst_a_" + stockId;
        String listingB = "lst_b_" + stockId;
        f.db.transact(tx -> {
            tx.save(offerA, -1);
            tx.save(offerB, -1);
            tx.save(new InventoryItem(stockId, 0, f.merchant.id(), onHand, 0, 0, true), -1);
            tx.save(new Listing(listingA, 0, f.merchant.id(), "WHOLESALE", offerA.id(), offerA.version(),
                    "PUBLISHED", "通过", f.time.instant(), stockId), -1);
            tx.save(new Listing(listingB, 0, f.merchant.id(), "WHOLESALE", offerB.id(), offerB.version(),
                    "PUBLISHED", "通过", f.time.instant(), stockId), -1);
            return null;
        });
        return new Pair(stockId, listingA, listingB);
    }
}
