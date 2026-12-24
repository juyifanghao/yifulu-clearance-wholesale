package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.common.MarketScene;
import com.yifulu.market.api.dto.fulfillment.PickupLookupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierApiShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.api.dto.identity.AdminResetPasswordRequestDTO;
import com.yifulu.market.api.dto.identity.BindCredentialsRequestDTO;
import com.yifulu.market.api.dto.identity.ChangePasswordRequestDTO;
import com.yifulu.market.api.dto.identity.CredentialsRequestDTO;
import com.yifulu.market.api.dto.identity.WechatCodeRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.operations.ReencryptPiiRequestDTO;
import com.yifulu.market.api.dto.payment.AbnormalRefundResolutionRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.RefundReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.SimulatedPaymentRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.shared.CaseErrorCodeBootstrap;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.json.CodecErrorCode;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.trigger.TransportErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.ErrorCodeRegistry;
import com.yifulu.market.verification.MockMvcApiDriver.ApiResponse;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Phase 4 统一 API 输入边界治理与畸形请求生命周期矩阵守护测试：
 * 1) StrictJacksonJsonCodec 顶层 null 拒绝与非快照模式 List/Set 空元素拒绝（兼容快照演化与 PR #186 Map 空值语义）；
 * 2) 全量 77 个注册命令 + 全部专用 POST 路由在顶层畸形请求体下 100% 返回确定性 4xx 且零 CommandReceipt 污染；
 * 3) 反射驱动全量命令 DTO 与专用路由 DTO 集合/字典/引用字段空值变异矩阵，穿过真实鉴权与聚合装载验证零 HTTP 500。
 */
public class ApiInputBoundaryMatrixTest {

    private static final Pattern STRUCTURED_CHECKS_CODE = Pattern.compile(
            "^(?:INVALID|MISSING)_[A-Z0-9_]+$|^UNKNOWN_FIELD_[A-Za-z0-9_.-]+$|^INVALID_RECORD_[A-Za-z0-9_]+$");

    private static final Set<String> PR186_QUANTITY_MAP_COMMANDS = Set.of(
            "shipment.create",
            "shipment.receive",
            "dispatch.ship",
            "supplier.ship",
            "aftersales.open");

    private static final List<String> TOP_LEVEL_MALFORMED_BODIES = List.of(
            "null",
            "",
            "   ",
            "{ ",
            "[]",
            "123");

    public record SyntheticNestedCollectionProbe(
            List<Integer> numbers,
            List<Boolean> flags,
            List<List<String>> nestedLists,
            List<Map<String, String>> nestedMaps,
            Set<MarketScene> scenes,
            List<String> tags) {}

    @BeforeAll
    static void registerAllErrorCodes() {
        CaseErrorCodeBootstrap.ensureRegistered();
        ErrorCodeRegistry.register(TransportErrorCode.values());
        ErrorCodeRegistry.register(CodecErrorCode.values());
        ErrorCodeRegistry.register(PersistenceErrorCode.values());
        ErrorCodeRegistry.register(GatewayErrorCode.values());
    }

    @TempDir
    Path tempDir;

