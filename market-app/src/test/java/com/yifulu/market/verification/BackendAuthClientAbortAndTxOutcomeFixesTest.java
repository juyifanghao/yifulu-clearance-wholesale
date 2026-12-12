package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.http.GlobalApiExceptionHandler;
import com.yifulu.market.trigger.http.RequestContext;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CommonErrorCode;
import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.apache.catalina.connector.ClientAbortException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

/**
 * 后端回归测试套件：
 * <ul>
 *   <li>#543：仅持 {@code merchant.pickup.verify} 的商家员工可查询本店发货物流轨迹，且严格隔离跨店与无权员工；</li>
 *   <li>#544：{@link AsyncRequestNotUsableException} 与 {@link ClientAbortException} 不再输出 500 {@code http.internal_error} ERROR 日志且不写坏流；</li>
 *   <li>#550 / #553：控制器前与事务前确定性拒绝（如 {@code clearance.create} 传入 {@code condition="GOOD"}、401 未鉴权）确定性返回 {@code txOutcome="REJECTED"}，同时 404 保持 {@code UNKNOWN}。</li>
 * </ul>
 */
class BackendAuthClientAbortAndTxOutcomeFixesTest {

    @Test
    void pickupVerifyOnlyStaffCanQueryOwnMerchantShipmentTrackingAndIsIsolatedAcrossMerchants() {
        try (var f = new MarketTestWorld()) {
            String shopA = f.merchant.id();
            var offer = f.offer(1, 1, 5);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var shipment = f.ship(order, 2);

            var pickupStaff = registerActor(f, "m05_pickup_verify_only");
            var unrelatedStaff = registerActor(f, "m05_inventory_only");
            var otherOwner = registerActor(f, "m05_other_owner");
            var merchantB = f.merchantCases.apply(otherOwner, f.key(),
                    new MerchantApplyRequestDTO("跨店物流商行", f.proof(otherOwner, "QUALIFICATION").id(),
                            Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(merchantB.id(), true, "approved", "payee-543-b"));

            LogisticsTrackingPort trackingPort = new LogisticsTrackingPort() {
                @Override
                public String providerName() {
                    return "TEST_TRACKING";
                }

                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail) {
                    return new TrackingResult(
                            "TEST_TRACKING",
                            carrierCode,
                            trackingNo,
                            "IN_TRANSIT",
                            List.of(new TrackingEvent(f.time.instant(), "IN_TRANSIT", "已揽件", "杭州")),
                            f.time.instant());
                }
            };

            // 1) 同店仅持 MERCHANT_PICKUP_VERIFY 的员工可直接通过用例与 HTTP 端点查询物流轨迹
            var pickupOnlyAuth = overrideMerchantPermissions(
                    f.s, pickupStaff.userId(), shopA, Set.of(PermissionCatalog.MERCHANT_PICKUP_VERIFY));
            var pickupLogistics = new LogisticsQueryCases(f.s, pickupOnlyAuth, f.s, trackingPort, null);
            var tracking = pickupLogistics.shipmentTracking(pickupStaff, shipment.id());
            assertEquals("TEST_TRACKING", tracking.provider());
            assertEquals(shipment.trackingNo(), tracking.trackingNo());
            assertEquals("IN_TRANSIT", tracking.state());

            var api = MockMvcApiDriver.builder(f).withLogistics(pickupLogistics).build();
            var httpResp = api.get("/api/shipments/" + shipment.id() + "/tracking", tokenFor(f, pickupStaff));
            assertEquals(200, httpResp.status(), httpResp::bodyText);
            assertEquals(shipment.trackingNo(), httpResp.dataMap(f.json).get("trackingNo"));

            // 2) 跨店仅持 MERCHANT_PICKUP_VERIFY 的员工严格返回 404 NOT_FOUND
            var crossMerchantAuth = overrideMerchantPermissions(
                    f.s, pickupStaff.userId(), merchantB.id(), Set.of(PermissionCatalog.MERCHANT_PICKUP_VERIFY));
            var crossLogistics = new LogisticsQueryCases(f.s, crossMerchantAuth, f.s, trackingPort, null);
            BusinessException crossEx = assertThrows(BusinessException.class,
                    () -> crossLogistics.shipmentTracking(pickupStaff, shipment.id()));
            assertEquals(CommonErrorCode.NOT_FOUND.code(), crossEx.code());

            // 3) 同店仅持无关权限（MERCHANT_INVENTORY_READ）员工仍返回 404 NOT_FOUND
            var unrelatedAuth = overrideMerchantPermissions(
                    f.s, unrelatedStaff.userId(), shopA, Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ));
            var unrelatedLogistics = new LogisticsQueryCases(f.s, unrelatedAuth, f.s, trackingPort, null);
            BusinessException unrelatedEx = assertThrows(BusinessException.class,
                    () -> unrelatedLogistics.shipmentTracking(unrelatedStaff, shipment.id()));
            assertEquals(CommonErrorCode.NOT_FOUND.code(), unrelatedEx.code());
        }
    }

    @Test
    void clientAbortAndAsyncRequestNotUsableDoNotEmitInternalErrorOrWriteBody() throws Exception {
        var log = new RecordingDiagnosticLog();
        var handler = new GlobalApiExceptionHandler(stubRuntime(log));

        // 1) 直接调用：AsyncRequestNotUsableException 与 ClientAbortException 均记录非 ERROR 日志且返回 null
        MockHttpServletRequest asyncReq = new MockHttpServletRequest("GET", "/api/query");
        RequestContext.setStartNanos(asyncReq, System.nanoTime());
        assertNull(handler.handleAsyncRequestNotUsable(
                new AsyncRequestNotUsableException("ServletOutputStream failed to write: Broken pipe",
                        new IOException("Broken pipe")),
                asyncReq));
        assertTrue(RequestContext.isAccessLogHandled(asyncReq));

        MockHttpServletRequest abortReq = new MockHttpServletRequest("GET", "/api/evidence/ev_1");
        RequestContext.setStartNanos(abortReq, System.nanoTime());
        assertNull(handler.handleUnexpected(new ClientAbortException("Connection reset by peer"), abortReq));
        assertTrue(RequestContext.isAccessLogHandled(abortReq));

        MockHttpServletRequest brokenPipeReq = new MockHttpServletRequest("GET", "/api/query");
        RequestContext.setStartNanos(brokenPipeReq, System.nanoTime());
        assertNull(handler.handleUnexpected(new IOException("Broken pipe"), brokenPipeReq));
        assertTrue(RequestContext.isAccessLogHandled(brokenPipeReq));

        assertTrue(log.errors.isEmpty(), "Client abort must never emit ERROR log: " + log.errors);
        assertTrue(log.warns.isEmpty(), "Client abort must never emit WARN log: " + log.warns);
        assertEquals(3, log.infos.size());
        for (LogRecord rec : log.infos) {
            assertEquals("http.client_aborted", rec.event());
            assertEquals(499, rec.fields().get("status"));
            assertEquals("CLIENT_ABORTED", rec.fields().get("code"));
            assertNotNull(rec.fields().get("exceptionClass"));
        }

        // 2) Spring MVC 完整异常分发链路：不向已关闭响应流写入 JSON，不打 http.internal_error
        log.clear();
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ClientAbortTestController())
                .setControllerAdvice(handler)
                .build();

        mvc.perform(get("/api/test-abort/async"))
                .andExpect(content().string(""));
        mvc.perform(get("/api/test-abort/catalina"))
                .andExpect(content().string(""));
        assertTrue(log.errors.isEmpty(), "MockMvc client abort must not emit ERROR log: " + log.errors);
        assertEquals(2, log.infos.size());
        assertEquals("http.client_aborted", log.infos.get(0).event());
        assertEquals("http.client_aborted", log.infos.get(1).event());

        // 3) 对照：真实未预期服务端异常仍必须输出 500 INTERNAL_ERROR 与 http.internal_error ERROR 日志
        log.clear();
        mvc.perform(get("/api/test-abort/boom"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        assertEquals(1, log.errors.size());
        assertEquals("http.internal_error", log.errors.get(0).event());
    }

    @Test
    void clearanceCreateWithInvalidConditionAndPreControllerJsonErrorsReturnTxOutcomeRejected() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String sellerToken = tokenFor(f, SELLER);
            var img = f.proof(SELLER, "PRODUCT");
            long receiptsBefore = f.count(CommandReceipt.class);

            // 1) #550 核心场景：clearance.create 传入非法 condition="GOOD" -> 422 INVALID_CONDITION + txOutcome=REJECTED
            String badConditionBody = """
                    {
                      "merchantId": "%s",
                      "title": "清仓测试设备",
                      "category": "EQUIPMENT",
                      "saleMode": "PIECE",
                      "assets": [{"assetRef": "AST-550-1", "name": "打包机", "quantity": 2, "unit": "台"}],
                      "priceCents": 12000,
                      "negotiable": false,
                      "disclosure": {
                        "condition": "GOOD",
                        "defects": "表面轻微使用痕迹",
                        "manufactureYear": 2024,
                        "publicLocation": "杭州",
                        "images": ["%s"],
                        "handoverTerms": "支持自提或物流",
                        "afterSalesTerms": "按清仓规则处理",
                        "policyVersion": "v1"
                      },
                      "deliveryMethods": ["SHIP"],
                      "deliveryFeeCents": 0,
                      "expiresAt": "%s"
                    }
                    """.formatted(f.merchant.id(), img.id(), f.time.instant().plusSeconds(86400));

            var invalidCondResp = api.command("clearance.create", sellerToken, f.key(), badConditionBody);
            assertEquals(422, invalidCondResp.status(), invalidCondResp::bodyText);
            assertEquals("INVALID_CONDITION", invalidCondResp.code(f.json));
            assertEquals("REJECTED", invalidCondResp.txOutcome(f.json));

            // 2) 非法 JSON 语法 -> 422 INVALID_JSON + txOutcome=REJECTED
            var invalidJsonResp = api.command("clearance.create", sellerToken, f.key(), "{broken");
            assertEquals(422, invalidJsonResp.status(), invalidJsonResp::bodyText);
            assertEquals("INVALID_JSON", invalidJsonResp.code(f.json));
            assertEquals("REJECTED", invalidJsonResp.txOutcome(f.json));

            // 3) 未知字段 -> 422 UNKNOWN_FIELD_* + txOutcome=REJECTED
            var unknownFieldResp = api.command("order.cancel", sellerToken, f.key(),
                    "{\"orderId\":\"ord_1\",\"extraFlag\":true}");
            assertEquals(422, unknownFieldResp.status(), unknownFieldResp::bodyText);
            assertEquals("UNKNOWN_FIELD_extraFlag", unknownFieldResp.code(f.json));
            assertEquals("REJECTED", unknownFieldResp.txOutcome(f.json));

            // 4) 对照：404 未知命令保持 txOutcome=UNKNOWN；401 未鉴权属于事务前确定性拒绝，返回 txOutcome=REJECTED（#553）
            var notFoundResp = api.command("no.such.command", sellerToken, f.key(), "{}");
            assertEquals(404, notFoundResp.status(), notFoundResp::bodyText);
            assertEquals("NOT_FOUND", notFoundResp.code(f.json));
            assertEquals("UNKNOWN", notFoundResp.txOutcome(f.json));

            var unauthResp = api.command("clearance.create", null, f.key(), badConditionBody);
            assertEquals(401, unauthResp.status(), unauthResp::bodyText);
            assertEquals("UNAUTHORIZED", unauthResp.code(f.json));
            assertEquals("REJECTED", unauthResp.txOutcome(f.json));

            assertEquals(receiptsBefore, f.count(CommandReceipt.class),
                    "Pre-controller rejected requests must never persist CommandReceipt");

            // 5) 直接覆盖 Spring 包装的 HttpMessageNotReadableException（有/无 BusinessException 根因）均返回 REJECTED
            var handler = new GlobalApiExceptionHandler(stubRuntime(new RecordingDiagnosticLog()));
            var wrappedBizReq = new MockHttpServletRequest("POST", "/api/commands/clearance.create");
            RequestContext.setCommandEndpoint(wrappedBizReq, true);
            RequestContext.setStartNanos(wrappedBizReq, System.nanoTime());
            var wrappedBizResp = handler.handleMessageNotReadable(
                    new org.springframework.http.converter.HttpMessageNotReadableException(
                            "bad condition",
                            new BusinessException("INVALID_CONDITION"),
                            new org.springframework.http.server.ServletServerHttpRequest(wrappedBizReq)),
                    wrappedBizReq);
            assertEquals(422, wrappedBizResp.getStatusCode().value());
            var wrappedBizBody = (com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO) wrappedBizResp.getBody();
            assertNotNull(wrappedBizBody);
            assertEquals("INVALID_CONDITION", wrappedBizBody.code());
            assertEquals("REJECTED", wrappedBizBody.txOutcome());

            var wrappedPlainReq = new MockHttpServletRequest("POST", "/api/commands/clearance.create");
            RequestContext.setCommandEndpoint(wrappedPlainReq, true);
            RequestContext.setStartNanos(wrappedPlainReq, System.nanoTime());
            var wrappedPlainResp = handler.handleMessageNotReadable(
                    new org.springframework.http.converter.HttpMessageNotReadableException(
                            "malformed json",
                            new org.springframework.http.server.ServletServerHttpRequest(wrappedPlainReq)),
                    wrappedPlainReq);
            assertEquals(422, wrappedPlainResp.getStatusCode().value());
            var wrappedPlainBody = (com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO) wrappedPlainResp
                    .getBody();
            assertNotNull(wrappedPlainBody);
            assertEquals("INVALID_JSON", wrappedPlainBody.code());
            assertEquals("REJECTED", wrappedPlainBody.txOutcome());
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    @RestController
    private static final class ClientAbortTestController {
        @GetMapping("/api/test-abort/async")
        String asyncAbort() throws IOException {
            throw new AsyncRequestNotUsableException("ServletOutputStream failed to write: Broken pipe",
                    new IOException("Broken pipe"));
        }

        @GetMapping("/api/test-abort/catalina")
        String catalinaAbort() throws IOException {
            throw new ClientAbortException("java.io.IOException: Connection reset by peer");
        }

        @GetMapping("/api/test-abort/boom")
        String boom() {
            throw new IllegalStateException("simulated internal server failure");
        }
    }

    private record LogRecord(String event, Map<String, Object> fields, Throwable error) {}

    private static final class RecordingDiagnosticLog implements DiagnosticLogPort {
        final List<LogRecord> infos = new ArrayList<>();
        final List<LogRecord> warns = new ArrayList<>();
        final List<LogRecord> errors = new ArrayList<>();

        @Override
        public void info(String event, Map<String, Object> fields) {
            infos.add(new LogRecord(event, Map.copyOf(fields), null));
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable error) {
            warns.add(new LogRecord(event, Map.copyOf(fields), error));
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable error) {
            errors.add(new LogRecord(event, Map.copyOf(fields), error));
        }

        void clear() {
            infos.clear();
            warns.clear();
            errors.clear();
        }
    }

    private static ReadOnlyCaseRuntime stubRuntime(DiagnosticLogPort log) {
        return new ReadOnlyCaseRuntime() {
            @Override
            public Instant now() {
                return Instant.parse("2026-12-11T00:00:00Z");
            }

            @Override
            public Codec codec() {
                throw new UnsupportedOperationException();
            }

            @Override
            public SecurityPort security() {
                throw new UnsupportedOperationException();
            }

            @Override
            public Clock clock() {
                return Clock.systemUTC();
            }

            @Override
            public Settings settings() {
                throw new UnsupportedOperationException();
            }

            @Override
            public CommandValidation validation() {
                throw new UnsupportedOperationException();
            }

            @Override
            public DiagnosticLogPort log() {
                return log;
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                throw new UnsupportedOperationException();
            }
        };
    }

    private static Actor registerActor(MarketTestWorld f, String login) {
        return new Actor(f.identity.register(login, "M05TestPass#1234").userId());
    }

    private static String tokenFor(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(
                    f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    private static ActorAuthorization overrideMerchantPermissions(
            ActorAuthorization delegate, String actorId, String merchantId, Set<String> permissions) {
        return new ActorAuthorization() {
            @Override
            public UserAccount user(ReadRepository tx, Actor actor) {
                return delegate.user(tx, actor);
            }

            @Override
            public UserAccount lockActiveUser(Repository tx, Actor actor) {
                return delegate.lockActiveUser(tx, actor);
            }

            @Override
            public void role(ReadRepository tx, Actor actor, String role) {
                delegate.role(tx, actor, role);
            }

            @Override
            public void platform(ReadRepository tx, Actor actor, String permission) {
                delegate.platform(tx, actor, permission);
            }

            @Override
            public void platformAny(ReadRepository tx, Actor actor, Set<String> perms) {
                delegate.platformAny(tx, actor, perms);
            }

            @Override
            public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> perms) {
                delegate.requirePlatformAnyForPublication(tx, actor, perms);
            }

            @Override
            public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
                return delegate.hasPlatformPermission(tx, actor, permission);
            }

            @Override
            public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> perms) {
                return delegate.hasPlatformAny(tx, actor, perms);
            }

            @Override
            public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
                return delegate.platformPermissions(tx, actor);
            }

            @Override
            public Set<String> platformRoles(ReadRepository tx, Actor actor) {
                return delegate.platformRoles(tx, actor);
            }

            @Override
            public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
                return delegate.platformRolesForUser(tx, userId);
            }

            @Override
            public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
                var m = tx.get(Merchant.class, id);
                BusinessException.require(hasMerchantPermission(tx, actor, id, permission), CommonErrorCode.FORBIDDEN);
                return m;
            }

            @Override
            public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> candidates) {
                var m = tx.get(Merchant.class, id);
                BusinessException.require(hasMerchantAny(tx, actor, id, candidates), CommonErrorCode.FORBIDDEN);
                return m;
            }

            @Override
            public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
                return merchantPermissions(tx, actor, id).contains(permission);
            }

            @Override
            public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> candidates) {
                var granted = merchantPermissions(tx, actor, id);
                return candidates.stream().anyMatch(granted::contains);
            }

            @Override
            public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
                if (actor != null && actorId.equals(actor.userId())) {
                    delegate.user(tx, actor);
                    tx.get(Merchant.class, id);
                    return merchantId.equals(id) ? permissions : Set.of();
                }
                return delegate.merchantPermissions(tx, actor, id);
            }

            @Override
            public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
                return delegate.merchantRoles(tx, actor, id);
            }

            @Override
            public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
                return delegate.merchantRolesForUser(tx, userId, id);
            }

            @Override
            public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
                return delegate.isMerchantMember(tx, actor, id);
            }

            @Override
            public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
                return delegate.permissionRevision(tx, scopeType, scopeId);
            }

            @Override
            public AccessContext accessContext(ReadRepository tx, Actor actor) {
                return delegate.accessContext(tx, actor);
            }

            @Override
            public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
                return delegate.supplier(tx, actor, supplierId);
            }

            @Override
            public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
                return delegate.isActiveSupplierMember(tx, actor, supplierId);
            }

            @Override
            public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
                return delegate.activeSupplierIds(tx, actor);
            }

            @Override
            public void owner(Actor actor, Aggregate value) {
                delegate.owner(actor, value);
            }
        };
    }
}
