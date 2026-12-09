package com.yifulu.market.verification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.AggregateTypes;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.io.*;
import java.lang.reflect.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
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
                }
                assertEquals("com.yifulu.market.api.dto", spec.type().getPackageName(), spec.name());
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
            var pending = f.merchantCases.apply(OTHER, f.key(), new ScalarRequests.MerchantApply("申请方",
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
    void stocktakeWithoutUnitManifestPreservesTheOriginalFiveFieldFingerprint() {
        try (var f = new Fixture()) {
            var history = LegacyConsumedRestockTest.prepare(f, "SHELF");
            var stock = f.get(com.yifulu.market.domain.inventory.model.aggregate.InventoryItem.class,
                    history.stockId());
            var fields = new LinkedHashMap<String, Object>();
            fields.put("stockId", stock.id());
            fields.put("expectedVersion", stock.version());
            fields.put("countedOnHand", 1);
            fields.put("physicalEvidenceId", LegacyClearanceRestockTest.photo(f, 13));
            fields.put("reason", "仓内实盘");
            var http = new Http(f);
            String key = f.key();
            String wire = f.json.encode(fields);
            String route = "inventory.recordLegacyStocktake";
            var data = http.post(route, SUPPORT, key, wire, 200).get("data");
            String id = f.s.security.hash(SUPPORT.userId() + "\nRecordLegacyStocktake\n" + key);
            var receipt = f.get(CommandReceipt.class, id);
            assertEquals(f.s.security.hash(wire), receipt.fingerprint());
            fields.put("units", List.of());
            fields.put("originalUnits", List.of());
            assertEquals(data, http.post(route, SUPPORT, key, f.json.encode(fields), 200).get("data"));
            fields.put("originalUnits", List.of(Map.of("assetRef", "C", "unitNumber", 1, "physicalUnitRef", "C-1",
                    "disposition", "SOURCE_UNRESOLVED", "batchReceiptVerified", true,
                    "originalEvidenceId", "warehouse-document")));
            assertEquals("IDEMPOTENCY_CONFLICT",
                    http.post(route, SUPPORT, key, f.json.encode(fields), 409).get("code"));
            fields.remove("originalUnits");
            fields.put("units", List.of(Map.of("afterSalesId", history.sourceId(), "lineId", history.lineId(),
                    "unitNumber", 1, "physicalUnitRef", "A", "disposition", "PREVIOUSLY_BOOKED")));
            assertEquals("IDEMPOTENCY_CONFLICT",
                    http.post(route, SUPPORT, key, f.json.encode(fields), 409).get("code"));
            assertEquals(receipt, f.get(CommandReceipt.class, id));
        }
    }

    @Test
    void parcelAttributionRetainsItsFourFieldReceiptAndBindsAnyAddedProof() {
        try (var f = new Fixture()) {
            var history = HistoricalShipmentRefundTest.prepare(f, true);
            var fields = new LinkedHashMap<String, Object>();
            fields.put("shipmentId", history.second().id());
            fields.put("lineId", history.line());
            fields.put("quantity", 1);
            fields.put("reason", "核实原单及包裹");
            var http = new Http(f);
            String wire = f.json.encode(fields);
            String key = f.key();
            String route = "shipment.attributeHistoricalRefund";
            var result = http.post(route, SUPPORT, key, wire, 200).get("data");
            String id = f.s.security.hash(SUPPORT.userId() + "\nAttributeHistoricalRefund\n" + key);
            var receipt = f.get(CommandReceipt.class, id);
            assertEquals(f.s.security.hash(wire), receipt.fingerprint());
            fields.put("afterSalesId", null);
            fields.put("refundReceiptEvidenceId", null);
            fields.put("carrierEvidenceId", null);
            assertEquals(result, http.post(route, SUPPORT, key, f.json.encode(fields), 200).get("data"));
            fields.put("afterSalesId", history.afterId());
            fields.put("refundReceiptEvidenceId", "another-refund-document");
            fields.put("carrierEvidenceId", "another-carrier-document");
            assertEquals("IDEMPOTENCY_CONFLICT",
                    http.post(route, SUPPORT, key, f.json.encode(fields), 409).get("code"));
            assertEquals(receipt, f.get(CommandReceipt.class, id));
        }
    }

    record HistoricalRequest(String route, String actor, String key, String wire, String receiptId,
            Map<String, Object> data) {}

    private static InputStream resource(String name) {
        return Objects
                .requireNonNull(CommandRequestContractTest.class.getResourceAsStream("/request-contracts/" + name));
    }

    @SuppressWarnings("unchecked")
    private static MemoryUnitOfWork loadReplayStore(InputStream stream, RecordJsonCodec codec) throws IOException {
        var doc = (Map<String, Object>) codec.parse(new String(stream.readAllBytes(), StandardCharsets.UTF_8));
        var db = new MemoryUnitOfWork();
        var aggregates = (List<Map<String, Object>>) doc.getOrDefault("aggregates", List.of());
        for (var row : aggregates) {
            var type = AggregateTypes.type(row.get("type").toString());
            db.loadSnapshot(codec.convertSnapshot(row.get("value"), type));
        }
        var claims = (Map<String, Object>) doc.getOrDefault("claims", Map.of());
        for (var entry : claims.entrySet()) {
            int split = entry.getKey().indexOf(':');
            db.loadClaim(entry.getKey().substring(0, split), entry.getKey().substring(split + 1),
                    entry.getValue().toString());
        }
        return db;
    }

    @Test
    void replaysAllNineFrozenHttpRequestsFromE347345() throws Exception {
        var codec = new RecordJsonCodec();
        MemoryUnitOfWork replayDb;
        try (var seed = resource("e347345-replay-store.json")) {
            replayDb = loadReplayStore(seed, codec);
        }
        try (var f = new Fixture(replayDb);
                var stream = resource("e347345-replay-http.json")) {
            var samples = new ObjectMapper().readValue(stream, HistoricalRequest[].class);
            var receipts = f.db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all()));
            assertEquals(9, receipts.size());
            var http = new Http(f);
            var routes = new HashSet<String>();
            for (var sample : samples) {
                assertTrue(routes.add(sample.route()));
                var actor = new Actor(sample.actor());
                var receipt = f.get(CommandReceipt.class, sample.receiptId());
                assertEquals(receipt.id(),
                        f.s.security.hash(actor.userId() + "\n" + receipt.command() + "\n" + sample.key()));
                var reply = http.post(sample.route(), actor, sample.key(), sample.wire(), 200);
                assertEquals(f.json.encode(sample.data()), f.json.encode(reply.get("data")), sample.route());
                if (sample.route().equals("checkout.preview")) {
                    String changed = sample.wire().replace("\"quantity\":2", "\"quantity\":1");
                    assertNotEquals(sample.wire(), changed);
                    assertEquals("IDEMPOTENCY_CONFLICT",
                            http.post(sample.route(), actor, sample.key(), changed, 409).get("code"));
                }
            }
            assertEquals(Set.of("merchant.review", "merchant.sellerType", "category.save", "clearance.create",
                    "clearance.revise", "wholesale.create", "wholesale.revise", "wholesale.reprice",
                    "checkout.preview"), routes);
            assertEquals(receipts, f.db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all())));
        }
    }

    @Test
    void scalarCommandsKeepTheirHistoricalFirstErrorsAndPublishedNames() throws Exception {
        try (var f = new Fixture();
                var stream = resource("743f401-scalar-errors.csv");
                var reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            var http = new Http(f);
            long before = f.count(CommandReceipt.class);
            var routes = new HashSet<String>();
            for (var row : reader.lines().skip(1).toList()) {
                var cells = row.split(",");
                assertTrue(routes.add(cells[0]));
                var spec = f.commands.commands().stream().filter(value -> value.name().equals(cells[0])).findFirst()
                        .orElseThrow();
                assertEquals(cells[1], spec.publishedName());
                var fields = spec.type().getRecordComponents();
                var invalid = new LinkedHashMap<String, Object>();
                for (var field : fields) {
                    boolean isBoolean = field.getType() == boolean.class || field.getType() == Boolean.class;
                    invalid.put(field.getName(), isBoolean ? 1 : true);
                }
                http.rejected(spec.name(), f.json.encode(invalid), cells[2]);
                invalid.put(fields[0].getName(), fields[0].getType() == String.class ? "placeholder" : null);
                http.rejected(spec.name(), fields.length > 1 ? f.json.encode(invalid) : "[]", cells[3]);
                http.rejected(spec.name(), "{\"unknownWireField\":true}", cells[4]);
            }
            assertEquals(71, routes.size());
            assertEquals(f.commands.commands().stream().filter(spec -> spec.type() == spec.publishedType())
                    .map(spec -> spec.name()).collect(java.util.stream.Collectors.toSet()), routes);
            assertEquals(before, f.count(CommandReceipt.class));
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
            h.rejected("inventory.recordLegacyStocktake", "{\"stockId\":\"s\",\"expectedVersion\":1}",
                    "JSON_REQUIRED_PRIMITIVE");
            h.rejected("inventory.verifyLegacyFulfillment", "{\"stockId\":\"s\",\"orderId\":\"o\"}",
                    "JSON_REQUIRED_PRIMITIVE");
            String count = "{\"stockId\":\"s\",\"expectedVersion\":1,\"countedOnHand\":1,\"units\":";
            h.rejected("inventory.recordLegacyStocktake", count + "[{\"unknownUnitField\":true}]}",
                    "UNKNOWN_FIELD_unknownUnitField");
            h.rejected("inventory.recordLegacyStocktake", count + "[{\"unitNumber\":1.5}]}",
                    "JSON_INTEGER_REQUIRED");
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
