package com.yifulu.market.verification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.ClearanceLot;
import com.yifulu.market.domain.catalog.Disclosure;
import com.yifulu.market.domain.identity.Session;
import com.yifulu.market.domain.operations.Records.CommandReceipt;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.WholesaleOffer;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.types.CodedEnum;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class CommandRequestContractTest {
    @Test
    void everyRegisteredRequestPreservesItsPublishedWireShapeAndHasNoDomainInputs() {
        try (var f = new Fixture()) {
            var mapped = new TreeSet<String>();
            for (var spec : f.commands.commands()) {
                if (spec.type() != spec.publishedType()) {
                    mapped.add(spec.name());
                    assertEquals("com.yifulu.market.api.dto", spec.type().getPackageName());
                }
                assertWireShape(spec.publishedType(), spec.type());
            }
            assertEquals(Set.of("merchant.review", "merchant.sellerType", "category.save", "clearance.create",
                    "clearance.revise", "wholesale.create", "wholesale.revise", "wholesale.reprice",
                    "checkout.preview"), mapped);
        }
    }

    private static void assertWireShape(Type published, Type input) {
        if (published instanceof ParameterizedType p) {
            var http = assertInstanceOf(ParameterizedType.class, input);
            assertEquals(p.getRawType(), http.getRawType());
            var args = p.getActualTypeArguments();
            assertEquals(args.length, http.getActualTypeArguments().length);
            for (int i = 0; i < args.length; i++)
                assertWireShape(args[i], http.getActualTypeArguments()[i]);
            return;
        }
        var old = (Class<?>) published;
        var http = (Class<?>) input;
        assertFalse(http.getPackageName().startsWith("com.yifulu.market.domain"), http::getName);
        if (old.isRecord()) {
            assertTrue(http.isRecord());
            var fields = old.getRecordComponents();
            var inputs = http.getRecordComponents();
            assertEquals(fields.length, inputs.length);
            for (int i = 0; i < fields.length; i++) {
                assertEquals(fields[i].getName(), inputs[i].getName());
                assertWireShape(fields[i].getGenericType(), inputs[i].getGenericType());
            }
        } else if (old.isEnum()) {
            assertTrue(http.isEnum());
            assertEquals(Arrays.toString(old.getEnumConstants()), Arrays.toString(http.getEnumConstants()));
            assertEquals(((CodedEnum) old.getEnumConstants()[0]).invalidCode(),
                    ((CodedEnum) http.getEnumConstants()[0]).invalidCode());
        } else {
            assertEquals(old, http);
        }
    }

    @Test
    void allNineHttpRequestsReuseReceiptsWrittenWithTheOriginalCaseCommands() {
        try (var f = new Fixture()) {
            var http = new Http(f);
            var pending = f.merchantCases.apply(OTHER, f.key(), new Commands.MerchantApply("申请方",
                    f.proof(OTHER, "QUALIFICATION").id(), Set.of("GENERAL")));
            http.replay("merchant.review", REVIEWER, new Commands.MerchantReview(pending.id(), true, "通过", "payee"),
                    f.merchantCases::reviewMerchant);
            http.replay("merchant.sellerType", REVIEWER,
                    new Commands.MerchantSellerTypeChange(pending.id(), "SELF_OPERATED", "复核"),
                    f.merchantCases::changeSellerType);
            http.replay("category.save", ADMIN, new Commands.CategorySave("TOOLS", "工具", "",
                    Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 2, true), f.merchantCases::saveCategory);

            String image = f.proof(SELLER, "PRODUCT").id();
            var methods = Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP);
            var disclosure = new Disclosure("OTHER", "无缺陷", 2022, "库区", List.of(image), "到店", "验收", "v1");
            var expires = f.time.instant().plusSeconds(86400);
            var lot = http.replay("clearance.create", SELLER, new Commands.ClearanceCreate(f.merchant.id(),
                    "一批桌椅", "GENERAL", "PIECE", List.of(new ClearanceLot.AssetLine("asset-1", "桌", 3, "件")),
                    7700, true, disclosure, methods, 300, expires), f.listings::clearance);
            http.replay("clearance.revise", SELLER, new Commands.ClearanceRevise(lot.id(), lot.version(), "课桌",
                    5600, false, disclosure, methods, 250, expires), f.listings::reviseClearance);
            var tiers = List.of(new WholesaleOffer.Tier(1, 500), new WholesaleOffer.Tier(3, 475));
            var offer = http.replay("wholesale.create", SELLER, new Commands.WholesaleCreate(f.merchant.id(),
                    "spu", "sku", "胶带", "GENERAL", "件", 1, 1, tiers, "", methods, 110, "蓝色",
                    List.of(image), 8, Map.of("color", "蓝"), "COMPANY_WAREHOUSE", null, null, null),
                    f.listings::wholesale);
            var revised = http.replay("wholesale.revise", SELLER,
                    new Commands.WholesaleRevise(offer.id(), offer.version(),
                            "胶带", "绿色", List.of(image), methods, 120, Map.of("color", "绿")),
                    f.listings::reviseWholesale);
            http.replay("wholesale.reprice", SELLER, new Commands.Reprice(offer.id(), revised.version(), 2, 1, tiers),
                    f.listings::reprice);
            var published = f.offer(1, 1, 4);
            http.replay("checkout.preview", BUYER,
                    new Commands.Preview(List.of(new Commands.Selection(published.id(), 2, "")),
                            delivery("SHIP")),
                    f.checkout::preview);
        }
    }

    @FunctionalInterface
    private interface Case<C, R> {
        R call(Actor actor, String key, C command);
    }

    private static final class Http {
        final Fixture f;
        final ApiRouter router;
        final Map<Actor, String> tokens = new HashMap<>();

        Http(Fixture f) {
            this.f = f;
            this.router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
        }

        Map<?, ?> post(String name, Actor actor, String key, String json, int expectedStatus) {
            String token = tokens.computeIfAbsent(actor, a -> {
                String issued = f.s.security.token();
                f.db.transact(tx -> {
                    tx.save(new Session(f.s.security.hash(issued), 0, a.userId(), f.time.instant().plusSeconds(900),
                            false), -1);
                    return null;
                });
                return issued;
            });
            var result = router.handle(new Request("POST", "/api/commands/" + name, Map.of(),
                    Map.of("authorization", "Bearer " + token, "idempotency-key", key), json, "local"));
            String body = new String(result.body(), StandardCharsets.UTF_8);
            assertEquals(expectedStatus, result.status(), name + " " + body);
            return (Map<?, ?>) f.json.parse(body);
        }

        <C, R extends Aggregate> R replay(String name, Actor actor, C command, Case<C, R> original) {
            String key = f.key();
            R expected = original.call(actor, key, command);
            long receipts = f.count(CommandReceipt.class);
            var body = post(name, actor, key, f.json.encode(command), 200);
            assertEquals(expected.id(), ((Map<?, ?>) body.get("data")).get("id"));
            assertEquals(receipts, f.count(CommandReceipt.class));
            return expected;
        }

        void rejected(String name, String json, String code) {
            assertEquals(code, post(name, BUYER, f.key(), json, 422).get("code"));
        }
    }

    @Test
    void freshPreviewWithLegacyOmissionsAndWhitespaceReplaysThroughTheCase() {
        try (var f = new Fixture()) {
            var http = new Http(f);
            String id = f.offer(1, 1, 4).id();
            String wire = f.json.encode(Map.of(
                    "selections", List.of(Map.of("listingId", id, "quantity", 2)),
                    "delivery",
                    Map.of("method", " SHIP ", "receiver", " buyer ", "phone", "123", "address", " road ")));
            String key = f.key();
            long receipts = f.count(CommandReceipt.class);
            var body = http.post("checkout.preview", BUYER, key, wire, 200);
            var original = f.json.decode(wire, Commands.Preview.class);
            var replay = f.checkout.preview(BUYER, key, original);
            assertEquals(replay.id(), ((Map<?, ?>) body.get("data")).get("id"));
            var changed = new Commands.Preview(List.of(new Commands.Selection(id, 1, null)), original.delivery(),
                    original.pickupPointId(), original.fromCart());
            assertEquals("IDEMPOTENCY_CONFLICT",
                    http.post("checkout.preview", BUYER, key, f.json.encode(changed), 409).get("code"));
            assertEquals(receipts + 1, f.count(CommandReceipt.class));
        }
    }

    @Test
    void replaysFrozenHttpReceiptFromE347345AndRejectsChangedQuantity() throws Exception {
        try (var f = new Fixture();
                var stream = getClass().getResourceAsStream("/request-contracts/e347345-checkout-preview.json")) {
            assertNotNull(stream);
            var sample = (Map<?, ?>) f.json.parse(new String(stream.readAllBytes(), StandardCharsets.UTF_8));
            var receipt = f.json.convert(sample.get("receipt"), CommandReceipt.class);
            var key = (String) sample.get("key");
            var wire = (String) sample.get("wire");
            f.db.transact(tx -> {
                tx.save(receipt, -1);
                return null;
            });
            long receipts = f.count(CommandReceipt.class);
            var http = new Http(f);
            var data = (Map<?, ?>) http.post("checkout.preview", BUYER, key, wire, 200).get("data");
            var historical = (Map<?, ?>) f.json.parse(receipt.resultJson());
            assertEquals(historical.get("id"), data.get("id"));
            assertEquals(historical.get("totalCents"), data.get("totalCents"));
            assertEquals(historical.get("delivery"), data.get("delivery"));
            var changed = wire.replace("\"quantity\":2", "\"quantity\":1");
            assertNotEquals(wire, changed);
            assertEquals("IDEMPOTENCY_CONFLICT", http.post("checkout.preview", BUYER, key, changed, 409).get("code"));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(receipt, f.get(CommandReceipt.class, receipt.id()));
        }
    }

    @Test
    void strictInputAndNestedConstructorErrorsSurviveTheHttpBoundary() {
        try (var f = new Fixture()) {
            var h = new Http(f);
            long receipts = f.count(CommandReceipt.class);
            h.rejected("merchant.review", "{\"approve\":true,\"sellerType\":\"factory\"}", "INVALID_SELLER_TYPE");
            h.rejected("merchant.sellerType", "{\"sellerType\":4}", "JSON_EXPECTED_STRING");
            h.rejected("merchant.sellerType", "{\"reason\":\"a\",\"reason\":\"b\"}", "DUPLICATE_JSON_FIELD");
            h.rejected("category.save", "{\"scenes\":[\"CLEARANCE\",\" CLEARANCE \"]}", "DUPLICATE_SET_VALUE");
            h.rejected("category.save", "{\"scenes\":[\"OTHER\"]}", "INVALID_SCENE");
            h.rejected("checkout.preview", "{\"delivery\":{\"method\":\"DRONE\"}}", "INVALID_DELIVERY");
            h.rejected("checkout.preview", "{\"delivery\":{\"method\":\"SHIP\",\"receiver\":\"a\",\"phone\":\"b\"}}",
                    "INVALID_ADDRESS");
            h.rejected("checkout.preview", "{\"selections\":[{\"quantity\":1.5}]}", "JSON_INTEGER_REQUIRED");
            h.rejected("clearance.create", "{\"assets\":[{\"surplus\":true}]}", "UNKNOWN_FIELD_surplus");
            h.rejected("wholesale.reprice",
                    "{\"expectedVersion\":1,\"minOrderQty\":1,\"purchaseStep\":1,\"tiers\":[{\"threshold\":1}]}",
                    "JSON_REQUIRED_PRIMITIVE");
            h.rejected("wholesale.reprice",
                    "{\"expectedVersion\":1,\"minOrderQty\":1,\"purchaseStep\":1,\"tiers\":[{\"threshold\":1,\"unitPriceCents\":0}]}",
                    "PRICE_MUST_BE_POSITIVE");
            h.rejected("wholesale.revise",
                    "{\"expectedVersion\":0,\"deliveryFeeCents\":0,\"fulfillmentMode\":\"DROPSHIP\"}",
                    "INVALID_FULFILLMENT_MODE");
            h.rejected("clearance.revise",
                    "{\"expectedVersion\":0,\"priceCents\":1,\"negotiable\":true,\"deliveryFeeCents\":0,\"disclosure\":{}}",
                    "INVALID_RECORD_Disclosure");
            h.rejected("clearance.revise",
                    "{\"expectedVersion\":0,\"priceCents\":1,\"negotiable\":true,\"deliveryFeeCents\":0,\"disclosure\":{\"condition\":\"INVALID\"}}",
                    "INVALID_CONDITION");
            assertEquals(receipts, f.count(CommandReceipt.class));
        }
    }

    record ErrorPair(String route, Map<String, Object> body, Map<String, Object> repairFirst,
            Map<String, Object> repairSecond, String firstCode, String secondCode) {
        Map<String, Object> repaired(Map<String, Object> patch) {
            var result = new LinkedHashMap<>(body);
            result.putAll(patch);
            return result;
        }
    }

    static ErrorPair[] doubleFaults() throws Exception {
        try (var stream = CommandRequestContractTest.class.getResourceAsStream("/request-contracts/dual-errors.json")) {
            assertNotNull(stream);
            return new ObjectMapper().readValue(stream, ErrorPair[].class);
        }
    }

    @ParameterizedTest
    @MethodSource("doubleFaults")
    void reportsHistoricalFirstErrorWhenTwoFieldsAreInvalid(ErrorPair pair) {
        try (var f = new Fixture()) {
            var http = new Http(f);
            long before = f.count(CommandReceipt.class);
            http.rejected(pair.route(), f.json.encode(pair.body()), pair.firstCode());
            http.rejected(pair.route(), f.json.encode(pair.repaired(pair.repairFirst())), pair.secondCode());
            http.rejected(pair.route(), f.json.encode(pair.repaired(pair.repairSecond())), pair.firstCode());
            assertEquals(before, f.count(CommandReceipt.class));
        }
    }
}
