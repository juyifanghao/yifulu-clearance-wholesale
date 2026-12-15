package com.yifulu.market.verification;

import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointUpdateRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.commerce.CheckoutCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Wave 3 W3-01 行为锁定特征测试：锁定 CheckoutCases 多 SKU 混批、锁序、自提规则与清仓报价不变量。 */
class CheckoutCasesComplexityBehaviorTest {

    @Test
    void mixedBatchPreviewSortsDeterministicallyAndPlaceLocksInventoryInAscendingStockIdOrder() {
        try (var f = new MarketTestWorld()) {
            var policy = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 10, true, "件"));
            String img = f.proof(SELLER, "PRODUCT").id();
            var offerA = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-lock-a", "SKU-LOCK-A", "混批商品A", "GENERAL", "件",
                    8, 1, List.of(new WholesaleOffer.Tier(1, 1200)), policy.id(),
                    Set.of(DeliveryMethod.SHIP), 800, "说明A", List.of(img), 30));
            Listing listingA = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerA.id(), offerA.version(), true, "通过"));
            var offerB = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-lock-b", "SKU-LOCK-B", "混批商品B", "GENERAL", "件",
                    8, 1, List.of(new WholesaleOffer.Tier(1, 2000)), policy.id(),
                    Set.of(DeliveryMethod.SHIP), 1500, "说明B", List.of(img), 30));
            Listing listingB = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerB.id(), offerB.version(), true, "通过"));

            // 故意按 listingId 降序传入，验证 preview 排序及单 SKU 不得豁免起订量
            List<Listing> descending = List.of(listingA, listingB).stream()
                    .sorted(Comparator.comparing(Listing::id).reversed())
                    .toList();
            BusinessException singleSkuRejected = assertThrows(BusinessException.class, () -> f.checkout.preview(
                    BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(descending.get(0).id(), 5, "")),
                            MarketTestWorld.delivery("SHIP"), null, false)));
            assertEquals("BELOW_MINIMUM", singleSkuRejected.code());

            var lockedStockOrder = new ArrayList<String>();
            var instrumentedCheckout = new CheckoutCases(f.s, tx -> recordingStockRepo(tx, lockedStockOrder));

            CheckoutQuote quote = instrumentedCheckout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(descending.get(0).id(), 5, ""),
                            new Commands.Selection(descending.get(1).id(), 5, "")),
                    MarketTestWorld.delivery("SHIP"), null, false));
            List<String> expectedSortedListingIds = List.of(listingA.id(), listingB.id()).stream().sorted().toList();
            assertEquals(expectedSortedListingIds, quote.lines().stream().map(OrderLine::listingId).toList());
            assertEquals(5L * 1200L + 5L * 2000L, quote.goodsCents());
            assertEquals(800L + 1500L, quote.freightCents());
            assertEquals(quote.goodsCents() + quote.freightCents(), quote.totalCents());
            assertTrue(quote.boundVersions().containsKey("mixed:" + policy.id()));

            TradeOrder order = instrumentedCheckout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            List<String> expectedLockOrder = quote.lines().stream().map(OrderLine::stockId).sorted().toList();
            assertEquals(expectedLockOrder, lockedStockOrder);
            assertEquals(quote.totalCents(), order.totalCents());
            assertEquals(5, f.get(InventoryItem.class, listingA.stockId()).reserved());
            assertEquals(5, f.get(InventoryItem.class, listingB.stockId()).reserved());
        }
    }

    @Test
    void placeLocksInventoryInAscendingStockIdOrderEvenWhenQuoteLinesHaveDescendingStockIds() {
        try (var f = new MarketTestWorld()) {
            String img = f.proof(SELLER, "PRODUCT").id();
            // 构造 listingId 升序但 stockId 严格降序的挂牌：off_a_first -> stk_z_high，off_b_second -> stk_a_low
            String firstListingId = "off_a_first";
            String secondListingId = "off_b_second";
            String highStockId = "stk_z_high";
            String lowStockId = "stk_a_low";
            var offerFirst = new WholesaleOffer(
                    firstListingId, 0, f.merchant.id(), "spu-rev-a", "SKU-REV-A", "逆序锁序商品A", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                    Set.of(DeliveryMethod.SHIP), 300, "说明A", List.of(img), Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    "PUBLISHED", "通过", f.time.instant(), highStockId);
            var offerSecond = new WholesaleOffer(
                    secondListingId, 0, f.merchant.id(), "spu-rev-b", "SKU-REV-B", "逆序锁序商品B", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 1500)), "",
                    Set.of(DeliveryMethod.SHIP), 400, "说明B", List.of(img), Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    "PUBLISHED", "通过", f.time.instant(), lowStockId);
            f.db.transact(tx -> {
                tx.save(new InventoryItem(highStockId, 0, f.merchant.id(), 20, 0, 0, true), -1);
                tx.save(new InventoryItem(lowStockId, 0, f.merchant.id(), 20, 0, 0, true), -1);
                tx.save(offerFirst, -1);
                tx.save(offerSecond, -1);
                return null;
            });

            var lockedStockOrder = new ArrayList<String>();
            var instrumentedCheckout = new CheckoutCases(f.s, tx -> recordingStockRepo(tx, lockedStockOrder));

            CheckoutQuote quote = instrumentedCheckout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(
                            new Commands.Selection(secondListingId, 3, ""),
                            new Commands.Selection(firstListingId, 2, "")),
                    MarketTestWorld.delivery("SHIP"), null, false));
            // preview 按 listingId 升序输出，导致 quote.lines() 中的 stockId 为降序 [stk_z_high, stk_a_low]
            assertEquals(List.of(firstListingId, secondListingId),
                    quote.lines().stream().map(OrderLine::listingId).toList());
            assertEquals(List.of(highStockId, lowStockId),
                    quote.lines().stream().map(OrderLine::stockId).toList());

            // place 必须独立按 stockId 升序 [stk_a_low, stk_z_high] 加锁（删掉排序会在此必挂）
            TradeOrder order = instrumentedCheckout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            assertEquals(List.of(lowStockId, highStockId), lockedStockOrder);
            assertEquals(quote.totalCents(), order.totalCents());
            assertEquals(2, f.get(InventoryItem.class, highStockId).reserved());
            assertEquals(3, f.get(InventoryItem.class, lowStockId).reserved());
        }
    }

    @Test
    void pickupEligibilityAndStorefrontFallbackHoldIdenticallyAcrossPreviewAndPlace() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 20);
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new StorefrontSaveRequestDTO(f.merchant.id(), "自提测试店", "", "", "400-100-2000", "总仓自提地址"));
            var point = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new PickupPointCreateRequestDTO(
                            f.merchant.id(), "城北自提点", "杭州市拱墅区测试路10号", "0571-88880001", "09:00-18:00"));

            // 存在启用自提点但未指定 pickupPointId -> preview 拒绝
            BusinessException missingPoint = assertThrows(BusinessException.class, () -> f.checkout.preview(
                    BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery("PICKUP", "买家", "13800000000", ""), null, false)));
            assertEquals("PICKUP_POINT_REQUIRED", missingPoint.code());

            // 指定有效自提点 preview 成功，但下单前停用自提点 -> place 拒绝且零预占
            CheckoutQuote pointQuote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery("PICKUP", "买家", "13800000000", "", point.id()), null, false));
            assertEquals(point.id(), pointQuote.delivery().pickupPointId());
            assertEquals(0L, pointQuote.freightCents());

            f.merchantCases.updatePickupPoint(SELLER, f.key(), new PickupPointUpdateRequestDTO(
                    point.id(), point.name(), point.address(), point.contactPhone(), point.businessHours(), false));
            BusinessException disabledAtPlace = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(pointQuote)));
            assertEquals("PICKUP_POINT_DISABLED", disabledAtPlace.code());
            assertEquals(0, f.count(TradeOrder.class));
            assertEquals(0, f.count(StockReservation.class));

            // 全部自提点停用且门店有自提地址 -> 回退门店自提地址并绑定 storefront 版本
            CheckoutQuote fallbackQuote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery("PICKUP", "买家", "13800000000", ""), null, false));
            assertEquals("总仓自提地址", fallbackQuote.delivery().address());
            assertTrue(fallbackQuote.boundVersions().containsKey("storefront:" + f.merchant.id()));

            // 下单前修改门店地址导致已确认试算摘要与门店版本漂移 -> 携原 expectedPreviewId 下单必须拒绝且零预占，重试算后按新权威地址落单
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new StorefrontSaveRequestDTO(f.merchant.id(), "自提测试店", "", "", "400-100-2000", "新自提地址"));
            BusinessException storefrontDrifted = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(fallbackQuote)));
            assertEquals("CHECKOUT_CHANGED_REPREVIEW", storefrontDrifted.code());
            assertEquals(0, f.count(TradeOrder.class));
            assertEquals(0, f.count(StockReservation.class));

            CheckoutQuote refreshedFallbackQuote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery("PICKUP", "买家", "13800000000", ""), null, false));
            TradeOrder fallbackOrder = f.checkout.place(
                    BUYER, f.key(), Commands.PlaceOrder.fromQuote(refreshedFallbackQuote));
            assertEquals("新自提地址", fallbackOrder.delivery().address());
            assertEquals(fallbackQuote.totalCents(), fallbackOrder.totalCents());
        }
    }

    @Test
    void clearanceRejectsFromCartAndClampsQuoteExpiryToQuotationDeadline() {
        try (var f = new MarketTestWorld()) {
            ClearanceLot lot = f.lot("PIECE", 6);
            var wholesale = f.offer(1, 1, 10);
            // 先把合法批发项放入进货车，再试图用 fromCart=true 结算清仓批次
            f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(wholesale.id(), 1, -1));
            BusinessException clearanceFromCart = assertThrows(BusinessException.class, () -> f.checkout.preview(
                    BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 1, "")),
                            MarketTestWorld.delivery("SHIP"), null, true)));
            assertEquals("CART_CHANGED_REPREVIEW", clearanceFromCart.code());

            var req = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 2, "急需两台"));
            Instant tighterDeadline = f.time.instant().plusSeconds(60);
            var issued = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(req.id(), 78000L, tighterDeadline));
            f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(issued.id()));

            CheckoutQuote quote1 = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 2, issued.id())),
                            MarketTestWorld.delivery("SHIP"), null, false));
            assertEquals(tighterDeadline, quote1.expiresAt());
            assertEquals(78000L, quote1.goodsCents());

            CheckoutQuote quote2 = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 2, issued.id())),
                            MarketTestWorld.delivery("SHIP"), null, false));

            Commands.PlaceOrder base1 = Commands.PlaceOrder.fromQuote(quote1);
            TradeOrder placed = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    base1.selections(), base1.delivery(), base1.pickupPointId(), base1.fromCart(),
                    base1.expectedTotalCents(), base1.expectedPreviewId(), base1.purchasePurpose(), true));
            assertEquals(78000L, placed.goodsCents());
            // 同一报价单已被消费，再次使用该报价单下单必须拒绝
            Commands.PlaceOrder base2 = Commands.PlaceOrder.fromQuote(quote2);
            BusinessException reuseRejected = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                            base2.selections(), base2.delivery(), base2.pickupPointId(), base2.fromCart(),
                            base2.expectedTotalCents(), base2.expectedPreviewId(), base2.purchasePurpose(), true)));
            assertEquals("QUOTE_EXPIRED_OR_UNAVAILABLE", reuseRejected.code());
        }
    }

    private static CheckoutStockRepository recordingStockRepo(Repository tx, List<String> lockedStockOrder) {
        CheckoutStockRepository delegate = new TransactionalCheckoutStockRepository(tx);
        return new CheckoutStockRepository() {
            @Override
            public int availableQuantity(String stockId) {
                return delegate.availableQuantity(stockId);
            }

            @Override
            public InventoryItem lockForReservation(String stockId) {
                lockedStockOrder.add(stockId);
                return delegate.lockForReservation(stockId);
            }

            @Override
            public void reserve(InventoryItem current, int quantity) {
                delegate.reserve(current, quantity);
            }
        };
    }
}
