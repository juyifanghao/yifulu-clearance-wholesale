package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Regression suite for issue #126:
 * Enforces cart selected-intent coverage invariant across checkout.preview and order.place
 * while preserving concurrent cart increase delta (T148/B002), cross-merchant edits,
 * direct buy (fromCart=false), and idempotent replay after successful placement.
 */
class CartCheckoutConsistencyTest {

    private static final class Scenario {
        final MarketTestWorld f;
        final ApiRouter router;
        final String buyerToken;
        final Listing mainSku;
        final Listing secondSameShopSku;
        final Listing otherShopSku;

        Scenario(MarketTestWorld f) {
            this.f = f;
            this.router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases, f.query, f.jobs, f.commands);
            var buyerSession = f.identity.register("cart_sync_buyer", "CartSyncPass#1234");
            this.buyerToken = buyerSession.token();

            String img1 = f.proof(SELLER, "PRODUCT").id();
            var offer1 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-126-a", "sku-126-a", "测试批发品A", "GENERAL", "件",
                    5, 5, List.of(new WholesaleOffer.Tier(1, 2800)), "",
                    Set.of(DeliveryMethod.SHIP), 1000, "说明", List.of(img1), 50));
            this.mainSku = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(offer1.id(), offer1.version(), true, "通过"));

            var offer2 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-126-b", "sku-126-b", "同店批发品B", "GENERAL", "件",
                    5, 5, List.of(new WholesaleOffer.Tier(1, 1500)), "",
                    Set.of(DeliveryMethod.SHIP), 500, "说明", List.of(img1), 50));
            this.secondSameShopSku = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(offer2.id(), offer2.version(), true, "通过"));

            var pOther = f.proof(OTHER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(OTHER, f.key(),
                    new MerchantApply("对照店铺二", pOther.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-m2-126", SellerType.MERCHANT));
            String img2 = f.proof(OTHER, "PRODUCT").id();
            var otherOffer = f.listings.wholesale(OTHER, f.key(), new Commands.WholesaleCreate(
                    m2.id(), "spu-126-other", "sku-126-other", "异店对照品", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 900)), "",
                    Set.of(DeliveryMethod.SHIP), 0, "说明", List.of(img2), 30));
            this.otherShopSku = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(otherOffer.id(), otherOffer.version(), true, "通过"));
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> postCommand(String command, Object payload, String idempotencyKey, int expectedStatus) {
            var req = new Request("POST", "/api/commands/" + command, Map.of(),
                    Map.of("authorization", "Bearer " + buyerToken, "idempotency-key", idempotencyKey),
                    f.json.encode(payload), "127.0.0.1");
            var resp = router.handle(req);
            assertEquals(expectedStatus, resp.status(),
                    "Unexpected HTTP status for " + command + ": "
                            + new String(resp.body(), StandardCharsets.UTF_8));
            return (Map<String, Object>) f.json.parse(new String(resp.body(), StandardCharsets.UTF_8));
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> postCommand(String command, Object payload, int expectedStatus) {
            return postCommand(command, payload, f.key(), expectedStatus);
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> getCart() {
            var req = new Request("GET", "/api/cart", Map.of(),
                    Map.of("authorization", "Bearer " + buyerToken), "", "127.0.0.1");
            var resp = router.handle(req);
            assertEquals(200, resp.status());
            var body = (Map<String, Object>) f.json.parse(new String(resp.body(), StandardCharsets.UTF_8));
            return (Map<String, Object>) body.get("data");
        }

        int reservedQty(Listing listing) {
            return f.get(InventoryItem.class, listing.stockId()).reserved();
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void cartReductionBlocksStalePlaceWithoutReservingAndAllowsReconfirmedOrder() {
        try (var f = new MarketTestWorld()) {
            var s = new Scenario(f);
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 10, "selected", true),
                    Map.of("listingId", s.otherShopSku.id(), "quantity", 4, "selected", false))), 200);

            var preview1 = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 10, "")),
                            delivery("SHIP"), null, true),
                    200).get("data");
            assertEquals(28000, ((Number) preview1.get("goodsCents")).intValue());
            assertEquals(1000, ((Number) preview1.get("freightCents")).intValue());
            assertEquals(29000, ((Number) preview1.get("totalCents")).intValue());

            // Window B reduces quantity 10 -> 5
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 5, "selected", true))), 200);

            // Window A stale submit must be rejected with 409 CART_CHANGED_REPREVIEW and zero side effects
            var err = s.postCommand("order.place", new PlaceOrder((String) preview1.get("id")), 409);
            assertEquals("CART_CHANGED_REPREVIEW", err.get("code"));
            assertEquals(0, f.count(TradeOrder.class));
            assertEquals(0, f.count(StockReservation.class));
            assertEquals(0, s.reservedQty(s.mainSku));

            // Stale preview with old quantity 10 must also fail with 409 CART_CHANGED_REPREVIEW
            var stalePreviewErr = s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 10, "")),
                            delivery("SHIP"), null, true),
                    409);
            assertEquals("CART_CHANGED_REPREVIEW", stalePreviewErr.get("code"));

            // Window A refreshes preview for 5 units -> 140 + 10 = 150 yuan, then confirms and places order
            var preview2 = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 5, "")),
                            delivery("SHIP"), null, true),
                    200).get("data");
            assertEquals(14000, ((Number) preview2.get("goodsCents")).intValue());
            assertEquals(1000, ((Number) preview2.get("freightCents")).intValue());
            assertEquals(15000, ((Number) preview2.get("totalCents")).intValue());

            String placeKey = f.key();
            var order = (Map<String, Object>) s.postCommand("order.place",
                    new PlaceOrder((String) preview2.get("id")), placeKey, 200).get("data");
            assertEquals(15000, ((Number) order.get("totalCents")).intValue());
            assertEquals(5, ((Number) ((Map<?, ?>) ((List<?>) order.get("lines")).get(0)).get("quantity")).intValue());
            assertEquals(1, f.count(TradeOrder.class));
            assertEquals(5, s.reservedQty(s.mainSku));

            // Idempotent replay with same key after cart deduction must still return committed order
            var replay = (Map<String, Object>) s.postCommand("order.place",
                    new PlaceOrder((String) preview2.get("id")), placeKey, 200).get("data");
            assertEquals(order.get("id"), replay.get("id"));
            assertEquals(1, f.count(TradeOrder.class));

            // Cart deducted mainSku completely while preserving unselected otherShopSku
            var items = (List<Map<String, Object>>) s.getCart().get("items");
            assertEquals(1, items.size());
            assertEquals(s.otherShopSku.id(), items.get(0).get("listingId"));
            assertEquals(4, ((Number) items.get(0).get("quantity")).intValue());
            assertEquals(Boolean.FALSE, items.get(0).get("selected"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void cartRemovalAndUnselectionBlockStalePlaceAndPreserveUnselectedItem() {
        try (var f = new MarketTestWorld()) {
            var s = new Scenario(f);
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 10, "selected", true),
                    Map.of("listingId", s.otherShopSku.id(), "quantity", 4, "selected", false))), 200);

            var preview1 = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 10, "")),
                            delivery("SHIP"), null, true),
                    200).get("data");

            // Case A: Window B unselects mainSku
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 10, "selected", false))), 200);

            var unselectErr = s.postCommand("order.place", new PlaceOrder((String) preview1.get("id")), 409);
            assertEquals("CART_CHANGED_REPREVIEW", unselectErr.get("code"));
            assertEquals(0, f.count(TradeOrder.class));
            assertEquals(0, f.count(StockReservation.class));
            assertEquals(0, s.reservedQty(s.mainSku));

            // Unselected item must remain in cart untouched
            var cartAfterUnselect = (List<Map<String, Object>>) s.getCart().get("items");
            assertEquals(2, cartAfterUnselect.size());
            var mainAfterUnselect = cartAfterUnselect.stream()
                    .filter(it -> s.mainSku.id().equals(it.get("listingId"))).findFirst().orElseThrow();
            assertEquals(Boolean.FALSE, mainAfterUnselect.get("selected"));
            assertEquals(10, ((Number) mainAfterUnselect.get("quantity")).intValue());

            // Case B: Re-select, preview, then Window B removes mainSku
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 10, "selected", true))), 200);
            var preview2 = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 10, "")),
                            delivery("SHIP"), null, true),
                    200).get("data");

            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 0))), 200);

            var removeErr = s.postCommand("order.place", new PlaceOrder((String) preview2.get("id")), 409);
            assertEquals("CART_CHANGED_REPREVIEW", removeErr.get("code"));
            assertEquals(0, f.count(TradeOrder.class));
            assertEquals(0, f.count(StockReservation.class));
            assertEquals(0, s.reservedQty(s.mainSku));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void partialMultiLineRemovalBlocksAllReservationsWhileOtherShopIncreaseAndDirectBuyRemainAllowed() {
        try (var f = new MarketTestWorld()) {
            var s = new Scenario(f);
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "quantity", 10, "selected", true),
                    Map.of("listingId", s.secondSameShopSku.id(), "quantity", 5, "selected", true),
                    Map.of("listingId", s.otherShopSku.id(), "quantity", 4, "selected", false))), 200);

            // 1) Multi-line checkout: removing one of two lines rejects entire place with 0 reservations on both SKUs
            var multiPreview = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(
                            new Commands.Selection(s.mainSku.id(), 10, ""),
                            new Commands.Selection(s.secondSameShopSku.id(), 5, "")),
                            delivery("SHIP"), null, true),
                    200).get("data");

            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.secondSameShopSku.id(), "quantity", 0))), 200);

            var multiErr = s.postCommand("order.place", new PlaceOrder((String) multiPreview.get("id")), 409);
            assertEquals("CART_CHANGED_REPREVIEW", multiErr.get("code"));
            assertEquals(0, f.count(TradeOrder.class));
            assertEquals(0, s.reservedQty(s.mainSku));
            assertEquals(0, s.reservedQty(s.secondSameShopSku));

            // 2) Modifying another shop's item and increasing mainSku (10 -> 15) both allow checkout of 10 units
            var singlePreview = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 10, "")),
                            delivery("SHIP"), null, true),
                    200).get("data");

            // Edit other shop's item (qty 4 -> 9, selected -> true)
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.otherShopSku.id(), "quantity", 9, "selected", true))), 200);
            // Concurrent increase on mainSku (10 -> 15, still selected)
            s.postCommand("cart.batchChange", Map.of("items", List.of(
                    Map.of("listingId", s.mainSku.id(), "delta", 5, "selected", true))), 200);

            var placed = (Map<String, Object>) s.postCommand("order.place",
                    new PlaceOrder((String) singlePreview.get("id")), 200).get("data");
            assertEquals(29000, ((Number) placed.get("totalCents")).intValue());
            assertEquals(10, s.reservedQty(s.mainSku));

            var remainingItems = (List<Map<String, Object>>) s.getCart().get("items");
            assertEquals(2, remainingItems.size());
            var remainingMain = remainingItems.stream()
                    .filter(it -> s.mainSku.id().equals(it.get("listingId"))).findFirst().orElseThrow();
            var remainingOther = remainingItems.stream()
                    .filter(it -> s.otherShopSku.id().equals(it.get("listingId"))).findFirst().orElseThrow();
            assertEquals(5, ((Number) remainingMain.get("quantity")).intValue());
            assertEquals(9, ((Number) remainingOther.get("quantity")).intValue());

            // 3) Direct buy (fromCart=false) is completely unaffected by cart state and does not deduct cart
            var directPreview = (Map<String, Object>) s.postCommand("checkout.preview",
                    new Commands.Preview(List.of(new Commands.Selection(s.mainSku.id(), 10, "")),
                            delivery("SHIP"), null, false),
                    200).get("data");
            s.postCommand("order.place", new PlaceOrder((String) directPreview.get("id")), 200);
            var afterDirect = (List<Map<String, Object>>) s.getCart().get("items");
            var mainAfterDirect = afterDirect.stream()
                    .filter(it -> s.mainSku.id().equals(it.get("listingId"))).findFirst().orElseThrow();
            assertEquals(5, ((Number) mainAfterDirect.get("quantity")).intValue());
        }
    }
}
