package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.*;

import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.BusinessException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * B04 进货单与混批规则后端回归测试套件：
 * <ul>
 *   <li>#567：免单款起批混批组全部取消勾选后，{@code GET /api/cart} 虽然 {@code mixedProgress} 为空，
 *       但策略级 {@code CartLineDTO.waiveSkuMinimum} 仍为 {@code true}（非免单款或单位冲突时为 {@code false}），
 *       且低库存/未勾选免单款商品仍可按步长合法调整数量；</li>
 *   <li>#570：{@link MixedBatchPolicy} 与 {@code POST /api/commands/wholesale.mixed} 对 {@code QUANTITY}
 *       门槛严格校验 {@code minimum >= 2}，拒绝 {@code minimum=1} 返回 422 {@code INVALID_MIXED_MINIMUM}，
 *       同时继续允许 {@code QUANTITY minimum=2} 与 {@code AMOUNT minimum=1}。</li>
 * </ul>
 */
class B04CartWaiveAndMixedMinimumFixesTest {

    @Test
    void issue570_mixedPolicyQuantityRejectsMinimumOneAndAcceptsTwoOrAmountOne() {
        BusinessException domainRejected = assertThrows(
                BusinessException.class,
                () -> new MixedBatchPolicy("mix_q1", 0, "m1", "QUANTITY", 1, true, "件", true));
        assertSame(WholesaleErrorCode.INVALID_MIXED_MINIMUM, domainRejected.errorCode().orElseThrow());

        assertDoesNotThrow(() -> new MixedBatchPolicy("mix_q2", 0, "m1", "QUANTITY", 2, true, "件", true));
        assertDoesNotThrow(() -> new MixedBatchPolicy("mix_a1", 0, "m1", "AMOUNT", 1, false, "", true));

        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var sellerLogin = f.identity.register("b04_570_seller", "B04Pass#12345");
            var sellerActor = new Actor(sellerLogin.userId());
            var shop = f.merchantCases.apply(
                    sellerActor,
                    f.key(),
                    new MerchantApplyRequestDTO(
                            "混批校验测试商家",
                            f.proof(sellerActor, "QUALIFICATION").id(),
                            Set.of("GENERAL")));
            shop = f.merchantCases.reviewMerchant(
                    REVIEWER, f.key(), new Commands.MerchantReview(shop.id(), true, "ok", "payee_b04_570"));

            var rejectedResp = api.command(
                    "wholesale.mixed",
                    sellerLogin.token(),
                    f.key(),
                    new MixedCreateRequestDTO(shop.id(), "QUANTITY", 1, true, "件"));
            assertEquals(422, rejectedResp.status(), rejectedResp::bodyText);
            assertEquals("INVALID_MIXED_MINIMUM", rejectedResp.code(f.json));
            assertEquals("REJECTED", rejectedResp.txOutcome(f.json));

            var acceptedQtyResp = api.command(
                    "wholesale.mixed",
                    sellerLogin.token(),
                    f.key(),
                    new MixedCreateRequestDTO(shop.id(), "QUANTITY", 2, true, "箱"));
            assertEquals(200, acceptedQtyResp.status(), acceptedQtyResp::bodyText);

            var acceptedAmtResp = api.command(
                    "wholesale.mixed",
                    sellerLogin.token(),
                    f.key(),
                    new MixedCreateRequestDTO(shop.id(), "AMOUNT", 1, false, ""));
            assertEquals(200, acceptedAmtResp.status(), acceptedAmtResp::bodyText);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void issue567_cartProjectionRetainsLineWaiveSkuMinimumWhenAllMixedGroupLinesUnselected() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shop = f.merchant.id();
            var buyerLogin = f.identity.register("b04_567_buyer", "B04Pass#12345");
            var buyer = new Actor(buyerLogin.userId());

            var waivePolicy = f.listings.mixed(
                    SELLER, f.key(), new MixedCreateRequestDTO(shop, "QUANTITY", 20, true, "箱"));
            var noWaivePolicy = f.listings.mixed(
                    SELLER, f.key(), new MixedCreateRequestDTO(shop, "QUANTITY", 20, false, "箱"));

            var skuA = f.offer(10, 2, 50, waivePolicy.id(), "箱");
            var skuB = f.offer(10, 2, 8, waivePolicy.id(), "箱");
            var skuStandalone = f.offer(10, 2, 30);
            var skuNoWaive = f.offer(10, 2, 30, noWaivePolicy.id(), "箱");

            var c1 = f.cart.cart(buyer, f.key(), new CartChangeRequestDTO(skuA.id(), 6, -1L, true));
            var c2 = f.cart.cart(buyer, f.key(), new CartChangeRequestDTO(skuB.id(), 4, c1.version(), true));
            var c3 = f.cart.cart(
                    buyer, f.key(), new CartChangeRequestDTO(skuStandalone.id(), 10, c2.version(), true));
            var c4 = f.cart.cart(buyer, f.key(), new CartChangeRequestDTO(skuNoWaive.id(), 10, c3.version(), true));

            // 全部取消勾选
            var batchResp = api.command(
                    "cart.batchChange",
                    buyerLogin.token(),
                    f.key(),
                    new CartBatchChangeRequestDTO(
                            List.of(
                                    new CartItemMutationRequestDTO(skuA.id(), 6, null, false),
                                    new CartItemMutationRequestDTO(skuB.id(), 4, null, false),
                                    new CartItemMutationRequestDTO(skuStandalone.id(), 10, null, false),
                                    new CartItemMutationRequestDTO(skuNoWaive.id(), 10, null, false)),
                            c4.version()));
            assertEquals(200, batchResp.status(), batchResp::bodyText);

            var resp = api.get("/api/cart", Map.of(), buyerLogin.token());
            assertEquals(200, resp.status(), resp::bodyText);
            var data = resp.dataMap(f.json);
            var groups = (List<Map<String, Object>>) data.get("merchantGroups");
            assertEquals(1, groups.size());
            var group = groups.get(0);
            assertEquals(List.of(), group.get("mixedProgress"), "全取消勾选后 mixedProgress 应为空");

            var lines = (List<Map<String, Object>>) group.get("lines");
            var byId = new HashMap<String, Map<String, Object>>();
            for (var line : lines) {
                byId.put((String) line.get("listingId"), line);
            }
            assertEquals(Boolean.TRUE, byId.get(skuA.id()).get("waiveSkuMinimum"));
            assertEquals(Boolean.TRUE, byId.get(skuB.id()).get("waiveSkuMinimum"));
            assertEquals(Boolean.FALSE, byId.get(skuStandalone.id()).get("waiveSkuMinimum"));
            assertEquals(Boolean.FALSE, byId.get(skuNoWaive.id()).get("waiveSkuMinimum"));

            // 同时校验领域投影与未勾选态按步长调整低库存品 SKU-B (4 -> 6 <= 8) 合法成功
            CatalogQueryService.CartView view = f.query.cartView(buyer);
            var pricedB = (CatalogQueryService.PricedCartLineView) view.merchantGroups().get(0).lines().stream()
                    .filter(l -> l.listingId().equals(skuB.id()))
                    .findFirst()
                    .orElseThrow();
            assertTrue(pricedB.waiveSkuMinimum());

            var stepResp = api.command(
                    "cart.change",
                    buyerLogin.token(),
                    f.key(),
                    new CartChangeRequestDTO(skuB.id(), 6, view.version(), false));
            assertEquals(200, stepResp.status(), stepResp::bodyText);
        }
    }
}
