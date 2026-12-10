package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * 验证 Phase B-3 扁平化 {@code *RequestDTO} 接入 Jakarta {@code @Valid} 后，
 * {@code GlobalApiExceptionHandler} 对 {@code MethodArgumentNotValidException} 的精确状态码、错误码与零回执契约。
 */
class JakartaRequestValidationContractTest {

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(
                    f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    @Test
    void validAnnotationRejectsInvalidCommandDtosWith400InvalidArgumentAndZeroReceipts() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);
            long receiptsBefore = f.count(CommandReceipt.class);

            var blankOrder = api.command("order.cancel", buyerToken, f.key(), "{\"orderId\":\"   \"}");
            assertEquals(400, blankOrder.status(), blankOrder::bodyText);
            var blankBody = (Map<?, ?>) f.json.parse(blankOrder.bodyText());
            assertEquals("INVALID_ARGUMENT", blankBody.get("code"));
            assertEquals("REJECTED", blankBody.get("txOutcome"));
            assertFalse(blankBody.containsKey("data"));

            var nonPositiveQty = api.command(
                    "quotation.request", buyerToken, f.key(), "{\"lotId\":\"lot_1\",\"quantity\":0,\"message\":\"\"}");
            assertEquals(400, nonPositiveQty.status(), nonPositiveQty::bodyText);
            var qtyBody = (Map<?, ?>) f.json.parse(nonPositiveQty.bodyText());
            assertEquals("INVALID_ARGUMENT", qtyBody.get("code"));
            assertEquals("REJECTED", qtyBody.get("txOutcome"));

            var blankChannel = api.command(
                    "payment.create", buyerToken, f.key(), "{\"orderId\":\"ord_1\",\"channel\":\"\"}");
            assertEquals(400, blankChannel.status(), blankChannel::bodyText);
            var channelBody = (Map<?, ?>) f.json.parse(blankChannel.bodyText());
            assertEquals("INVALID_ARGUMENT", channelBody.get("code"));
            assertEquals("REJECTED", channelBody.get("txOutcome"));

            assertEquals(receiptsBefore, f.count(CommandReceipt.class));
        }
    }

    @Test
    void validAnnotationRejectsInvalidDedicatedRouteDtosWith400InvalidArgument() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String adminToken = issueToken(f, ADMIN);

            var blankLogin = api.post("/api/auth/login", Map.of(), "{\"login\":\"\",\"password\":\"secret\"}");
            assertEquals(400, blankLogin.status(), blankLogin::bodyText);
            var loginBody = (Map<?, ?>) f.json.parse(blankLogin.bodyText());
            assertEquals("INVALID_ARGUMENT", loginBody.get("code"));
            assertFalse(loginBody.containsKey("txOutcome"));

            var badBatch = api.post("/api/admin/reencrypt-pii", adminToken, "{\"batchLimit\":0}");
            assertEquals(400, badBatch.status(), badBatch::bodyText);
            var batchBody = (Map<?, ?>) f.json.parse(badBatch.bodyText());
            assertEquals("INVALID_ARGUMENT", batchBody.get("code"));
            assertFalse(batchBody.containsKey("txOutcome"));
        }
    }

    @Test
    void validAnnotationPreservesRegisteredDomainErrorCodesAt422() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String sellerToken = issueToken(f, SELLER);
            String buyerToken = issueToken(f, BUYER);
            long receiptsBefore = f.count(CommandReceipt.class);

            var emptyShipment = api.command(
                    "shipment.create",
                    sellerToken,
                    f.key(),
                    "{\"orderId\":\"ord_1\",\"quantities\":{},\"carrier\":\"SF\",\"trackingNo\":\"SF1\"}");
            assertEquals(422, emptyShipment.status(), emptyShipment::bodyText);
            var shipBody = (Map<?, ?>) f.json.parse(emptyShipment.bodyText());
            assertEquals("EMPTY_SHIPMENT", shipBody.get("code"));
            assertEquals("REJECTED", shipBody.get("txOutcome"));

            var emptyRefund = api.command(
                    "aftersales.open",
                    buyerToken,
                    f.key(),
                    "{\"orderId\":\"ord_1\",\"type\":\"REFUND_ONLY\",\"quantities\":{},\"includeFreight\":false,\"reason\":\"x\",\"evidenceIds\":[]}");
            assertEquals(422, emptyRefund.status(), emptyRefund::bodyText);
            var refundBody = (Map<?, ?>) f.json.parse(emptyRefund.bodyText());
            assertEquals("EMPTY_REFUND", refundBody.get("code"));
            assertEquals("REJECTED", refundBody.get("txOutcome"));

            assertEquals(receiptsBefore, f.count(CommandReceipt.class));
        }
    }
}
