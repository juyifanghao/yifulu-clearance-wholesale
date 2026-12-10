package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.commerce.CheckoutCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.merchant.MerchantOnboardingCases;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.ReceiptIdentity;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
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
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 验证 9 个交易供给用例及拆分后的挂牌子流程已迁至 T5 窄接口且无 CaseSupport 耦合。 */
class CommerceCasesNarrowInterfaceTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-06-01T08:00:00Z");

    @Test
    void migratedCommerceCasesAndListingHelpersHoldNoCaseSupportOrPublicInstanceFields() {
        List<Class<?>> migratedClasses = List.of(
                ListingLifecycleCases.class,
                ClearanceListingFlow.class,
                WholesaleListingFlow.class,
                CheckoutCases.class,
                InventoryCases.class,
                MerchantOnboardingCases.class,
                SupplierCases.class,
                PaymentCases.class,
                WechatPaymentCases.class,
                WechatShippingSyncCases.class,
                LogisticsQueryCases.class);

        for (Class<?> caseClass : migratedClasses) {
            for (Field field : caseClass.getDeclaredFields()) {
                assertTrue(
                        field.getType() != CaseSupport.class,
                        caseClass.getSimpleName() + " must not hold a CaseSupport field: " + field.getName());
                boolean isPublicInstanceField = Modifier.isPublic(field.getModifiers())
                        && !Modifier.isStatic(field.getModifiers());
                assertFalse(
                        isPublicInstanceField,
                        caseClass.getSimpleName() + " must not declare public non-static field: " + field.getName());
            }
        }

        for (Field field : LogisticsQueryCases.class.getDeclaredFields()) {
            assertTrue(
                    field.getType() != EventJournal.class,
                    "LogisticsQueryCases should not depend on unused EventJournal");
        }
        assertFalse(
                Modifier.isPublic(ClearanceListingFlow.class.getModifiers()),
                "ClearanceListingFlow should remain package-private");
        assertFalse(
                Modifier.isPublic(WholesaleListingFlow.class.getModifiers()),
                "WholesaleListingFlow should remain package-private");
    }

    @Test
    void supplierCasesExecutesAndRejectsUnauthorizedActorWithNarrowStubsOnly() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        try (var uow = new MemoryUnitOfWork()) {
            seedMerchant(uow, "merchant-1", "seller-1", "ACTIVE");

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var supplierCases = new SupplierCases(kernel, authorization, journal, runtime);

            var created = supplierCases.create(
                    new Actor("seller-1"),
                    "idem-sup-1",
                    new SupplierCreateRequestDTO("merchant-1", "华南合作厂", "张厂长", "13800138000", "主供童装"));

            assertEquals("sup_stub_1", created.id());
            assertEquals("merchant-1", created.merchantId());
            assertEquals("ACTIVE", created.state());
            assertEquals(created, uow.readOnly(tx -> tx.get(Supplier.class, created.id())));
            assertEquals(1, journal.emittedEvents.size());
            assertEquals("SupplierCreated", journal.emittedEvents.get(0).eventType());

            // 负向反例：未授权操作者在 guard 阶段即被拒绝，不得进入 action 或写库/发事件
            authorization.rejectMerchantWith = "FORBIDDEN";
            int beforeActions = kernel.actionExecutions;
            var forbidden = assertThrows(
                    BusinessException.class,
                    () -> supplierCases.create(
                            new Actor("intruder-1"),
                            "idem-sup-2",
                            new SupplierCreateRequestDTO("merchant-1", "越权厂", "李某", "13900139000", "")));
            assertEquals("FORBIDDEN", forbidden.code());
            assertEquals(beforeActions, kernel.actionExecutions);
            assertEquals(1, journal.emittedEvents.size());
            assertEquals(1, uow.readOnly(tx -> tx.query(Supplier.class, Repository.Query.all())).size());
        }
    }

    @Test
    void inventoryCasesAdjustsStockAndRejectsTakeAllReductionWithNarrowStubsOnly() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        try (var uow = new MemoryUnitOfWork()) {
            seedMerchant(uow, "merchant-1", "seller-1", "ACTIVE");
            uow.transact(tx -> {
                tx.save(new InventoryItem("stock-wh", 0, "merchant-1", 50, 0, 0, true), -1);
                tx.save(new InventoryItem("lot-take-all", 0, "merchant-1", 1, 0, 0, false), -1);
                tx.save(new ClearanceLot(
                        "lot-take-all",
                        0,
                        "merchant-1",
                        "整批清仓测试",
                        "GENERAL",
                        "TAKE_ALL",
                        List.of(new ClearanceLot.AssetLine("ASSET-1", "整批货箱", 10, "箱")),
                        100_000L,
                        false,
                        sampleDisclosure("img-1"),
                        Set.of(DeliveryMethod.PICKUP),
                        0L,
                        FIXED_NOW.plusSeconds(86400),
                        FulfillmentMode.COMPANY_WAREHOUSE,
                        "",
                        "",
                        null), -1);
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var inventoryCases = new InventoryCases(kernel, authorization, journal, runtime);

            var adjusted = inventoryCases.stock(
                    new Actor("seller-1"),
                    "idem-inv-1",
                    new StockAdjustRequestDTO("stock-wh", 0, 20, "补货入库"));
            assertEquals(70, adjusted.onHand());
            assertEquals(1L, adjusted.version());
            assertEquals(1, journal.emittedEvents.size());
            assertEquals("StockAdjusted", journal.emittedEvents.get(0).eventType());

            // 负向反例：整批清仓(TAKE_ALL)严禁人工调减库存
            var rejected = assertThrows(
                    BusinessException.class,
                    () -> inventoryCases.stock(
                            new Actor("seller-1"),
                            "idem-inv-2",
                            new StockAdjustRequestDTO("lot-take-all", 0, -1, "非法减扣")));
            assertEquals("TAKE_ALL_CANNOT_REDUCE_STOCK", rejected.code());
            assertEquals(1, uow.readOnly(tx -> tx.get(InventoryItem.class, "lot-take-all")).onHand());
            assertEquals(1, journal.emittedEvents.size());
        }
    }

    @Test
    void decomposedListingLifecycleFlowsExecuteAndRejectExpiredClearanceWithoutCaseSupport() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        try (var uow = new MemoryUnitOfWork()) {
            seedMerchant(uow, "merchant-1", "seller-1", "ACTIVE");
            uow.transact(tx -> {
                uow.evidenceStore().append(new Evidence(
                        "img-1", 0, "seller-1", "image/png", "sha-img-1", 128, "blob/img-1", "PRODUCT", FIXED_NOW));
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var listingCases = new ListingLifecycleCases(kernel, authorization, journal, runtime);

            MixedBatchPolicy policy = listingCases.mixed(
                    new Actor("seller-1"),
                    "idem-mix-1",
                    new MixedCreateRequestDTO("merchant-1", "AMOUNT", 50_000L, true, "件"));
            assertEquals("mix_stub_1", policy.id());
            assertEquals(policy, uow.readOnly(tx -> tx.get(MixedBatchPolicy.class, policy.id())));

            ClearanceLot lot = listingCases.clearance(
                    new Actor("seller-1"),
                    "idem-lot-1",
                    new Commands.ClearanceCreate(
                            "merchant-1",
                            "清仓拆分联调批次",
                            "GENERAL",
                            "PIECE",
                            List.of(new ClearanceLot.AssetLine("SKU-CL-1", "标准箱", 10, "箱")),
                            8000L,
                            true,
                            sampleDisclosure("img-1"),
                            Set.of(DeliveryMethod.PICKUP),
                            0L,
                            FIXED_NOW.plusSeconds(86400)));
            assertEquals("lot_stub_2", lot.id());
            assertEquals("PENDING_REVIEW", uow.readOnly(tx -> tx.get(Listing.class, lot.id())).state());
            assertEquals(2, journal.emittedEvents.size());
            assertEquals("ClearanceListingSubmitted", journal.emittedEvents.get(1).eventType());

            // 负向反例：已过期清仓提交必须拒绝，不落库且不发事件
            var expired = assertThrows(
                    BusinessException.class,
                    () -> listingCases.clearance(
                            new Actor("seller-1"),
                            "idem-lot-expired",
                            new Commands.ClearanceCreate(
                                    "merchant-1",
                                    "已过期批次",
                                    "GENERAL",
                                    "PIECE",
                                    List.of(new ClearanceLot.AssetLine("SKU-CL-2", "标准箱", 5, "箱")),
                                    8000L,
                                    false,
                                    sampleDisclosure("img-1"),
                                    Set.of(DeliveryMethod.PICKUP),
                                    0L,
                                    FIXED_NOW.minusSeconds(60))));
            assertEquals("LISTING_EXPIRED", expired.code());
            assertEquals(1, uow.readOnly(tx -> tx.query(ClearanceLot.class, Repository.Query.all())).size());
            assertEquals(2, journal.emittedEvents.size());
        }
    }

    private static void seedMerchant(UnitOfWork uow, String merchantId, String ownerId, String state) {
        var merchant = new Merchant(
                merchantId,
                0,
                ownerId,
                "测试交易供给商家",
                "qual-1",
                Set.of("GENERAL"),
                Map.of(),
                state,
                "ok",
                "payee-1",
                false,
                SellerType.MERCHANT);
        uow.transact(tx -> {
            tx.save(merchant, -1);
            return null;
        });
    }

    private static Disclosure sampleDisclosure(String imageId) {
        return new Disclosure(
                "NEW_OVERSTOCK",
                "无明显瑕疵",
                2025,
                "广东广州",
                List.of(imageId),
                "现场清点签收",
                "签收后按清仓条款处理",
                "v1");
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
            throw new UnsupportedOperationException("not needed in stub");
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
            return tx.get(Merchant.class, id);
        }

        @Override
        public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            if (rejectMerchantWith != null) {
                throw new BusinessException(rejectMerchantWith);
            }
            return tx.get(Merchant.class, id);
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
