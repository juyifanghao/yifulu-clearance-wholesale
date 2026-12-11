package com.yifulu.market.cases;

import com.yifulu.market.cases.cart.CartViewProjector;
import com.yifulu.market.cases.catalog.CatalogDetailHydrator;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.invoice.InvoiceCases;
import com.yifulu.market.cases.merchant.SupplierReconciliationQueryService;
import com.yifulu.market.cases.operations.CommandReceiptQueryService;
import com.yifulu.market.cases.operations.DashboardQueryService;
import com.yifulu.market.cases.operations.PlatformMaintenanceCases;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.operations.ResourceListEnricher;
import com.yifulu.market.cases.operations.ResourceMaskingPolicy;
import com.yifulu.market.cases.operations.ResourceQueryService;
import com.yifulu.market.cases.operations.RetentionCleanupCases;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.payment.WechatCompensationJob;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.ReceiptIdentity;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 验证治理/任务用例与全部查询服务迁移至 T5 窄能力接口后的零 CaseSupport 耦合与最小能力边界。 */
class GovernanceAndQueryNarrowInterfaceTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-06-15T09:30:00Z");

    @Test
    void allMigratedGovernanceAndQueryClassesHoldNoCaseSupportOrPublicInstanceFields() {
        List<Class<?>> allMigrated = List.of(
                AuthorizationCases.class,
                IdentityCases.class,
                InvoiceCases.class,
                PlatformMaintenanceCases.class,
                ReconciliationCases.class,
                ReliabilityJobs.class,
                RetentionCleanupCases.class,
                WechatCompensationJob.class,
                CatalogQueryService.class,
                CatalogDetailHydrator.class,
                CartViewProjector.class,
                ResourceQueryService.class,
                ResourceListEnricher.class,
                ResourceMaskingPolicy.class,
                CommandReceiptQueryService.class,
                DashboardQueryService.class,
                IdentityQueryService.class,
                SupplierReconciliationQueryService.class,
                ReadAccessPolicy.class,
                QueryFacade.class);

        for (Class<?> target : allMigrated) {
            for (Field field : target.getDeclaredFields()) {
                assertTrue(
                        field.getType() != CaseSupport.class,
                        target.getSimpleName() + " must not hold a CaseSupport field: " + field.getName());
                boolean isPublicInstanceField = Modifier.isPublic(field.getModifiers())
                        && !Modifier.isStatic(field.getModifiers());
                assertFalse(
                        isPublicInstanceField,
                        target.getSimpleName() + " must not declare public non-static field: " + field.getName());
            }
        }

        // 只读查询服务、策略与纯任务不应依赖写命令核或未使用的事件发布能力
        List<Class<?>> noCommandKernel = List.of(
                PlatformMaintenanceCases.class,
                ReliabilityJobs.class,
                RetentionCleanupCases.class,
                WechatCompensationJob.class,
                CatalogQueryService.class,
                CatalogDetailHydrator.class,
                CartViewProjector.class,
                ResourceQueryService.class,
                ResourceListEnricher.class,
                ResourceMaskingPolicy.class,
                CommandReceiptQueryService.class,
                DashboardQueryService.class,
                IdentityQueryService.class,
                SupplierReconciliationQueryService.class,
                ReadAccessPolicy.class,
                QueryFacade.class);
        for (Class<?> target : noCommandKernel) {
            assertNoFieldOfType(target, CommandKernel.class);
        }

        List<Class<?>> noEventJournal = List.of(
                PlatformMaintenanceCases.class,
                RetentionCleanupCases.class,
                WechatCompensationJob.class,
                CatalogQueryService.class,
                CatalogDetailHydrator.class,
                CartViewProjector.class,
                ResourceQueryService.class,
                ResourceListEnricher.class,
                ResourceMaskingPolicy.class,
                CommandReceiptQueryService.class,
                DashboardQueryService.class,
                IdentityQueryService.class,
                SupplierReconciliationQueryService.class,
                ReadAccessPolicy.class,
                QueryFacade.class);
        for (Class<?> target : noEventJournal) {
            assertNoFieldOfType(target, EventJournal.class);
        }

        // 纯授权策略只依赖 ActorAuthorization；全部只读查询服务与读协作者不得持有写态 CaseRuntime / UnitOfWork
        List<Class<?>> readOnlyQueryClasses = List.of(
                CatalogQueryService.class,
                CatalogDetailHydrator.class,
                CartViewProjector.class,
                ResourceQueryService.class,
                ResourceListEnricher.class,
                ResourceMaskingPolicy.class,
                CommandReceiptQueryService.class,
                DashboardQueryService.class,
                IdentityQueryService.class,
                SupplierReconciliationQueryService.class,
                ReadAccessPolicy.class,
                QueryFacade.class);
        for (Class<?> target : readOnlyQueryClasses) {
            assertNoFieldOfType(target, CaseRuntime.class);
            assertNoFieldOfType(target, UnitOfWork.class);
        }
        assertNoFieldOfType(ReadAccessPolicy.class, ReadOnlyCaseRuntime.class);
        assertNoFieldOfType(ResourceMaskingPolicy.class, ReadOnlyCaseRuntime.class);
        assertNoFieldOfType(CatalogDetailHydrator.class, ActorAuthorization.class);
        assertNoFieldOfType(CartViewProjector.class, ActorAuthorization.class);
        assertNoFieldOfType(WechatCompensationJob.class, ActorAuthorization.class);
        assertNoFieldOfType(ReliabilityJobs.class, ActorAuthorization.class);
        assertNoFieldOfType(RetentionCleanupCases.class, ActorAuthorization.class);

        // 窄接口不得反向依赖具体实现类 CaseSupport；ReadOnlyCaseRuntime 不得暴露写事务 UnitOfWork
        for (var method : CommandKernel.class.getDeclaredMethods()) {
            assertFalse(
                    method.getReturnType().getName().contains("CaseSupport"),
                    "CommandKernel return type must not reference CaseSupport: " + method);
            for (Class<?> paramType : method.getParameterTypes()) {
                assertFalse(
                        paramType.getName().contains("CaseSupport"),
                        "CommandKernel parameter type must not reference CaseSupport: " + method);
            }
        }
        for (var method : ReadOnlyCaseRuntime.class.getDeclaredMethods()) {
            assertFalse(
                    UnitOfWork.class.isAssignableFrom(method.getReturnType()),
                    "ReadOnlyCaseRuntime must not expose write-capable UnitOfWork: " + method);
        }
    }

    @Test
    void readAccessPolicyWorksWithLightweightActorAuthorizationStubAndRejectsUnauthorizedScope() throws Exception {
        var auth = new StubActorAuthorization();
        auth.grantedPlatformPermissions = Set.of("platform.reconciliation.read");
        var policy = new ReadAccessPolicy(auth);

        try (var uow = new MemoryUnitOfWork()) {
            uow.readOnly(tx -> {
                var allowedScope = policy.listScope(tx, new Actor("recon-1"), "reconciliation", "platform", null);
                assertNull(allowedScope.ownerId());
                assertNull(allowedScope.merchantId());

                var ownedPayment = new PaymentOrder(
                        "pay_1", 0, "buyer-1", "m-1", "ord-1", "BANK", "payee-1", 10000L, "SUCCEEDED", "ext-1",
                        FIXED_NOW, 0L);
                policy.authorizeResource(tx, new Actor("buyer-1"), ownedPayment, "payments");

                // 负向反例：无平台权限访问对账列表必须返回 FORBIDDEN
                auth.grantedPlatformPermissions = Set.of();
                var forbiddenList = assertThrows(
                        BusinessException.class,
                        () -> policy.listScope(tx, new Actor("intruder-1"), "reconciliation", "platform", null));
                assertEquals("FORBIDDEN", forbiddenList.code());

                // 负向反例：非所有者且无平台/商家权限读取资源返回 NOT_FOUND（零存在性预言机）
                var hiddenResource = assertThrows(
                        BusinessException.class,
                        () -> policy.authorizeResource(tx, new Actor("intruder-1"), ownedPayment, "payments"));
                assertEquals("NOT_FOUND", hiddenResource.code());
                return null;
            });
        }
    }

    @Test
    void identityQueryServiceExecutesWithNarrowStubsWithoutCaseSupport() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        try (var uow = new MemoryUnitOfWork()) {
            var auth = new StubActorAuthorization();
            auth.contextToReturn = new AccessContext(
                    "usr-1",
                    "ops_user",
                    false,
                    Set.of("FINANCE"),
                    Set.of("platform.reconciliation.read"),
                    3L,
                    Map.of(
                            "m-1",
                            new MerchantScope(
                                    "m-1",
                                    "测试商行",
                                    "ACTIVE",
                                    SellerType.MERCHANT,
                                    true,
                                    Set.of("OWNER"),
                                    Set.of("merchant.order.read"),
                                    2L)),
                    Map.of("sup-1", new SupplierScope("sup-1", "m-1", "代发工厂", "ACTIVE")));
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var service = new IdentityQueryService(auth, runtime);

            IdentityQueryService.IdentityView me = service.me(new Actor("usr-1"));
            assertEquals("usr-1", me.id());
            assertEquals("ops_user", me.login());
            assertEquals(List.of("BUYER", "MERCHANT", "PLATFORM", "SUPPLIER"), me.workspaces());
            assertEquals(Set.of("FINANCE"), me.platformRoles());
            assertEquals(Set.of("platform.reconciliation.read"), me.permissions());
            assertEquals(3L, me.platformRevision());
            assertEquals(1, me.merchants().size());
            assertEquals("m-1", me.merchants().get(0).id());
            assertEquals("MERCHANT", me.merchants().get(0).sellerType());
            assertEquals(true, me.merchants().get(0).owner());
            assertEquals(Set.of("OWNER"), me.merchants().get(0).roles());
            assertEquals(Set.of("merchant.order.read"), me.merchants().get(0).permissions());
            assertEquals(2L, me.merchants().get(0).revision());
            assertEquals(1, me.suppliers().size());
            assertEquals("sup-1", me.suppliers().get(0).id());
            assertEquals("m-1", me.suppliers().get(0).merchantId());

            // 负向反例：已禁用/未授权账号应透传拒绝错误码
            auth.rejectAccessContextWith = "ACCOUNT_DISABLED";
            var rejected = assertThrows(BusinessException.class, () -> service.me(new Actor("usr-disabled")));
            assertEquals("ACCOUNT_DISABLED", rejected.code());
        }
    }

    @Test
    void reconciliationCasesExecutesWithNarrowStubsAndBlocksUnauthorizedCallerBeforeWrite() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        try (var uow = new MemoryUnitOfWork()) {
            uow.transact(tx -> {
                tx.save(new Merchant(
                        "m-recon", 0, "owner-1", "对账测试商行", "qual-1", Set.of("GENERAL"), Map.of(),
                        "ACTIVE", "ok", "payee-1", false, SellerType.MERCHANT), -1);
                tx.save(new PaymentOrder(
                        "pay-1", 0, "buyer-1", "m-recon", "ord-1", "BANK", "payee-1", 12000L, "SUCCEEDED",
                        "BANK-TX-001", FIXED_NOW.minusSeconds(600), 0L), -1);
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var auth = new StubActorAuthorization();
            auth.grantedPlatformPermissions = Set.of("platform.reconciliation.read");
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var cases = new ReconciliationCases(kernel, auth, journal, runtime);

            var command = new ReconcileRequestDTO(
                    "m-recon",
                    "bank-stmt-20260615",
                    List.of(new StatementRowRequestDTO("BANK-TX-001", 12000L, 0L)));
            var result = cases.reconcile(new Actor("finance-1"), "idem-recon-1", command);

            assertEquals("recon_stub_1", result.id());
            assertEquals("MATCHED", result.status());
            assertTrue(result.mismatches().isEmpty());
            assertEquals(1, result.comparedRows());
            assertEquals(1, kernel.actionExecutions);
            assertEquals(1, journal.emittedEvents.size());
            assertEquals("ReconciliationPassed", journal.emittedEvents.get(0).eventType());
            assertEquals(result, uow.readOnly(tx -> tx.get(Reconciliation.class, result.id())));

            // 负向反例：无 platform.reconciliation.read 权限在进入写命令前即被阻断
            auth.grantedPlatformPermissions = Set.of();
            var deniedAccess = assertThrows(
                    BusinessException.class, () -> cases.requireReconciliationAccess(new Actor("intruder-1")));
            assertEquals("FORBIDDEN", deniedAccess.code());

            var deniedReconcile = assertThrows(
                    BusinessException.class,
                    () -> cases.reconcile(new Actor("intruder-1"), "idem-recon-2", command));
            assertEquals("FORBIDDEN", deniedReconcile.code());
            assertEquals(1, kernel.actionExecutions, "unauthorized caller must not reach write action");
            assertEquals(1, journal.emittedEvents.size(), "unauthorized caller must not emit events");
            assertEquals(1, uow.readOnly(tx -> tx.query(Reconciliation.class, Repository.Query.all())).size());
        }
    }

    @Test
    void platformMaintenanceCasesEnforcesAdminGuardWithNarrowStubs() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        try (var uow = new MemoryUnitOfWork()) {
            var auth = new StubActorAuthorization();
            var runtime = new StubCaseRuntime(uow, codec, security, clock, Settings.local());
            var maintenance = new PlatformMaintenanceCases(auth, runtime);

            // 负向反例：非 ADMIN 调用不得写入任何审计记录
            auth.rejectRoleWith = "FORBIDDEN";
            var denied = assertThrows(
                    BusinessException.class, () -> maintenance.reencrypt(new Actor("ops-non-admin"), 10));
            assertEquals("FORBIDDEN", denied.code());
            assertTrue(uow.allAuditEntries().isEmpty());

            // 正向路径：ADMIN 执行重加密并落库审计与诊断日志
            auth.rejectRoleWith = null;
            var rotation = maintenance.reencrypt(new Actor("admin-1"), 50);
            assertEquals(50, rotation.batchLimit());
            var audits = uow.allAuditEntries();
            assertEquals(1, audits.size());
            assertEquals("ReencryptSensitiveAggregates", audits.get(0).command());
            assertEquals("audit_stub_1", audits.get(0).id());
            assertEquals(List.of("security.pii.reencrypted"), runtime.loggedInfoEvents);
        }
    }

    private static void assertNoFieldOfType(Class<?> target, Class<?> forbiddenType) {
        for (Field field : target.getDeclaredFields()) {
            assertTrue(
                    field.getType() != forbiddenType,
                    target.getSimpleName() + " should not depend on unused " + forbiddenType.getSimpleName()
                            + " (field " + field.getName() + ")");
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
        Set<String> grantedPlatformPermissions = Set.of();
        String rejectRoleWith;
        String rejectAccessContextWith;
        AccessContext contextToReturn;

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
            if (rejectRoleWith != null) {
                throw new BusinessException(rejectRoleWith);
            }
        }

        @Override
        public void platform(ReadRepository tx, Actor actor, String permission) {
            if (!grantedPlatformPermissions.contains(permission)) {
                throw new BusinessException("FORBIDDEN");
            }
        }

        @Override
        public void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
            if (permissions.stream().noneMatch(grantedPlatformPermissions::contains)) {
                throw new BusinessException("FORBIDDEN");
            }
        }

        @Override
        public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
            platformAny(tx, actor, permissions);
        }

        @Override
        public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
            return grantedPlatformPermissions.contains(permission);
        }

        @Override
        public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
            return permissions.stream().anyMatch(grantedPlatformPermissions::contains);
        }

        @Override
        public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
            return grantedPlatformPermissions;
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
            throw new BusinessException("FORBIDDEN");
        }

        @Override
        public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            throw new BusinessException("FORBIDDEN");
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
            if (rejectAccessContextWith != null) {
                throw new BusinessException(rejectAccessContextWith);
            }
            return contextToReturn;
        }

        @Override
        public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
            throw new BusinessException("FORBIDDEN");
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
        final List<String> loggedInfoEvents = new ArrayList<>();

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
            return new DiagnosticLogPort() {
                @Override
                public void info(String event, Map<String, Object> fields) {
                    loggedInfoEvents.add(event);
                }

                @Override
                public void warn(String event, Map<String, Object> fields, Throwable cause) {
                }

                @Override
                public void error(String event, Map<String, Object> fields, Throwable cause) {
                }
            };
        }
    }
}