    @Test
    void codecRejectsTopLevelNullAndCollectionNullElementsWhilePreservingSnapshots() {
        var codec = new StrictJacksonJsonCodec();

        assertNull(codec.convert(null, Object.class));
        assertNull(codec.decode("null", Object.class));

        assertCodecError("JSON_REQUIRED_PRIMITIVE", () -> codec.convert(null, int.class));
        assertCodecError("JSON_REQUIRED_PRIMITIVE", () -> codec.convert(null, long.class));
        assertCodecError("JSON_REQUIRED_PRIMITIVE", () -> codec.convert(null, boolean.class));
        assertCodecError("JSON_EXPECTED_LIST", () -> codec.convert(null, List.class));
        assertCodecError("JSON_EXPECTED_LIST", () -> codec.convert(null, Set.class));
        assertCodecError("JSON_EXPECTED_MAP", () -> codec.convert(null, Map.class));
        assertCodecError("JSON_EXPECTED_STRING", () -> codec.convert(null, String.class));
        assertCodecError("JSON_EXPECTED_STRING", () -> codec.convert(null, MarketScene.class));
        assertCodecError("JSON_EXPECTED_BOOLEAN", () -> codec.convert(null, Boolean.class));
        assertCodecError("JSON_INTEGER_REQUIRED", () -> codec.convert(null, Integer.class));
        assertCodecError("JSON_INTEGER_REQUIRED", () -> codec.convert(null, Long.class));
        assertCodecError("JSON_EXPECTED_OBJECT", () -> codec.decode("null", OrderIdRequestDTO.class));
        assertCodecError("JSON_EXPECTED_OBJECT",
                () -> codec.decode("null", PreviewRequestDTO.class));

        // Non-snapshot HTTP wire mode rejects null elements inside List<T> and Set<T> with matching CodecErrorCode
        assertCodecError("JSON_INTEGER_REQUIRED",
                () -> codec.decode("{\"numbers\":[1,null]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("JSON_EXPECTED_BOOLEAN",
                () -> codec.decode("{\"flags\":[true,null]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("JSON_EXPECTED_LIST",
                () -> codec.decode("{\"nestedLists\":[null]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("JSON_EXPECTED_MAP",
                () -> codec.decode("{\"nestedMaps\":[null]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("JSON_EXPECTED_STRING",
                () -> codec.decode("{\"scenes\":[null]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("INVALID_SCENE",
                () -> codec.decode("{\"scenes\":[\"   \"]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("JSON_EXPECTED_STRING",
                () -> codec.decode("{\"tags\":[\"ok\",null]}", SyntheticNestedCollectionProbe.class));
        assertCodecError("JSON_EXPECTED_OBJECT",
                () -> codec.decode("{\"selections\":[null]}", PreviewRequestDTO.class));

        // Compatibility with PR #186: Map<K, V> null values pass through codec to domain-specific guards
        ReceiveRequestDTO decodedReceive = codec.decode(
                "{\"shipmentId\":\"ship_1\",\"cumulative\":{\"line_1\":null}}",
                ReceiveRequestDTO.class);
        assertEquals("ship_1", decodedReceive.shipmentId());
        assertTrue(decodedReceive.cumulative().containsKey("line_1"));
        assertNull(decodedReceive.cumulative().get("line_1"));

        // Historical snapshot mode remains untouched for top-level null, nested optional fields, and list nulls
        assertNull(codec.decodeSnapshot("null", OrderIdRequestDTO.class));
        assertNull(codec.convertSnapshot(null, OrderIdRequestDTO.class));
        SyntheticNestedCollectionProbe snap = codec.decodeSnapshot(
                "{\"tags\":[\"legacy\",null]}", SyntheticNestedCollectionProbe.class);
        assertEquals(2, snap.tags().size());
        assertNull(snap.tags().get(1));
    }

    @Test
    void allRegisteredCommandsAndDedicatedPostRoutesRejectTopLevelMalformedBodiesWithout500OrReceipts() {
        try (var env = new SeededMatrixEnvironment(tempDir.resolve("wx-top-sim.json"))) {
            Map<String, Class<?>> commandTypes = env.commandTypes();
            assertEquals(88, commandTypes.size(), "Expected all 88 registered commands in native command controllers");

            long initialReceipts = env.f.count(CommandReceipt.class);
            List<Actor> actors = List.of(MarketTestWorld.ADMIN, MarketTestWorld.SELLER, MarketTestWorld.BUYER);
            int commandChecks = 0;

            for (String commandName : commandTypes.keySet()) {
                // Unauthenticated top-level null must return 401 UNAUTHORIZED without 500
                ApiResponse unauth = env.send("POST", "/api/commands/" + commandName, Map.of(), Map.of(), "null");
                assertEquals(401, unauth.status(), commandName);

                for (Actor actor : actors) {
                    boolean preflightReconcileDenied = "finance.reconcile".equals(commandName)
                            && actor != MarketTestWorld.ADMIN;
                    for (String rawBody : TOP_LEVEL_MALFORMED_BODIES) {
                        ApiResponse res = env.postCommandRaw(actor, commandName, rawBody);
                        assertNotEquals(500, res.status(),
                                () -> commandName + " (" + actor.userId() + ") returned 500 on body <" + rawBody + ">");
                        if (preflightReconcileDenied) {
                            assertEquals(403, res.status(),
                                    () -> commandName + " preflight must reject unauthorized actor with 403: "
                                            + env.bodyString(res));
                            Map<String, Object> envelope = env.parseEnvelope(res);
                            assertEquals("FORBIDDEN", envelope.get("code"), commandName);
                            assertEquals("UNKNOWN", envelope.get("txOutcome"), commandName);
                            assertFalse(envelope.containsKey("data"), commandName);
                        } else {
                            assertEquals(422, res.status(),
                                    () -> commandName + " unexpected status " + res.status() + ": "
                                            + env.bodyString(res));
                            Map<String, Object> envelope = env.parseEnvelope(res);
                            String code = (String) envelope.get("code");
                            String expectedCode = ("null".equals(rawBody) || "[]".equals(rawBody)
                                    || "123".equals(rawBody))
                                            ? CodecErrorCode.JSON_EXPECTED_OBJECT.code()
                                            : CodecErrorCode.INVALID_JSON.code();
                            assertEquals(expectedCode, code, commandName + " body=<" + rawBody + ">");
                            assertTrue(ErrorCodeRegistry.find(code).isPresent(), code);
                            String txOutcome = (String) envelope.get("txOutcome");
                            assertEquals("REJECTED", txOutcome,
                                    () -> commandName + " unexpected txOutcome=" + txOutcome);
                            assertFalse(envelope.containsKey("data"), commandName);
                        }
                        commandChecks++;
                    }
                }
            }
            assertEquals(88 * actors.size() * TOP_LEVEL_MALFORMED_BODIES.size(), commandChecks);
            assertEquals(initialReceipts, env.f.count(CommandReceipt.class),
                    "Malformed top-level command requests must never persist CommandReceipt");

            // Dedicated POST endpoints (all dedicated controller @PostMapping routes)
            List<DedicatedPostTarget> dedicatedTargets = env.dedicatedPostTargets();
            assertTrue(dedicatedTargets.size() >= 11, "Expected all dedicated POST routes");
            int dedicatedChecks = 0;
            for (DedicatedPostTarget target : dedicatedTargets) {
                for (String rawBody : TOP_LEVEL_MALFORMED_BODIES) {
                    ApiResponse res = env.send("POST", target.concretePath(), Map.of(), target.headers(), rawBody);
                    assertNotEquals(500, res.status(),
                            () -> "POST " + target.concretePath() + " returned 500 on <" + rawBody + ">: "
                                    + env.bodyString(res));
                    if (target.decodesJsonDto()) {
                        boolean blankOptionalBody = target.allowsBlankBody() && rawBody.isBlank();
                        if (!blankOptionalBody) {
                            assertTrue(res.status() >= 400 && res.status() < 500,
                                    () -> "POST " + target.concretePath() + " expected 4xx on <" + rawBody + ">, got "
                                            + res.status() + ": " + env.bodyString(res));
                            Map<String, Object> envelope = env.parseEnvelope(res);
                            String code = (String) envelope.get("code");
                            assertNotNull(code, target.concretePath());
                            assertTrue(ErrorCodeRegistry.find(code).isPresent(),
                                    () -> "Unregistered error code on " + target.concretePath() + ": " + code);
                        }
                    } else {
                        assertTrue(res.status() == 200 || (res.status() >= 400 && res.status() < 500),
                                () -> "POST " + target.concretePath() + " unexpected status " + res.status());
                    }
                    dedicatedChecks++;
                }
            }
            assertTrue(dedicatedChecks >= 66);
        }
    }

    @Test
    void reflectionDrivenCollectionMapAndNullFieldMatrixAcrossAllCommandsAndDedicatedRoutesNeverReturns500() {
        boolean pr186Merged = isPr186FulfillmentQuantityMapHardened();
        try (var env = new SeededMatrixEnvironment(tempDir.resolve("wx-matrix-sim.json"))) {
            Map<String, Class<?>> commandTypes = env.commandTypes();
            assertEquals(88, commandTypes.size());

            List<Actor> matrixActors = List.of(
                    MarketTestWorld.ADMIN,
                    MarketTestWorld.REVIEWER,
                    MarketTestWorld.FINANCE,
                    MarketTestWorld.SUPPORT,
                    MarketTestWorld.SELLER,
                    MarketTestWorld.BUYER,
                    env.supplierOperator);

            int listSetNullElementChecks = 0;
            int collectionEmptyAndNullChecks = 0;
            int mapBoundaryChecks = 0;
            int referenceFieldNullChecks = 0;
            List<String> violations = new ArrayList<>();

            for (Map.Entry<String, Class<?>> entry : commandTypes.entrySet()) {
                String commandName = entry.getKey();
                Class<?> dtoType = entry.getValue();
                Map<String, Object> basePayload = env.synthesizeObjectMap(dtoType, "");

                List<FieldMutation> mutations = new ArrayList<>();
                env.collectFieldMutations(commandName, dtoType, basePayload, "", pr186Merged, mutations);

                for (FieldMutation mutation : mutations) {
                    if (mutation.kind() == MutationKind.COLLECTION_NULL_ELEMENT) {
                        long receiptsBefore = env.f.count(CommandReceipt.class);
                        env.lastInternalError = null;
                        ApiResponse res = env.postCommandJson(MarketTestWorld.ADMIN, commandName, mutation.payload());
                        if (res.status() != 422) {
                            violations.add(commandName + " [" + mutation.description() + "] expected 422, got "
                                    + res.status() + ": " + env.bodyString(res) + env.formatLastError());
                        } else {
                            Map<String, Object> envelope = env.parseEnvelope(res);
                            String code = (String) envelope.get("code");
                            if (code == null || ErrorCodeRegistry.find(code).isEmpty()) {
                                violations.add(commandName + " [" + mutation.description()
                                        + "] unregistered code: " + code);
                            }
                        }
                        if (receiptsBefore != env.f.count(CommandReceipt.class)) {
                            violations.add(commandName + " [" + mutation.description() + "] persisted receipt");
                        }
                        listSetNullElementChecks++;
                        continue;
                    }

                    for (Actor actor : matrixActors) {
                        env.lastInternalError = null;
                        ApiResponse res = env.postCommandJson(actor, commandName, mutation.payload());
                        if (res.status() == 500) {
                            violations.add("500 COMMAND " + commandName + " (" + actor.userId() + ") ["
                                    + mutation.description() + "]" + env.formatLastError());
                        } else if (res.status() >= 400) {
                            Map<String, Object> envelope = env.parseEnvelope(res);
                            String code = (String) envelope.get("code");
                            if (code == null || "INTERNAL_ERROR".equals(code)) {
                                violations.add(commandName + " (" + actor.userId() + ") [" + mutation.description()
                                        + "] invalid error code: " + code);
                            } else if (mutation.kind() == MutationKind.COLLECTION_NULL_OR_EMPTY) {
                                if (ErrorCodeRegistry.find(code).isEmpty()) {
                                    violations.add("UNREGISTERED_COLLECTION_CODE " + commandName + " ("
                                            + actor.userId() + ") [" + mutation.description() + "] -> " + code);
                                }
                            } else if (ErrorCodeRegistry.find(code).isEmpty()
                                    && !STRUCTURED_CHECKS_CODE.matcher(code).matches()) {
                                violations.add("UNCONTROLLED_CODE " + commandName + " (" + actor.userId() + ") ["
                                        + mutation.description() + "] -> " + code);
                            }
                            if (code != null && !code.endsWith("_NOT_CONFIGURED") && res.status() >= 500) {
                                violations.add(commandName + " unexpected status " + res.status() + " for " + code);
                            }
                        }
                        switch (mutation.kind()) {
                            case COLLECTION_NULL_OR_EMPTY -> collectionEmptyAndNullChecks++;
                            case MAP_BOUNDARY -> mapBoundaryChecks++;
                            case REFERENCE_NULL -> referenceFieldNullChecks++;
                            default -> {
                            }
                        }
                    }
                }
            }

            int emptyObjectChecks = 0;
            for (String commandName : commandTypes.keySet()) {
                if (!pr186Merged && PR186_QUANTITY_MAP_COMMANDS.contains(commandName)) {
                    continue;
                }
                for (Actor actor : matrixActors) {
                    env.lastInternalError = null;
                    ApiResponse res = env.postCommandRaw(actor, commandName, "{}");
                    if (res.status() == 500) {
                        violations.add("500 EMPTY_OBJECT " + commandName + " (" + actor.userId() + ")"
                                + env.formatLastError());
                    } else if (res.status() >= 400) {
                        Map<String, Object> envelope = env.parseEnvelope(res);
                        String code = (String) envelope.get("code");
                        if (code == null
                                || "INTERNAL_ERROR".equals(code)
                                || (ErrorCodeRegistry.find(code).isEmpty()
                                        && !STRUCTURED_CHECKS_CODE.matcher(code).matches())) {
                            violations.add("UNCONTROLLED_EMPTY_OBJECT " + commandName + " -> " + code);
                        }
                    }
                    emptyObjectChecks++;
                }
            }

            // Dedicated JSON POST DTO field-null & map/collection mutations
            int dedicatedFieldChecks = 0;
            for (DedicatedPostTarget target : env.dedicatedPostTargets()) {
                if (!target.decodesJsonDto()) {
                    continue;
                }
                if (pr186Merged || !"/api/supplier-api/shipments".equals(target.concretePath())) {
                    env.lastInternalError = null;
                    ApiResponse emptyObjRes = env.send("POST", target.concretePath(), Map.of(), target.headers(), "{}");
                    if (emptyObjRes.status() == 500) {
                        violations.add("500 DEDICATED_EMPTY_OBJECT " + target.concretePath() + env.formatLastError());
                    }
                    emptyObjectChecks++;
                }
                if (target.dtoType() == null) {
                    continue;
                }
                String filterKey = (!pr186Merged && "/api/supplier-api/shipments".equals(target.concretePath()))
                        ? "supplier.ship"
                        : target.concretePath();
                Map<String, Object> base = env.synthesizeObjectMap(target.dtoType(), "");
                List<FieldMutation> mutations = new ArrayList<>();
                env.collectFieldMutations(filterKey, target.dtoType(), base, "", pr186Merged, mutations);
                for (FieldMutation mutation : mutations) {
                    env.lastInternalError = null;
                    ApiResponse res = env.send("POST", target.concretePath(), Map.of(), target.headers(),
                            env.f.json.encode(mutation.payload()));
                    if (res.status() == 500) {
                        violations.add("500 DEDICATED " + target.concretePath() + " [" + mutation.description() + "]"
                                + env.formatLastError());
                    } else if (res.status() >= 400) {
                        Map<String, Object> envelope = env.parseEnvelope(res);
                        String code = (String) envelope.get("code");
                        if (code == null
                                || "INTERNAL_ERROR".equals(code)
                                || (ErrorCodeRegistry.find(code).isEmpty()
                                        && !STRUCTURED_CHECKS_CODE.matcher(code).matches())) {
                            violations.add("UNCONTROLLED_DEDICATED_CODE " + target.concretePath() + " ["
                                    + mutation.description() + "] -> " + code);
                        }
                    }
                    dedicatedFieldChecks++;
                }
            }

            assertEquals(List.of(), violations, () -> "Input boundary violations (" + violations.size() + "):\n"
                    + String.join("\n", violations));

            System.out.printf(
                    "MATRIX_STATS commands=%d pr186Merged=%s listSetNullElements=%d listSetNullOrEmpty=%d mapBoundary=%d referenceNull=%d emptyObject=%d dedicatedField=%d%n",
                    commandTypes.size(),
                    pr186Merged,
                    listSetNullElementChecks,
                    collectionEmptyAndNullChecks,
                    mapBoundaryChecks,
                    referenceFieldNullChecks,
                    emptyObjectChecks,
                    dedicatedFieldChecks);

            assertTrue(listSetNullElementChecks >= 40,
                    "Expected >= 40 List/Set null-element checks, got " + listSetNullElementChecks);
            assertTrue(collectionEmptyAndNullChecks >= 400,
                    "Expected >= 400 List/Set null/empty checks, got " + collectionEmptyAndNullChecks);
            assertTrue(mapBoundaryChecks >= 40,
                    "Expected >= 40 Map boundary checks, got " + mapBoundaryChecks);
            assertTrue(referenceFieldNullChecks >= 1500,
                    "Expected >= 1500 reference-field null checks, got " + referenceFieldNullChecks);
            assertTrue(emptyObjectChecks >= 500,
                    "Expected >= 500 empty-object checks, got " + emptyObjectChecks);
            assertTrue(dedicatedFieldChecks >= 20,
                    "Expected >= 20 dedicated route field checks, got " + dedicatedFieldChecks);
        }
    }

    private static boolean isPr186FulfillmentQuantityMapHardened() {
        Shipment probe = new Shipment(
                "ship_probe",
                0L,
                "buyer_probe",
                "mer_probe",
                "ord_probe",
                DeliveryMethod.SHIP,
                Map.of("line_1", 1),
                Map.of(),
                "SF",
                "SF123456",
                "",
                null,
                "",
                "SHIPPED");
        try {
            probe.receive(null);
            return false;
        } catch (BusinessException expectedAfterPr186) {
            return true;
        } catch (NullPointerException prePr186) {
            return false;
        }
    }

    private static void assertCodecError(String expectedCode, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, ex.code());
        assertTrue(ErrorCodeRegistry.find(ex.code()).isPresent(), ex.code());
    }

    enum MutationKind {
        COLLECTION_NULL_ELEMENT, COLLECTION_NULL_OR_EMPTY, MAP_BOUNDARY, REFERENCE_NULL
    }

    record FieldMutation(String description, MutationKind kind, Map<String, Object> payload) {}

    record DedicatedPostTarget(
            String concretePath,
            Map<String, String> headers,
            boolean decodesJsonDto,
            boolean allowsBlankBody,
            Class<?> dtoType) {}

    private static final class SeededMatrixEnvironment implements AutoCloseable {
        final MarketTestWorld f;
        final MockMvcApiDriver api;
        final Map<Actor, String> tokens = new HashMap<>();
        final AtomicInteger ipCounter = new AtomicInteger(1);
        Throwable lastInternalError;

        final Actor supplierOperator;
        final String productImageId;
        final String buyerAfterSalesEvidenceId;
        final String qualificationEvidenceId;
        final String buyerPaymentEvidenceId;
        final String financeInvoicePdfId;
        final String editableLotId;
        final String publishedLotId;
        final String editableOfferId;
        final String publishedOfferId;
        final String pickupPointId;
        final String quotationId;
        final String appointmentId;
        final String checkoutQuoteId;
        final String unpaidOrderId;
        final String bankPaymentId;
        final String voucherId;
        final String wechatPaymentId;
        final String paidOrderId;
        final String paidOrderLineId;
        final String shipmentId;
        final String pickupShipmentId;
        final String afterSalesId;
        final String refundId;
        final String supplierId;
        final String supplierApiKey;
        final String dispatchId;
        final String dropshipLineId;
        final String invoiceProfileId;
        final String invoiceId;
        final String customRoleId;
        final String ordinaryUserId;

        SeededMatrixEnvironment(Path simFile) {
            this.f = new MarketTestWorld();
            var wxSim = f.wechatSimulator(simFile);
            var capturingLog = new DiagnosticLogPort() {
                @Override
                public void info(String event, Map<String, Object> fields) {
                }

                @Override
                public void warn(String event, Map<String, Object> fields) {
                }

                @Override
                public void warn(String event, Map<String, Object> fields, Throwable cause) {
                }

                @Override
                public void error(String event, Map<String, Object> fields, Throwable cause) {
                    lastInternalError = cause;
                }
            };
            var routerSupport = new com.yifulu.market.cases.shared.CaseSupport(
                    f.db, f.json, f.s.security, f.time, f.s.settings, capturingLog);
            this.api = MockMvcApiDriver.builder(f)
                    .withCaseSupport(routerSupport)
                    .withWechat(wxSim.wx())
                    .withLogistics(new LogisticsQueryCases(
                            f.s,
                            LogisticsAdapterFactory.trackingFromEnvironment(
                                    Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"), false, f.json, f.time, null),
                            LogisticsAdapterFactory.waybillFromEnvironment(
                                    Map.of("WAYBILL_PROVIDER", "SIMULATOR"), false, f.json, null)))
                    .build();

            f.makeSelfOperated();

            var ordinaryReg = f.identity.register("matrix_target_user", "MatrixPass#12345");
            this.ordinaryUserId = ordinaryReg.userId();

            var supplierReg = f.identity.register("matrix_supplier_op", "MatrixPass#12345");
            this.supplierOperator = new Actor(supplierReg.userId());
            tokens.put(supplierOperator, supplierReg.token());

            this.productImageId = f.proof(MarketTestWorld.SELLER, "PRODUCT").id();
            this.qualificationEvidenceId = f.proof(MarketTestWorld.OTHER, "QUALIFICATION").id();
            this.buyerAfterSalesEvidenceId = f.proof(MarketTestWorld.BUYER, "AFTERSALES").id();
            this.buyerPaymentEvidenceId = f.proof(MarketTestWorld.BUYER, "PAYMENT").id();
            this.financeInvoicePdfId = f.invoicePdf(MarketTestWorld.FINANCE).id();

            PickupPoint point = f.merchantCases.createPickupPoint(MarketTestWorld.SELLER, f.key(),
                    new PickupPointCreateRequestDTO(f.merchant.id(), "主自提点", "杭州市滨江区1号", "13800001111",
                            "09:00-18:00"));
            this.pickupPointId = point.id();

            // Editable (unreviewed) lot & offer for revise / reprice deep path execution
            var editDisclosure = new Disclosure("USED_EQUIPMENT", "轻微划痕", 2022, "杭州仓",
                    List.of(productImageId), "当面交接", "按规则", "v1");
            ClearanceLot editLot = f.listings.clearance(MarketTestWorld.SELLER, f.key(),
                    new Commands.ClearanceCreate(
                            f.merchant.id(), "待修订清仓批次", "EQUIPMENT", "PIECE",
                            List.of(new ClearanceLot.AssetLine("ASSET-EDIT-1", "测试设备", 5, "台")),
                            5000L, true, editDisclosure, Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                            200L, f.time.instant().plusSeconds(86400)));
            this.editableLotId = editLot.id();

            WholesaleOffer editOffer = f.listings.wholesale(MarketTestWorld.SELLER, f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(), "spu-edit", "SKU-EDIT-1", "待修订批发品", "GENERAL", "件",
                            1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "",
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 100L, "批发详情",
                            List.of(productImageId), 50));
            this.editableOfferId = editOffer.id();

            // Published lot & offer
            ClearanceLot pubLot = f.lot("PIECE", 10);
            this.publishedLotId = pubLot.id();
            WholesaleOffer pubOffer = f.offer(1, 1, 100);
            this.publishedOfferId = pubOffer.id();

            Quotation quoteReq = f.quotations.requestQuote(MarketTestWorld.BUYER, f.key(),
                    new QuoteRequestDTO(publishedLotId, 1, "诚心询价"));
            this.quotationId = quoteReq.id();

            Appointment appt = f.appointments.appointment(MarketTestWorld.BUYER, f.key(),
                    new AppointmentCreateRequestDTO(publishedLotId, f.time.instant().plusSeconds(3600), "预约看货"));
            this.appointmentId = appt.id();

            CheckoutQuote checkoutQuote = f.preview(MarketTestWorld.BUYER, publishedOfferId, 2);
            this.checkoutQuoteId = checkoutQuote.id();

            // Unpaid order + BANK payment + submitted voucher
            TradeOrder unpaidOrder = f.order(publishedOfferId, 2);
            this.unpaidOrderId = unpaidOrder.id();
            PaymentOrder bankPay = f.pay.create(MarketTestWorld.BUYER, f.key(),
                    new PaymentCreateRequestDTO(unpaidOrderId, "BANK"));
            this.bankPaymentId = bankPay.id();
            PaymentVoucher voucher = f.pay.voucher(MarketTestWorld.BUYER, f.key(),
                    new VoucherSubmitRequestDTO(bankPaymentId, List.of(buyerPaymentEvidenceId), "银行水单"));
            this.voucherId = voucher.id();

            // WeChat payment order
            TradeOrder wxOrder = f.order(publishedOfferId, 1);
            PaymentOrder wxPay = wxSim.pay().create(MarketTestWorld.BUYER, f.key(),
                    new PaymentCreateRequestDTO(wxOrder.id(), "WECHAT"));
            this.wechatPaymentId = wxPay.id();

            // Paid order + shipment + aftersales + refund + invoice
            TradeOrder paidOrder = f.order(publishedOfferId, 4);
            f.paid(paidOrder);
            this.paidOrderId = paidOrder.id();
            this.paidOrderLineId = paidOrder.lines().get(0).lineId();
            Shipment shipped = f.ship(paidOrder, 2);
            this.shipmentId = shipped.id();

            CheckoutQuote pickupQuote = f.checkout.preview(MarketTestWorld.BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(publishedOfferId, 1, "")),
                            MarketTestWorld.delivery("PICKUP"), pickupPointId, false));
            TradeOrder pickupOrder = f.checkout.place(MarketTestWorld.BUYER, f.key(),
                    Commands.PlaceOrder.fromQuote(pickupQuote));
            f.paid(pickupOrder);
            Shipment pickupShip = f.fulfill.ship(MarketTestWorld.SELLER, f.key(),
                    new ShipRequestDTO(pickupOrder.id(), Map.of(pickupOrder.lines().get(0).lineId(), 1),
                            "", "", "主自提点", f.time.instant().plusSeconds(7200)));
            this.pickupShipmentId = pickupShip.id();

            var afterCase = f.refund(paidOrder, 1);
            this.afterSalesId = afterCase.id();
            f.after.review(MarketTestWorld.SELLER, f.key(),
                    new AfterSalesReviewRequestDTO(afterSalesId, true, "同意退款"));
            RefundOrder refund = f.after.requestRefund(MarketTestWorld.FINANCE, f.key(),
                    new AfterSalesIdRequestDTO(afterSalesId));
            this.refundId = refund.id();

            var invOrder = f.order(publishedOfferId, 1);
            f.paid(invOrder);
            var profile = f.invoices.saveProfile(MarketTestWorld.BUYER, f.key(),
                    new InvoiceProfileSaveRequestDTO(null, "NORMAL", "ENTERPRISE", "测试采购有限公司",
                            "91330100MA27123456", "buyer@example.com", "", "", "", ""));
            this.invoiceProfileId = profile.id();
            var invReq = f.invoices.request(MarketTestWorld.BUYER, f.key(),
                    InvoiceRequestCreateRequestDTO.fromProfile(invOrder.id(), invoiceProfileId));
            this.invoiceId = invReq.id();

            // Supplier + dropship dispatch + active API key
            Supplier supplier = f.suppliers.create(MarketTestWorld.SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "矩阵测试供应商", "张厂长", "13900002222", "备注"));
            this.supplierId = supplier.id();
            f.suppliers.setMembers(MarketTestWorld.SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supplierId, Set.of(supplierOperator.userId())));
            this.supplierApiKey = f.suppliers.rotateApiKey(MarketTestWorld.SELLER, supplierId).apiKey();

            WholesaleOffer dropshipOffer = f.listings.wholesale(MarketTestWorld.SELLER, f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(), "spu-ds", "SKU-DS-1", "代发批发品", "GENERAL", "件",
                            1, 1, List.of(new WholesaleOffer.Tier(1, 1500L)), "",
                            Set.of(DeliveryMethod.SHIP), 0L, "代发说明", List.of(productImageId),
                            30, Map.of(), "SUPPLIER_DROPSHIP", supplierId, "SUP-SKU-1", 1000L));
            f.listings.reviewListing(MarketTestWorld.REVIEWER, f.key(),
                    new ListingReviewRequestDTO(dropshipOffer.id(), dropshipOffer.version(), true, "代发通过"));
            TradeOrder dropshipOrder = f.order(dropshipOffer.id(), 2);
            f.paid(dropshipOrder);
            this.dropshipLineId = dropshipOrder.lines().get(0).lineId();
            List<FulfillmentDispatch> dispatches = f.db.transact(
                    tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all()));
            this.dispatchId = dispatches.get(0).id();

            this.customRoleId = Role.FULFILLMENT.code();
        }

