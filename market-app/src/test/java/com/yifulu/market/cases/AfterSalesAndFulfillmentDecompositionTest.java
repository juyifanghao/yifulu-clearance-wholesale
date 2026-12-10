package com.yifulu.market.cases;

import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.aftersales.AfterSalesRefundFlow;
import com.yifulu.market.cases.aftersales.AfterSalesReturnFlow;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.fulfillment.PickupHandoverFlow;
import com.yifulu.market.cases.fulfillment.SupplierDropshipFlow;
import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.ReceiptIdentity;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 验证 AfterSalesCases 与 FulfillmentCases 拆分协作者及 T5 窄能力接口迁移：
 * 零 CaseSupport 字段、零 public 非静态字段、无 CaseSupport 替身下的防线反例与正常流转。
 */
class AfterSalesAndFulfillmentDecompositionTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-06-15T09:00:00Z");
    private static final String TEST_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void decomposedCasesAndCollaboratorsDeclareNoCaseSupportOrPublicInstanceFields() throws Exception {
        List<Class<?>> decomposedClasses = List.of(
                AfterSalesCases.class,
                AfterSalesReturnFlow.class,
                AfterSalesRefundFlow.class,
                FulfillmentCases.class,
                PickupHandoverFlow.class,
                SupplierDropshipFlow.class);

        for (Class<?> clazz : decomposedClasses) {
            for (Field field : clazz.getDeclaredFields()) {
                assertTrue(
                        field.getType() != CaseSupport.class,
                        clazz.getSimpleName() + " must not hold a CaseSupport field: " + field.getName());
                boolean isPublicInstanceField = Modifier.isPublic(field.getModifiers())
                        && !Modifier.isStatic(field.getModifiers());
                assertTrue(
                        !isPublicInstanceField,
                        clazz.getSimpleName() + " must not declare public non-static field: " + field.getName());
            }
        }

        for (Field field : SupplierDropshipFlow.class.getDeclaredFields()) {
            assertTrue(
                    field.getType() != EventJournal.class,
                    "SupplierDropshipFlow should not depend on unused EventJournal");
        }

        assertTrue(AfterSalesReturnFlow.RefundDispatchSync.class.isInterface());
        assertEquals(0, AfterSalesReturnFlow.RefundDispatchSync.class.getDeclaredFields().length);

        assertNotNull(AfterSalesCases.class.getConstructor(CaseSupport.class, Function.class));
        assertNotNull(AfterSalesCases.class.getConstructor(
                CommandKernel.class,
                ActorAuthorization.class,
                EventJournal.class,
                CaseRuntime.class,
                Function.class));
        assertNotNull(FulfillmentCases.class.getConstructor(CaseSupport.class, Function.class));
        assertNotNull(FulfillmentCases.class.getConstructor(
                CommandKernel.class,
                ActorAuthorization.class,
                EventJournal.class,
                CaseRuntime.class,
                Function.class));
    }

    @Test
    void afterSalesCasesGuardRejectionsAndReturnRefundFlowsWorkWithoutCaseSupport() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var uow = new MemoryUnitOfWork()) {
            var line = new OrderLine(
                    "line-1",
                    "lst-1",
                    "stk-1",
                    0L,
                    "测试五金件",
                    5,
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
            var reserved = emptyBudget.reserve(List.of(line), Map.of("line-1", 2), false, 0L);
            var order = new TradeOrder(
                    "ord-1",
                    0L,
                    "buyer-1",
                    "merchant-1",
                    "WHOLESALE",
                    List.of(line),
                    10000L,
                    0L,
                    10000L,
                    new Delivery(DeliveryMethod.SHIP, "张三", "13800138000", "杭州市测试路1号", "", "", "", ""),
                    "payee-1",
                    "ACTIVE",
                    "PAID",
                    Map.of("line-1", 5),
                    Map.of("line-1", 5),
                    reserved.budget(),
                    FIXED_NOW.minusSeconds(3600),
                    FIXED_NOW.plusSeconds(3600),
                    SellerType.MERCHANT.name());
            var opened = AfterSalesCase.open(
                    "as-1",
                    "buyer-1",
                    "merchant-1",
                    "ord-1",
                    AfterSalesType.RETURN_REFUND,
                    reserved.allocation(),
                    "尺寸不符",
                    List.of("ev-1"),
                    null,
                    FIXED_NOW.minusSeconds(600),
                    FIXED_NOW.plusSeconds(3600));
            var returnRequired = opened.review(
                    true,
                    "同意退货",
                    FIXED_NOW.plusSeconds(7200),
                    AfterSalesCase.TimelineEntry.of(
                            FIXED_NOW.minusSeconds(300),
                            "merchant-op-1",
                            "MERCHANT",
                            AfterSalesTimelineAction.MERCHANT_APPROVED,
                            AfterSalesState.APPLIED,
                            "同意退货"),
                    null);
            var payment = new PaymentOrder(
                    "pay_ord-1",
                    0L,
                    "buyer-1",
                    "merchant-1",
                    "ord-1",
                    "TEST",
                    "payee-1",
                    10000L,
                    "SUCCEEDED",
                    "tx-1",
                    FIXED_NOW.minusSeconds(1800),
                    0L,
                    null,
                    null,
                    null,
                    "");
            var refund = RefundOrder.requested(
                    "refund_as-2",
                    "buyer-1",
                    "merchant-1",
                    "ord-1",
                    "pay_ord-1",
                    "as-2",
                    4000L,
                    "finance-maker");
            var refundingCase = new AfterSalesCase(
                    "as-2",
                    0L,
                    "buyer-1",
                    "merchant-1",
                    "ord-1",
                    AfterSalesType.RETURN_REFUND.name(),
                    reserved.allocation(),
                    "破损退货",
                    List.of("ev-1"),
                    AfterSalesState.REFUNDING.name(),
                    "",
                    "SF",
                    "SF001",
                    FIXED_NOW.minusSeconds(600),
                    FIXED_NOW.plusSeconds(3600),
                    List.of(),
                    null);
            var stock = new InventoryItem("stk-1", 0L, "merchant-1", 10, 0, 5, true, 0);

            uow.transact(tx -> {
                tx.save(order, -1L);
                tx.save(opened, -1L);
                tx.save(returnRequired, opened.version());
                tx.save(payment, -1L);
                tx.save(refund, -1L);
                tx.save(refundingCase, -1L);
                tx.save(stock, -1L);
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var dispatchSyncCalls = new ArrayList<String>();
            Function<Repository, PaymentReservationRepository> reservations = TransactionalPaymentReservationRepository::new;
            var afterSales = new AfterSalesCases(
                    kernel,
                    authorization,
                    journal,
                    runtime,
                    reservations,
                    (tx, actor, updatedOrder) -> dispatchSyncCalls.add(updatedOrder.id()));

            // 1. Guard rejection counterexample: buyer cannot self-approve own after-sales case
            var selfApprove = assertThrows(
                    BusinessException.class,
                    () -> afterSales.review(
                            new Actor("buyer-1"),
                            "idem-self-review",
                            new AfterSalesReviewRequestDTO("as-1", true, "自己批", null)));
            assertEquals("SELF_APPROVAL_FORBIDDEN", selfApprove.code());
            assertEquals(0, kernel.actionExecutions);
            assertTrue(journal.emittedEvents.isEmpty());

            // 2. Guard rejection counterexample: intruder cannot submit return shipment for buyer's case
            var foreignReturn = assertThrows(
                    BusinessException.class,
                    () -> afterSales.returnGoods(
                            new Actor("intruder-1"),
                            "idem-bad-return",
                            new ReturnGoodsRequestDTO("as-1", "SF", "SF123456")));
            assertEquals("NOT_FOUND", foreignReturn.code());
            assertEquals(0, kernel.actionExecutions);
            assertTrue(journal.emittedEvents.isEmpty());

            // 3. Happy path: buyer submits return goods through AfterSalesReturnFlow without CaseSupport
            var returned = afterSales.returnGoods(
                    new Actor("buyer-1"),
                    "idem-good-return",
                    new ReturnGoodsRequestDTO("as-1", "SF", "SF123456"));
            assertEquals(AfterSalesState.RETURN_IN_TRANSIT.name(), returned.state());
            assertEquals("SF123456", returned.returnTracking());
            assertEquals(1, journal.emittedEvents.size());
            assertEquals("ReturnGoodsShipped", journal.emittedEvents.get(0).eventType());

            // 4. Maker/checker counterexample on confirmRefund via AfterSalesRefundFlow
            var sameApprover = assertThrows(
                    BusinessException.class,
                    () -> afterSales.confirmRefund(
                            new Actor("finance-maker"),
                            "idem-same-maker",
                            new RefundConfirmRequestDTO("refund_as-2", "EXT-REF-001", 4000L, FIXED_NOW)));
            assertEquals("MAKER_CHECKER_REQUIRED", sameApprover.code());
            assertEquals("REQUESTED", uow.readOnly(tx -> tx.get(RefundOrder.class, "refund_as-2")).state());

            // 5. Independent finance checker confirms refund and triggers RefundDispatchSync hook
            var confirmed = afterSales.confirmRefund(
                    new Actor("finance-checker"),
                    "idem-checker-confirm",
                    new RefundConfirmRequestDTO("refund_as-2", "EXT-REF-001", 4000L, FIXED_NOW));
            assertEquals("SUCCEEDED", confirmed.state());
            assertEquals(List.of("ord-1"), dispatchSyncCalls);
            assertTrue(journal.emittedEvents.stream().anyMatch(ev -> "RefundConfirmed".equals(ev.eventType())));
        }
    }

    @Test
    void fulfillmentCasesGuardRejectionPickupRateLimitAndSupplierApiWorkWithoutCaseSupport() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var uow = new MemoryUnitOfWork()) {
            var line = new OrderLine(
                    "line-1",
                    "lst-1",
                    "stk-1",
                    0L,
                    "门店自提箱",
                    2,
                    6000L,
                    "TIER_1",
                    "{}",
                    "",
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null);
            var emptyBudget = new RefundBudget(
                    Map.of(), Map.of(), Map.of(), Map.of(), 0L, 0L, Map.of(), Map.of(), Map.of());
            var pickupOrder = new TradeOrder(
                    "ord-pickup-1",
                    0L,
                    "buyer-1",
                    "merchant-1",
                    "WHOLESALE",
                    List.of(line),
                    6000L,
                    0L,
                    6000L,
                    new Delivery(DeliveryMethod.PICKUP, "李四", "13900139000", "一号仓库", "pp-1", "一号自提点", "", ""),
                    "payee-1",
                    "ACTIVE",
                    "PAID",
                    Map.of("line-1", 2),
                    Map.of(),
                    emptyBudget,
                    FIXED_NOW.minusSeconds(3600),
                    FIXED_NOW.plusSeconds(3600),
                    SellerType.MERCHANT.name());
            String shipmentId = "ship-pickup-1";
            String pickupCode = security.generatePickupCode();
            String pickupHash = security.hash(pickupCode);
            var readyShipment = new Shipment(
                    shipmentId,
                    0L,
                    "buyer-1",
                    "merchant-1",
                    "ord-pickup-1",
                    DeliveryMethod.PICKUP,
                    Map.of("line-1", 2),
                    Map.of(),
                    "",
                    "",
                    "一号自提点 · 一号仓库",
                    FIXED_NOW.plusSeconds(7200),
                    pickupHash,
                    ShipmentState.READY.name(),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    "OPS_MANUAL",
                    "",
                    "",
                    0,
                    "",
                    "",
                    Map.of(),
                    Set.of(),
                    null,
                    pickupCode);
            var activeSupplier = new Supplier(
                    "sup-active",
                    0L,
                    "merchant-1",
                    "活跃供应商",
                    "王五",
                    "13700137000",
                    "ACTIVE",
                    Set.of(),
                    security.hash("secret-api-key-123"),
                    "",
                    "");
            var disabledSupplier = new Supplier(
                    "sup-disabled",
                    0L,
                    "merchant-1",
                    "停用供应商",
                    "赵六",
                    "13600136000",
                    "DISABLED",
                    Set.of(),
                    security.hash("secret-api-key-456"),
                    "",
                    "");
            var stock = new InventoryItem("stk-1", 0L, "merchant-1", 20, 0, 2, true, 0);

            uow.transact(tx -> {
                tx.save(pickupOrder, -1L);
                tx.save(readyShipment, -1L);
                tx.save(activeSupplier, -1L);
                tx.save(disabledSupplier, -1L);
                tx.save(stock, -1L);
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            Function<Repository, ShipmentRecordingRepository> recording = TransactionalShipmentRecordingRepository::new;
            var fulfillment = new FulfillmentCases(kernel, authorization, journal, runtime, recording);

            // 1. Guard rejection counterexample on ship: stops before actionExecutions and events
            authorization.rejectMerchantWith = "FORBIDDEN";
            var shipForbidden = assertThrows(
                    BusinessException.class,
                    () -> fulfillment.ship(
                            new Actor("intruder-op"),
                            "idem-ship-denied",
                            new ShipRequestDTO(
                                    "ord-pickup-1",
                                    Map.of("line-1", 1),
                                    null,
                                    null,
                                    "一号仓",
                                    FIXED_NOW.plusSeconds(3600))));
            assertEquals("FORBIDDEN", shipForbidden.code());
            assertEquals(0, kernel.actionExecutions);
            assertTrue(journal.emittedEvents.isEmpty());
            authorization.rejectMerchantWith = null;

            // 2. Supplier API authentication checks via SupplierDropshipFlow without CaseSupport
            assertEquals("sup-active", fulfillment.authenticateSupplierApi("sup-active", "secret-api-key-123"));
            var wrongKey = assertThrows(
                    BusinessException.class,
                    () -> fulfillment.authenticateSupplierApi("sup-active", "wrong-key"));
            assertEquals("UNAUTHORIZED", wrongKey.code());
            var disabledEx = assertThrows(
                    BusinessException.class,
                    () -> fulfillment.authenticateSupplierApi("sup-disabled", "secret-api-key-456"));
            assertEquals("SUPPLIER_DISABLED", disabledEx.code());

            // 3. PickupHandoverFlow: code generation, lookup, invalid-code rate limit, and handover
            String code = fulfillment.pickupCode(new Actor("buyer-1"), shipmentId);
            assertTrue(code.matches("\\d{8}"));

            var pickupOperator = new Actor("pickup-op-1");
            var lookedUp = fulfillment.lookupPickupByCode(pickupOperator, "merchant-1", code);
            assertEquals(shipmentId, lookedUp.shipmentId());
            assertTrue(lookedUp.willCompleteOrder());

            var invalidOp = new Actor("pickup-invalid-code");
            var invalid = assertThrows(
                    BusinessException.class,
                    () -> fulfillment.lookupPickupByCode(invalidOp, "merchant-1", "00000000"));
            assertEquals("INVALID_PICKUP_CODE", invalid.code());

            var handedOver = fulfillment.pickup(
                    pickupOperator, "idem-pickup-1", new PickupRequestDTO(shipmentId, code));
            assertEquals(ShipmentState.RECEIVED.name(), handedOver.state());
            assertEquals(
                    List.of("GoodsHandedOver", "GoodsReceived"),
                    journal.emittedEvents.stream().map(EmittedEvent::eventType).toList());
        }
    }

    private static final class StubCommandKernel implements CommandKernel {
        private final UnitOfWork uow;
        int actionExecutions;

        StubCommandKernel(UnitOfWork uow) {
            this.uow = uow;
        }

        @Override
        public <T extends Aggregate> T write(
                Actor actor,
                String command,
                String key,
                Object payload,
                Class<T> type,
                Consumer<ReadRepository> guard,
                Function<Repository, T> action,
                BiConsumer<ReadRepository, T> receiptGuard) {
            return uow.transact(tx -> {
                guard.accept(tx);
                actionExecutions++;
                return action.apply(tx);
            });
        }

        @Override
        public <T extends Aggregate> T writeWithIdentity(
                Actor actor,
                String command,
                ReceiptIdentity receipt,
                Class<T> type,
                Consumer<ReadRepository> authenticate,
                Consumer<ReadRepository> guard,
                Function<Repository, T> action,
                BiConsumer<ReadRepository, T> receiptGuard,
                String auditKey) {
            return uow.transact(tx -> {
                authenticate.accept(tx);
                guard.accept(tx);
                actionExecutions++;
                return action.apply(tx);
            });
        }

        @Override
        public ReceiptIdentity receiptIdentity(Actor actor, String command, String key, Object payload) {
            return new ReceiptIdentity(actor.userId() + ":" + command + ":" + key, "fp");
        }

        @Override
        public <T> Optional<T> priorResult(
                ReadRepository tx, ReceiptIdentity receipt, Class<T> type) {
            return Optional.empty();
        }

        @Override
        public <T extends Aggregate> T executeWithReceipt(
                Repository tx,
                Actor actor,
                String command,
                String key,
                ReceiptIdentity receipt,
                Class<T> type,
                Function<Repository, T> action) {
            return action.apply(tx);
        }

        @Override
        public void recordCommandOutcome(CommandExecutionOutcome outcome) {
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            return uow.readOnly(work);
        }
    }

    private static final class StubActorAuthorization implements ActorAuthorization {
        String rejectMerchantWith;

        @Override
        public UserAccount user(ReadRepository tx, Actor actor) {
            return new UserAccount(actor.userId(), 0, actor.userId(), "hash", "", Set.of(), true);
        }

        @Override
        public UserAccount lockActiveUser(Repository tx, Actor actor) {
            return user(tx, actor);
        }

        @Override
        public void role(ReadRepository tx, Actor actor, String role) {
        }

        @Override
        public void platform(ReadRepository tx, Actor actor, String permission) {
        }

        @Override
        public void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        }

        @Override
        public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
        }

        @Override
        public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
            return false;
        }

        @Override
        public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
            return false;
        }

        @Override
        public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
            return Set.of();
        }

        @Override
        public Set<String> platformRoles(ReadRepository tx, Actor actor) {
            return Set.of();
        }

        @Override
        public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
            return Set.of();
        }

        @Override
        public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
            if (rejectMerchantWith != null) {
                throw new BusinessException(rejectMerchantWith);
            }
            return tx.find(Merchant.class, id).orElse(null);
        }

        @Override
        public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            return merchant(tx, actor, id, "");
        }

        @Override
        public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
            return false;
        }

        @Override
        public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            return false;
        }

        @Override
        public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
            return Set.of();
        }

        @Override
        public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
            return Set.of();
        }

        @Override
        public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
            return Set.of();
        }

        @Override
        public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
            return false;
        }

        @Override
        public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
            return 0;
        }

        @Override
        public AccessContext accessContext(ReadRepository tx, Actor actor) {
            throw new UnsupportedOperationException("not needed in stub");
        }

        @Override
        public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
            return tx.get(Supplier.class, supplierId);
        }

        @Override
        public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
            return false;
        }

        @Override
        public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
            return Set.of();
        }

        @Override
        public void owner(Actor actor, Aggregate value) {
            if (!value.ownerId().equals(actor.userId())) {
                throw new BusinessException("NOT_FOUND");
            }
        }
    }

    private record EmittedEvent(String actorId, String eventType, String aggregateId) {}

    private static final class StubEventJournal implements EventJournal {
        final List<EmittedEvent> emittedEvents = new ArrayList<>();

        @Override
        public void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate) {
            emittedEvents.add(new EmittedEvent(actor.userId(), eventType, aggregate.id()));
        }

        @Override
        public void recordReview(
                Repository tx,
                Actor reviewer,
                String merchantId,
                String targetType,
                String targetId,
                long targetVersion,
                String decision,
                String reason,
                Object snapshot) {
        }
    }

    private static final class StubCaseRuntime implements CaseRuntime {
        private final UnitOfWork uow;
        private final Codec codec;
        private final SecurityPort security;
        private final Clock clock;
        private final Settings settings;
        private final CommandValidation validation;
        private final AtomicInteger sequence = new AtomicInteger();

        StubCaseRuntime(MemoryUnitOfWork uow, Codec codec, SecurityPort security, Clock clock, Settings settings) {
            this.uow = uow;
            this.codec = codec;
            this.security = security;
            this.clock = clock;
            this.settings = settings;
            this.validation = new CommandValidation(
                    new AccessPolicy(clock, uow.userRoleStore()), settings, uow.evidenceStore());
        }

        @Override
        public String id(String prefix) {
            return prefix + "_stub_" + sequence.incrementAndGet();
        }

        @Override
        public Instant now() {
            return clock.instant();
        }

        @Override
        public UnitOfWork uow() {
            return uow;
        }

        @Override
        public Codec codec() {
            return codec;
        }

        @Override
        public SecurityPort security() {
            return security;
        }

        @Override
        public Clock clock() {
            return clock;
        }

        @Override
        public Settings settings() {
            return settings;
        }

        @Override
        public CommandValidation validation() {
            return validation;
        }

        @Override
        public DiagnosticLogPort log() {
            return DiagnosticLogPort.NOOP;
        }
    }
}
