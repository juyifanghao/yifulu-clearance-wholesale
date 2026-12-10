package com.yifulu.market.cases;

import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.merchant.SupplierDispatchSettlement;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.types.BusinessException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * Phase 3 FINAL P1 独立缺陷反例测试（先红后绿）：
 * 1) AfterSalesCases 5参公共窄构造器在代发订单退款确认时必须同步冲减/关闭 FulfillmentDispatch；
 * 2) WechatPaymentCases 7参公共窄构造器执行对账补偿 sweep() 不得抛出 IllegalStateException；
 * 3) StrictJacksonJsonCodec UNKNOWN_FIELD_<key> 与 HttpStatusMapper 不得因未知字段名含 FORBIDDEN/CONFLICT/NOT_CONFIGURED 伪造 403/409/503；
 * 4) LogisticsQueryCases.issueWaybill 在渠道调用异常返回 WAYBILL_OUTCOME_UNKNOWN 时必须保留根因 suppressed 与告警日志；
 * 5) PermissionCatalog.platform(Set.of("ADMIN")) 严禁混入 merchant.* 权限。
 */
class Phase3FinalP1DefectsTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-08-01T08:00:00Z");
    private static final String TEST_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void narrowAfterSalesPublicConstructorSyncsDropshipDispatchOnConfirmedRefund() {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var uow = new MemoryUnitOfWork()) {
            var support = new CaseSupport(uow, codec, security, clock, Settings.local());
            Function<Repository, PaymentReservationRepository> reservations = TransactionalPaymentReservationRepository::new;

            // Explicitly exercise the public 5-arg narrow-interface constructor!
            var afterSales = new AfterSalesCases(
                    (CommandKernel) support,
                    (ActorAuthorization) support,
                    (EventJournal) support,
                    (CaseRuntime) support,
                    reservations);

            var line = new OrderLine(
                    "line-ds-1",
                    "lst-ds-1",
                    "stk-ds-1",
                    0L,
                    "代发不锈钢工作台",
                    4,
                    32000L,
                    "TIER_1",
                    "{}",
                    "",
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    "sup-1",
                    "SUP-SKU-01",
                    5000L);
            var emptyBudget = new RefundBudget(
                    Map.of(), Map.of(), Map.of(), Map.of(), 0L, 0L, Map.of(), Map.of(), Map.of());
            var reserved = emptyBudget.reserve(List.of(line), Map.of("line-ds-1", 4), false, 0L);
            var order = new TradeOrder(
                    "ord-ds-1",
                    0L,
                    "buyer-ds",
                    "merchant-ds",
                    "WHOLESALE",
                    List.of(line),
                    32000L,
                    0L,
                    32000L,
                    new Delivery(DeliveryMethod.SHIP, "王采购", "13800138001", "杭州市滨江区1号", "", "", "", ""),
                    "payee-ds",
                    "ACTIVE",
                    "PAID",
                    Map.of(),
                    Map.of(),
                    reserved.budget(),
                    FIXED_NOW.minusSeconds(1800),
                    FIXED_NOW.plusSeconds(3600),
                    SellerType.SELF_OPERATED.name());
            var payment = new PaymentOrder(
                    "pay_ord-ds-1",
                    0L,
                    "buyer-ds",
                    "merchant-ds",
                    "ord-ds-1",
                    "BANK",
                    "payee-ds",
                    32000L,
                    "SUCCEEDED",
                    "BANK-TX-1",
                    FIXED_NOW.minusSeconds(1200),
                    0L,
                    null,
                    null,
                    null,
                    "");
            var refund = RefundOrder.requested(
                    "refund_as-ds-1",
                    "buyer-ds",
                    "merchant-ds",
                    "ord-ds-1",
                    "pay_ord-ds-1",
                    "as-ds-1",
                    32000L,
                    "finance-maker");
            var afterCase = new AfterSalesCase(
                    "as-ds-1",
                    0L,
                    "buyer-ds",
                    "merchant-ds",
                    "ord-ds-1",
                    AfterSalesType.REFUND_ONLY.name(),
                    reserved.allocation(),
                    "未发货整单取消退款",
                    List.of("ev-1"),
                    AfterSalesState.REFUNDING.name(),
                    "",
                    "",
                    "",
                    FIXED_NOW.minusSeconds(600),
                    null,
                    List.of(),
                    new AfterSalesCase.RefundTarget(Map.of("line-ds-1", 4), Map.of(), Map.of(), Map.of()));

            uow.transact(tx -> {
                tx.save(new UserAccount("buyer-ds", 0L, "buyer_ds", "h", "", Set.of(), true), -1L);
                tx.save(new UserAccount("seller-ds", 0L, "seller_ds", "h", "", Set.of(), true), -1L);
                tx.save(new UserAccount("finance-maker", 0L, "fin_m", "h", "", Set.of("FINANCE"), true), -1L);
                tx.save(new UserAccount("finance-checker", 0L, "fin_c", "h", "", Set.of("FINANCE"), true), -1L);
                uow.userRoleStore().grant("finance-checker", RoleScopeType.PLATFORM, "PLATFORM", Role.FINANCE.code());
                tx.save(new Merchant(
                        "merchant-ds", 0L, "seller-ds", "自营仓", "913301", Set.of("GENERAL"), Map.of(),
                        "ACTIVE", "", "payee-ds", true, SellerType.SELF_OPERATED), -1L);
                tx.save(new InventoryItem("stk-ds-1", 0L, "merchant-ds", 20, 0, 4, true, 0), -1L);
                tx.save(order, -1L);
                tx.save(payment, -1L);
                tx.save(refund, -1L);
                tx.save(afterCase, -1L);
                SupplierDispatchSettlement.onPayment(support, support, tx, new Actor("seller-ds"), order);
                return null;
            });

            var confirmed = afterSales.confirmRefund(
                    new Actor("finance-checker"),
                    "idem-ds-refund-confirm",
                    new RefundConfirmRequestDTO("refund_as-ds-1", "BANK-REF-01", 32000L, FIXED_NOW));
            assertEquals("SUCCEEDED", confirmed.state());

            String dispatchId = uow.readOnly(tx -> tx.findDispatchIdByOrderAndSupplier("ord-ds-1", "sup-1"))
                    .orElseThrow();
            FulfillmentDispatch syncedDispatch = uow.readOnly(tx -> tx.get(FulfillmentDispatch.class, dispatchId));
            assertEquals("CANCELLED", syncedDispatch.state(),
                    "Narrow 5-arg AfterSalesCases constructor MUST sync supplier dropship dispatch on refund");
            assertEquals(4, syncedDispatch.refunded().getOrDefault("line-ds-1", 0));
        }
    }

    @Test
    void narrowWechatPaymentPublicConstructorExecutesSweepWithoutIllegalState() {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var uow = new MemoryUnitOfWork()) {
            var support = new CaseSupport(uow, codec, security, clock, Settings.local());
            Function<Repository, PaymentReservationRepository> reservations = TransactionalPaymentReservationRepository::new;
            WechatPayPort unconfiguredPort = new WechatPayPort() {
                @Override
                public boolean configured(String merchantId, String payeeRef) {
                    return false;
                }

                @Override
                public Prepay prepay(PayRequest request) {
                    throw new AssertionError("not called");
                }

                @Override
                public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                    throw new AssertionError("not called");
                }

                @Override
                public void close(String merchantId, String payeeRef, String outTradeNo) {
                    throw new AssertionError("not called");
                }

                @Override
                public RefundFact refund(RefundRequest request) {
                    throw new AssertionError("not called");
                }

                @Override
                public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                    throw new AssertionError("not called");
                }

                @Override
                public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                    throw new AssertionError("not called");
                }
            };
            var payments = new PaymentCases(
                    (CommandKernel) support,
                    (ActorAuthorization) support,
                    (EventJournal) support,
                    (CaseRuntime) support,
                    unconfiguredPort,
                    reservations);
            var afterSales = new AfterSalesCases(
                    (CommandKernel) support,
                    (ActorAuthorization) support,
                    (EventJournal) support,
                    (CaseRuntime) support,
                    reservations);

            var wechat = new WechatPaymentCases(
                    (CommandKernel) support,
                    (ActorAuthorization) support,
                    (EventJournal) support,
                    (CaseRuntime) support,
                    payments,
                    afterSales,
                    unconfiguredPort);

            Map<String, Integer> result = wechat.sweep();
            assertNotNull(result);
            assertEquals(0, result.get("checked"));
            assertEquals(0, result.get("failures"));
            assertEquals(0, result.get("abnormalRefunds"));
        }
    }

    @Test
    void unknownJsonFieldNeverSpoofsForbiddenConflictOrUnavailableStatusAndBoundsKeyEcho() {
        var codec = new StrictJacksonJsonCodec();

        for (String sneakyField : List.of(
                "FORBIDDEN",
                "SELF_APPROVAL_FORBIDDEN",
                "CONFLICT",
                "CHECKOUT_CHANGED_REPREVIEW",
                "WECHAT_PAY_NOT_CONFIGURED")) {
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> codec.decode("{\"" + sneakyField + "\":1}", OrderIdRequestDTO.class));
            assertTrue(ex.code().startsWith("UNKNOWN_FIELD_"));
            assertEquals(422, HttpStatusMapper.httpStatus(ex.code()),
                    "Unknown client JSON field '" + sneakyField + "' must map to HTTP 422, never spoof "
                            + HttpStatusMapper.httpStatus(ex.code()));
        }

        String hugeDirtyKey = "bad field\nwith spaces/" + "X".repeat(200) + "_NOT_CONFIGURED";
        BusinessException dirtyEx = assertThrows(
                BusinessException.class,
                () -> codec.decode("{\"" + hugeDirtyKey.replace("\n", "\\n") + "\":1}", OrderIdRequestDTO.class));
        assertEquals("UNKNOWN_FIELD", dirtyEx.code());
        assertEquals(422, HttpStatusMapper.httpStatus(dirtyEx.code()));
    }

    @Test
    void waybillUnknownOutcomePreservesRootCauseAndEmitsStructuredWarnLog() {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var warnEvents = new ArrayList<String>();
        var warnThrowables = new ArrayList<Throwable>();

        DiagnosticLogPort capturingLog = new DiagnosticLogPort() {
            @Override
            public void info(String event, Map<String, Object> fields) {
            }

            @Override
            public void warn(String event, Map<String, Object> fields) {
                warnEvents.add(event);
            }

            @Override
            public void warn(String event, Map<String, Object> fields, Throwable cause) {
                warnEvents.add(event);
                warnThrowables.add(cause);
            }

            @Override
            public void error(String event, Map<String, Object> fields, Throwable cause) {
            }
        };

        try (var uow = new MemoryUnitOfWork()) {
            var support = new CaseSupport(uow, codec, security, clock, Settings.local(), capturingLog);
            var line = new OrderLine(
                    "line-wb-1",
                    "lst-wb-1",
                    "stk-wb-1",
                    0L,
                    "测试纸箱",
                    2,
                    10000L,
                    "TIER_1",
                    "{}",
                    "",
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null);
            var emptyBudget = new RefundBudget(
                    Map.of(), Map.of(), Map.of(), Map.of(), 0L, 0L, Map.of(), Map.of(), Map.of());
            var order = new TradeOrder(
                    "ord-wb-1",
                    0L,
                    "buyer-wb",
                    "merchant-wb",
                    "WHOLESALE",
                    List.of(line),
                    10000L,
                    0L,
                    10000L,
                    new Delivery(DeliveryMethod.SHIP, "赵六", "13700137000", "杭州市西湖区1号", "", "", "", ""),
                    "payee-wb",
                    "ACTIVE",
                    "PAID",
                    Map.of(),
                    Map.of(),
                    emptyBudget,
                    FIXED_NOW.minusSeconds(600),
                    FIXED_NOW.plusSeconds(3600),
                    SellerType.MERCHANT.name());

            uow.transact(tx -> {
                tx.save(new UserAccount("seller-wb", 0L, "seller_wb", "h", "", Set.of(), true), -1L);
                tx.save(new Merchant(
                        "merchant-wb", 0L, "seller-wb", "测试商行", "913302", Set.of("GENERAL"), Map.of(),
                        "ACTIVE", "", "payee-wb", false, SellerType.MERCHANT), -1L);
                tx.save(new InventoryItem("stk-wb-1", 0L, "merchant-wb", 10, 0, 2, true, 0), -1L);
                tx.save(order, -1L);
                return null;
            });

            var rootFailure = new IllegalStateException("carrier gateway socket reset");
            WaybillPort failingWaybill = new WaybillPort() {
                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public String providerName() {
                    return "TEST_CARRIER";
                }

                @Override
                public WaybillResult create(WaybillRequest request) {
                    throw rootFailure;
                }

                @Override
                public WaybillResult create(WaybillRequest request, String idempotencyKey) {
                    throw rootFailure;
                }

                @Override
                public void cancel(String waybillId, String reason) {
                }
            };

            var logistics = new LogisticsQueryCases(
                    (CommandKernel) support,
                    (ActorAuthorization) support,
                    (CaseRuntime) support,
                    null,
                    failingWaybill);

            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> logistics.issueWaybill(
                            new Actor("seller-wb"),
                            "idem-wb-fail-1",
                            new WaybillIssueRequestDTO("merchant-wb", "ord-wb-1", "", "", "SF")));
            assertEquals("WAYBILL_OUTCOME_UNKNOWN", ex.code());
            assertEquals(1, ex.getSuppressed().length, "Root gateway exception must be preserved as suppressed");
            assertSame(rootFailure, ex.getSuppressed()[0]);
            assertTrue(warnEvents.contains("waybill.issue.unknown"));
            assertTrue(warnThrowables.contains(rootFailure));
        }
    }

    @Test
    void platformAdminPermissionLookupNeverLeaksMerchantScopedPermissions() {
        Set<String> adminPerms = PermissionCatalog.platform(Set.of("ADMIN"));
        assertFalse(adminPerms.isEmpty());
        assertTrue(adminPerms.stream().allMatch(p -> p.startsWith("platform.")),
                "Platform ADMIN permission set must not leak merchant.* permissions: " + adminPerms);
        assertEquals(PermissionCatalog.platformPreset("ADMIN"), adminPerms);
    }
}