        String tokenFor(Actor actor) {
            return tokens.computeIfAbsent(actor, a -> {
                String issued = f.s.security.token();
                f.db.transact(tx -> {
                    f.s.userSessionStore().insert(new Session(
                            f.s.security.hash(issued),
                            0,
                            a.userId(),
                            f.time.instant().plusSeconds(7200),
                            false));
                    return null;
                });
                return issued;
            });
        }

        String nextClientIp() {
            int n = ipCounter.getAndIncrement();
            return "10." + ((n >> 16) & 255) + "." + ((n >> 8) & 255) + "." + ((n % 250) + 1);
        }

        Map<String, Class<?>> commandTypes() {
            Map<String, Class<?>> types = new LinkedHashMap<>();
            for (var spec : CommandEndpointMetadata.allCommands()) {
                types.put(spec.name(), spec.type());
            }
            return Collections.unmodifiableMap(types);
        }

        ApiResponse send(String method, String path, Map<String, String> query, Map<String, String> headers,
                String body) {
            return api.send(method, path, query, headers, body, nextClientIp());
        }

        ApiResponse postCommandRaw(Actor actor, String commandName, String rawBody) {
            Map<String, String> headers = Map.of(
                    "authorization", "Bearer " + tokenFor(actor),
                    "idempotency-key", f.key());
            return send("POST", "/api/commands/" + commandName, Map.of(), headers, rawBody);
        }

        ApiResponse postCommandJson(Actor actor, String commandName, Map<String, Object> payload) {
            return postCommandRaw(actor, commandName, f.json.encode(payload));
        }

        String bodyString(ApiResponse response) {
            return response.bodyText();
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> parseEnvelope(ApiResponse response) {
            return (Map<String, Object>) f.json.parse(bodyString(response));
        }

        List<DedicatedPostTarget> dedicatedPostTargets() {
            String adminBearer = "Bearer " + tokenFor(MarketTestWorld.ADMIN);
            String buyerBearer = "Bearer " + tokenFor(MarketTestWorld.BUYER);
            String sellerBearer = "Bearer " + tokenFor(MarketTestWorld.SELLER);
            String financeBearer = "Bearer " + tokenFor(MarketTestWorld.FINANCE_CHECKER);

            var targets = new ArrayList<DedicatedPostTarget>();
            for (String path : CommandEndpointMetadata.allDedicatedPostPaths()) {
                switch (path) {
                    case "/api/auth/register", "/api/auth/login" -> targets.add(new DedicatedPostTarget(
                            path, Map.of(), true, false, CredentialsRequestDTO.class));
                    case "/api/auth/wechat" -> targets.add(new DedicatedPostTarget(
                            path, Map.of(), true, false, WechatCodeRequestDTO.class));
                    case "/api/auth/wechat-phone" -> targets.add(new DedicatedPostTarget(
                            path, Map.of("authorization", buyerBearer), true, false, WechatCodeRequestDTO.class));
                    case "/api/auth/logout" -> targets.add(new DedicatedPostTarget(
                            path, Map.of("authorization", buyerBearer), false, true, null));
                    case "/api/auth/change-password" -> targets.add(new DedicatedPostTarget(
                            path, Map.of("authorization", buyerBearer), true, false, ChangePasswordRequestDTO.class));
                    case "/api/auth/bind-credentials" -> targets.add(new DedicatedPostTarget(
                            path, Map.of("authorization", buyerBearer), true, false, BindCredentialsRequestDTO.class));
                    case "/api/auth/admin/reset-password" -> targets.add(new DedicatedPostTarget(
                            path, Map.of("authorization", adminBearer), true, false,
                            AdminResetPasswordRequestDTO.class));
                    case "/api/buyer/checkout-context" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", buyerBearer),
                            true,
                            false,
                            com.yifulu.market.api.dto.trade.BuyerCheckoutContextRequestDTO.class));
                    case "/api/buyer/approval-sheet" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", buyerBearer),
                            true,
                            false,
                            com.yifulu.market.api.dto.trade.BuyerApprovalSheetRequestDTO.class));
                    case "/api/supplier-api/shipments" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("x-supplier-id", supplierId, "x-supplier-key", supplierApiKey),
                            true,
                            false,
                            SupplierApiShipRequestDTO.class));
                    case "/api/suppliers/{supplierId}/api-key" -> targets.add(new DedicatedPostTarget(
                            "/api/suppliers/" + supplierId + "/api-key",
                            Map.of("authorization", sellerBearer),
                            false,
                            true,
                            null));
                    case "/api/pickup-code/lookup" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", sellerBearer),
                            true,
                            false,
                            PickupLookupRequestDTO.class));
                    case "/api/waybills/issue" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", sellerBearer, "idempotency-key", f.key()),
                            true,
                            false,
                            WaybillIssueRequestDTO.class));
                    case "/api/wechat/prepay", "/api/wechat/native-prepay", "/api/wechat/query", "/api/wechat/close" ->
                        targets.add(
                                new DedicatedPostTarget(
                                        path,
                                        Map.of("authorization", buyerBearer),
                                        true,
                                        false,
                                        PaymentReferenceRequestDTO.class));
                    case "/api/wechat/simulator/pay" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", buyerBearer),
                            true,
                            false,
                            SimulatedPaymentRequestDTO.class));
                    case "/api/wechat/refund" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", financeBearer),
                            true,
                            false,
                            RefundReferenceRequestDTO.class));
                    case "/api/wechat/refund-abnormal-resolve" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", financeBearer, "idempotency-key", f.key()),
                            true,
                            false,
                            AbnormalRefundResolutionRequestDTO.class));
                    case "/api/admin/run-jobs" -> targets.add(new DedicatedPostTarget(
                            path, Map.of("authorization", adminBearer), false, true, null));
                    case "/api/admin/reencrypt-pii" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", adminBearer),
                            true,
                            true,
                            ReencryptPiiRequestDTO.class));
                    case "/api/evidence/upload" -> targets.add(new DedicatedPostTarget(
                            path,
                            Map.of("authorization", buyerBearer, "idempotency-key", f.key()),
                            false,
                            false,
                            null));
                    case "/api/wechat/notify/{accountKey}" -> targets.add(new DedicatedPostTarget(
                            "/api/wechat/notify/mch_matrix",
                            Map.of(),
                            true,
                            false,
                            null));
                    default -> throw new IllegalStateException("Unhandled dedicated POST endpoint: " + path);
                }
            }
            return targets;
        }

        Map<String, Object> synthesizeObjectMap(Class<?> recordClass, String prefix) {
            var map = new LinkedHashMap<String, Object>();
            for (RecordComponent rc : recordClass.getRecordComponents()) {
                String path = prefix.isEmpty() ? rc.getName() : prefix + "." + rc.getName();
                map.put(rc.getName(), synthesizeValue(rc.getName(), rc.getGenericType(), path));
            }
            return map;
        }

        Object synthesizeValue(String fieldName, Type genericType, String fieldPath) {
            if (genericType instanceof ParameterizedType pt) {
                Class<?> raw = (Class<?>) pt.getRawType();
                Type[] args = pt.getActualTypeArguments();
                if (raw == List.class || raw == Set.class) {
                    Object elem = synthesizeElementValue(fieldName, args[0], fieldPath + "[]");
                    return List.of(elem);
                }
                if (raw == Map.class) {
                    if ("specs".equals(fieldName)) {
                        return Map.of("规格", "标准款");
                    }
                    String key = fieldPath.contains("dispatch") ? dropshipLineId : paidOrderLineId;
                    return Map.of(key, 1);
                }
            }
            Class<?> cls = (Class<?>) genericType;
            if (cls == boolean.class || cls == Boolean.class) {
                if ("fromCart".equals(fieldName) || "includeFreight".equals(fieldName)) {
                    return Boolean.FALSE;
                }
                return Boolean.TRUE;
            }
            if (cls == int.class || cls == Integer.class) {
                if ("manufactureYear".equals(fieldName)) {
                    return 2023;
                }
                if ("batchLimit".equals(fieldName)) {
                    return 10;
                }
                if ("delta".equals(fieldName) && fieldPath.contains("items")) {
                    return null;
                }
                return 1;
            }
            if (cls == long.class || cls == Long.class) {
                if ("expectedVersion".equals(fieldName) || "expectedContentVersion".equals(fieldName)) {
                    return 0L;
                }
                if ("supplierCostCents".equals(fieldName) || "actualRedAmountCents".equals(fieldName)) {
                    return null;
                }
                if ("refundedCents".equals(fieldName) || "deliveryFeeCents".equals(fieldName)) {
                    return 0L;
                }
                return 1000L;
            }
            if (cls == Instant.class) {
                if ("receivedAt".equals(fieldName) || "refundedAt".equals(fieldName)
                        || "occurredAt".equals(fieldName)) {
                    return f.time.instant().toString();
                }
                if ("periodStart".equals(fieldName)) {
                    return f.time.instant().minusSeconds(3600).toString();
                }
                if ("periodEnd".equals(fieldName)) {
                    return f.time.instant().toString();
                }
                return f.time.instant().plusSeconds(7200).toString();
            }
            if (cls.isEnum()) {
                Object[] constants = cls.getEnumConstants();
                return ((Enum<?>) constants[0]).name();
            }
            if (cls == String.class) {
                return sampleStringForField(fieldName);
            }
            if (cls.isRecord()) {
                return synthesizeObjectMap(cls, fieldPath);
            }
            throw new IllegalStateException("Unsupported component type: " + genericType);
        }

        private Object synthesizeElementValue(String fieldName, Type elementType, String path) {
            if (elementType instanceof Class<?> cls && cls == String.class) {
                return switch (fieldName) {
                    case "categories" -> "GENERAL";
                    case "roles" -> "FINANCE";
                    case "permissions" -> PermissionCatalog.MERCHANT_ORDER_READ;
                    case "images" -> productImageId;
                    case "evidenceIds" -> buyerAfterSalesEvidenceId;
                    case "memberUserIds" -> supplierOperator.userId();
                    case "supportedInvoiceTypes" -> "NORMAL";
                    default -> "ITEM_1";
                };
            }
            return synthesizeValue(fieldName, elementType, path);
        }

        private String sampleStringForField(String fieldName) {
            return switch (fieldName) {
                case "merchantId" -> f.merchant.id();
                case "lotId" -> editableLotId;
                case "offerId" -> editableOfferId;
                case "listingId" -> publishedOfferId;
                case "stockId" -> publishedOfferId;
                case "orderId" -> paidOrderId;
                case "paymentId" -> bankPaymentId;
                case "voucherId" -> voucherId;
                case "refundId" -> refundId;
                case "shipmentId" -> shipmentId;
                case "afterSalesId", "caseId" -> afterSalesId;
                case "supplierId" -> "";
                case "dispatchId" -> dispatchId;
                case "profileId" -> invoiceProfileId;
                case "invoiceId" -> invoiceId;
                case "roleId" -> customRoleId;
                case "userId" -> ordinaryUserId;
                case "pickupPointId" -> pickupPointId;
                case "quotationId" -> quotationId;
                case "appointmentId" -> appointmentId;
                case "checkoutQuoteId" -> checkoutQuoteId;
                case "qualificationRef" -> qualificationEvidenceId;
                case "evidenceId", "physicalEvidenceId", "originalEvidenceId" -> productImageId;
                case "redFlushEvidenceId" -> financeInvoicePdfId;
                case "lineId" -> paidOrderLineId;
                case "category" -> "GENERAL";
                case "saleMode" -> "PIECE";
                case "condition" -> "USED_EQUIPMENT";
                case "channel" -> "BANK";
                case "type" -> "REFUND_ONLY";
                case "scopeType" -> "MERCHANT";
                case "scopeId" -> f.merchant.id();
                case "code" -> "MATRIX_CODE_01";
                case "state" -> "ACTIVE";
                case "thresholdType" -> "QUANTITY";
                case "mediaType" -> "image/png";
                case "base64" -> MarketTestWorld.PNG;
                case "purpose" -> "PRODUCT";
                case "confirmation" -> "NOPE";
                case "invoiceType" -> "NORMAL";
                case "buyerKind" -> "ENTERPRISE";
                case "taxId" -> "91330100MA27123456";
                case "email" -> "buyer@example.com";
                case "outcome" -> "SUCCESS";
                case "carrierCode" -> "SF";
                case "mixedGroupId", "supplierSkuCode", "parentCode" -> "";
                case "login" -> "matrix_login_probe";
                case "password" -> "MatrixPass#12345";
                default -> "test_val_1";
            };
        }

        @SuppressWarnings("unchecked")
        void collectFieldMutations(
                String routeOrCommand,
                Class<?> recordType,
                Map<String, Object> baseMap,
                String prefix,
                boolean pr186Merged,
                List<FieldMutation> out) {
            for (RecordComponent rc : recordType.getRecordComponents()) {
                String name = rc.getName();
                String path = prefix.isEmpty() ? name : prefix + "." + name;
                Type gType = rc.getGenericType();

                if (gType instanceof ParameterizedType pt) {
                    Class<?> raw = (Class<?>) pt.getRawType();
                    Type[] args = pt.getActualTypeArguments();
                    if (raw == List.class || raw == Set.class) {
                        Object validElem = synthesizeElementValue(name, args[0], path + "[]");
                        var singleNullList = new ArrayList<>();
                        singleNullList.add(null);
                        var trailingNullList = new ArrayList<>();
                        trailingNullList.add(validElem);
                        trailingNullList.add(null);

                        out.add(new FieldMutation(path + "=[null]", MutationKind.COLLECTION_NULL_ELEMENT,
                                copyWithField(baseMap, name, Collections.unmodifiableList(singleNullList))));
                        out.add(new FieldMutation(path + "=[valid,null]", MutationKind.COLLECTION_NULL_ELEMENT,
                                copyWithField(baseMap, name, Collections.unmodifiableList(trailingNullList))));
                        out.add(new FieldMutation(path + "=null", MutationKind.COLLECTION_NULL_OR_EMPTY,
                                copyWithField(baseMap, name, null)));
                        out.add(new FieldMutation(path + "=<omitted>", MutationKind.COLLECTION_NULL_OR_EMPTY,
                                copyWithoutField(baseMap, name)));
                        out.add(new FieldMutation(path + "=[]", MutationKind.COLLECTION_NULL_OR_EMPTY,
                                copyWithField(baseMap, name, List.of())));
                        continue;
                    }
                    if (raw == Map.class) {
                        if (!pr186Merged && PR186_QUANTITY_MAP_COMMANDS.contains(routeOrCommand)) {
                            continue;
                        }
                        var nullValueMap = new LinkedHashMap<String, Object>();
                        nullValueMap.put("__probe__", null);
                        out.add(new FieldMutation(path + "=null", MutationKind.MAP_BOUNDARY,
                                copyWithField(baseMap, name, null)));
                        out.add(new FieldMutation(path + "=<omitted>", MutationKind.MAP_BOUNDARY,
                                copyWithoutField(baseMap, name)));
                        out.add(new FieldMutation(path + "={}", MutationKind.MAP_BOUNDARY,
                                copyWithField(baseMap, name, Map.of())));
                        out.add(new FieldMutation(path + "={__probe__:null}", MutationKind.MAP_BOUNDARY,
                                copyWithField(baseMap, name, Collections.unmodifiableMap(nullValueMap))));
                        continue;
                    }
                }

                Class<?> cls = rc.getType();
                if (!cls.isPrimitive()) {
                    out.add(new FieldMutation(path + "=null", MutationKind.REFERENCE_NULL,
                            copyWithField(baseMap, name, null)));
                    if (cls.isRecord() && baseMap.get(name) instanceof Map<?, ?> nestedRaw) {
                        var nestedBase = (Map<String, Object>) nestedRaw;
                        List<FieldMutation> nestedMutations = new ArrayList<>();
                        collectFieldMutations(routeOrCommand, cls, nestedBase, path, pr186Merged, nestedMutations);
                        for (FieldMutation nm : nestedMutations) {
                            out.add(new FieldMutation(
                                    nm.description(),
                                    nm.kind(),
                                    copyWithField(baseMap, name, nm.payload())));
                        }
                    }
                }
            }
        }

        private static Map<String, Object> copyWithField(Map<String, Object> base, String key, Object value) {
            var copy = new LinkedHashMap<>(base);
            copy.put(key, value);
            return copy;
        }

        private static Map<String, Object> copyWithoutField(Map<String, Object> base, String key) {
            var copy = new LinkedHashMap<>(base);
            copy.remove(key);
            return copy;
        }

        String formatLastError() {
            if (lastInternalError == null) {
                return "";
            }
            StackTraceElement[] st = lastInternalError.getStackTrace();
            String top = st.length > 0 ? st[0].toString() : "no-stack";
            return " -> " + lastInternalError.getClass().getSimpleName() + "(" + lastInternalError.getMessage()
                    + ") @ " + top;
        }

        @Override
        public void close() {
            f.close();
        }
    }
}
