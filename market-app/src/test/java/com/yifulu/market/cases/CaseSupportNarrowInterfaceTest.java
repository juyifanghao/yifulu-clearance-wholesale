package com.yifulu.market.cases;

import com.yifulu.market.cases.cart.CartCases;
import com.yifulu.market.cases.commerce.AppointmentCases;
import com.yifulu.market.cases.commerce.QuotationCases;
import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.ReceiptIdentity;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 验证 CaseSupport 窄能力接口契约及首批迁移用例在无 CaseSupport 替身下的解耦可测性。 */
class CaseSupportNarrowInterfaceTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-06-01T08:00:00Z");

    @Test
    void caseSupportImplementsAllNarrowInterfacesAndGettersMatchLegacyFields() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        var settings = Settings.local();
        var log = new DiagnosticLogPort() {
            @Override
            public void info(String event, Map<String, Object> fields) {
            }

            @Override
            public void warn(String event, Map<String, Object> fields, Throwable cause) {
            }

            @Override
            public void error(String event, Map<String, Object> fields, Throwable cause) {
            }
        };
        try (var uow = new MemoryUnitOfWork()) {
            var support = new CaseSupport(uow, codec, security, clock, settings, log);

            assertInstanceOf(CommandKernel.class, support);
            assertInstanceOf(ActorAuthorization.class, support);
            assertInstanceOf(EventJournal.class, support);
            assertInstanceOf(CaseRuntime.class, support);

            CaseRuntime runtime = support;
            assertSame(support.uow, runtime.uow());
            assertSame(support.codec, runtime.codec());
            assertSame(support.security, runtime.security());
            assertSame(support.clock, runtime.clock());
            assertSame(support.settings, runtime.settings());
            assertSame(support.validation, runtime.validation());
            assertSame(support.log, runtime.log());
            assertEquals(FIXED_NOW, runtime.now());
            assertTrue(runtime.id("apt").startsWith("apt_"));

            CommandKernel kernel = support;
            var empty = kernel.readOnly(tx -> tx.find(Appointment.class, "missing"));
            assertTrue(empty.isEmpty());
        }
    }

    @Test
    void migratedCasesDependOnlyOnNarrowInterfacesAndExposeNoPublicInstanceFields() {
        List<Class<?>> migratedCases = List.of(
                AppointmentCases.class,
                CartCases.class,
                QuotationCases.class,
                EvidenceCases.class);
        for (Class<?> caseClass : migratedCases) {
            for (Field field : caseClass.getDeclaredFields()) {
                assertTrue(
                        field.getType() != CaseSupport.class,
                        caseClass.getSimpleName() + " must not hold a CaseSupport field: " + field.getName());
                boolean isPublicInstanceField = Modifier.isPublic(field.getModifiers())
                        && !Modifier.isStatic(field.getModifiers());
                assertTrue(
                        !isPublicInstanceField,
                        caseClass.getSimpleName() + " must not declare public non-static field: " + field.getName());
            }
        }
        for (Field field : EvidenceCases.class.getDeclaredFields()) {
            assertTrue(
                    field.getType() != EventJournal.class,
                    "EvidenceCases should not depend on unused EventJournal");
        }
        List<Class<?>> narrowInterfaces = List.of(
                CommandKernel.class,
                ActorAuthorization.class,
                EventJournal.class,
                CaseRuntime.class);
        for (Class<?> iface : narrowInterfaces) {
            assertTrue(iface.isInterface(), iface.getSimpleName() + " must be an interface");
            assertEquals(0, iface.getDeclaredFields().length, iface.getSimpleName() + " must declare no fields");
        }
    }

    @Test
    void appointmentCasesExecutesWithLightweightNarrowInterfaceStubsWithoutCaseSupport() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        try (var uow = new MemoryUnitOfWork()) {
            seedClearanceListing(uow);

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, clock, Settings.local());
            var appointments = new AppointmentCases(kernel, authorization, journal, runtime);

            var buyer = new Actor("buyer-1");
            var requestedAt = FIXED_NOW.plusSeconds(3600);
            var created = appointments.appointment(
                    buyer,
                    "idem-apt-1",
                    new AppointmentCreateRequestDTO("lot-1", requestedAt, "周三下午看货"));

            assertEquals("apt_stub_1", created.id());
            assertEquals("REQUESTED", created.state());
            assertEquals("buyer-1", created.ownerId());
            assertEquals("merchant-1", created.merchantId());
            assertEquals("lot-1", created.lotId());
            assertEquals("周三下午看货", created.message());

            var persisted = uow.readOnly(tx -> tx.get(Appointment.class, created.id()));
            assertEquals(created, persisted);
            assertEquals(List.of("buyer-1"), authorization.lockedUsers);
            assertEquals(1, journal.emittedEvents.size());
            assertEquals("ViewingAppointmentRequested", journal.emittedEvents.get(0).eventType());
            assertEquals(created.id(), journal.emittedEvents.get(0).aggregateId());
        }
    }

    @Test
    void evidenceCasesAuthorizedReadWorksWithoutCaseSupportOrEventJournal() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var storedBytes = "sample-evidence-bytes".getBytes(StandardCharsets.UTF_8);
        var blobStore = new StubObjectStoragePort();
        blobStore.put("blob/file-1", storedBytes);

        try (var uow = new MemoryUnitOfWork()) {
            var ownerEvidence = new Evidence(
                    "file-1", 0, "buyer-1", "image/png", "sha-1", storedBytes.length, "blob/file-1", "PRODUCT",
                    FIXED_NOW);
            uow.transact(tx -> {
                uow.evidenceStore().append(ownerEvidence);
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var authorization = new StubActorAuthorization();
            var runtime = new StubCaseRuntime(uow, codec, clock, Settings.local());
            var evidenceCases = new EvidenceCases(kernel, authorization, runtime, blobStore);

            var loaded = evidenceCases.authorizedEvidence(new Actor("buyer-1"), "file-1");
            assertEquals(ownerEvidence, loaded);
            assertArrayEquals(storedBytes, evidenceCases.readBlob(loaded));

            var rejected = assertThrows(
                    BusinessException.class,
                    () -> evidenceCases.authorizedEvidence(new Actor("other-user"), "file-1"));
            assertEquals("NOT_FOUND", rejected.code());
        }
    }

    @Test
    void authorizationRejectionInGuardStopsCommandBeforePersistenceAndEvents() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        try (var uow = new MemoryUnitOfWork()) {
            var existing = new Appointment(
                    "apt-1",
                    0,
                    "buyer-1",
                    "merchant-1",
                    "lot-1",
                    FIXED_NOW.plusSeconds(3600),
                    "看货",
                    "REQUESTED",
                    "");
            uow.transact(tx -> {
                tx.save(existing, -1);
                return null;
            });

            var kernel = new StubCommandKernel(uow);
            var rejectingAuthorization = new StubActorAuthorization();
            rejectingAuthorization.rejectMerchantAnyWith = "FORBIDDEN";
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, clock, Settings.local());
            var appointments = new AppointmentCases(kernel, rejectingAuthorization, journal, runtime);

            var ex = assertThrows(
                    BusinessException.class,
                    () -> appointments.appointmentReply(
                            new Actor("intruder-1"),
                            "idem-reply-1",
                            new AppointmentReplyRequestDTO("apt-1", "擅自同意", true)));
            assertEquals("FORBIDDEN", ex.code());
            assertEquals(0, kernel.actionExecutions);
            assertTrue(journal.emittedEvents.isEmpty());
            var unchanged = uow.readOnly(tx -> tx.get(Appointment.class, "apt-1"));
            assertEquals("REQUESTED", unchanged.state());
            assertEquals(0L, unchanged.version());
        }
    }

    @Test
    void authorizationRejectionInActionStopsPersistenceAndEventEmission() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        try (var uow = new MemoryUnitOfWork()) {
            seedClearanceListing(uow);

            var kernel = new StubCommandKernel(uow);
            var disabledAuthorization = new StubActorAuthorization();
            disabledAuthorization.rejectLockActiveUserWith = "ACCOUNT_DISABLED";
            var journal = new StubEventJournal();
            var runtime = new StubCaseRuntime(uow, codec, clock, Settings.local());
            var appointments = new AppointmentCases(kernel, disabledAuthorization, journal, runtime);

            var ex = assertThrows(
                    BusinessException.class,
                    () -> appointments.appointment(
                            new Actor("disabled-buyer"),
                            "idem-disabled-1",
                            new AppointmentCreateRequestDTO("lot-1", FIXED_NOW.plusSeconds(3600), "预约")));
            assertEquals("ACCOUNT_DISABLED", ex.code());
            assertTrue(journal.emittedEvents.isEmpty());
            var savedAppointments = uow.readOnly(tx -> tx.query(Appointment.class, Repository.Query.all()));
            assertTrue(savedAppointments.isEmpty());
        }
    }

    private static void seedClearanceListing(UnitOfWork uow) {
        var disclosure = new Disclosure(
                "NEW_OVERSTOCK",
                "无明显瑕疵",
                2025,
                "广东广州",
                List.of("img-1"),
                "现场清点签收",
                "签收后按清仓条款处理",
                "v1");
        var lot = new ClearanceLot(
                "lot-1",
                0,
                "merchant-1",
                "清仓测试批次",
                "GENERAL",
                "PIECE",
                List.of(new ClearanceLot.AssetLine("SKU-1", "标准箱", 10, "箱")),
                5000L,
                true,
                disclosure,
                Set.of(DeliveryMethod.PICKUP),
                0L,
                FIXED_NOW.plusSeconds(86400),
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null,
                "PUBLISHED",
                "ok",
                FIXED_NOW,
                "stock-1");
        var listing = lot.toListing();
        var merchant = new Merchant(
                "merchant-1",
                0,
                "seller-1",
                "测试清仓商户",
                "qual-1",
                Set.of("GENERAL"),
                Map.of(),
                "ACTIVE",
                "ok",
                "payee-1",
                false,
                SellerType.MERCHANT);
        var stock = new InventoryItem("stock-1", 0, "merchant-1", 10, 0, 0, false);

        uow.transact(tx -> {
            tx.save(lot, -1);
            tx.save(listing, -1);
            tx.save(merchant, -1);
            tx.save(stock, -1);
            return null;
        });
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
        final List<String> lockedUsers = new ArrayList<>();
        String rejectLockActiveUserWith;
        String rejectMerchantAnyWith;

        @Override
        public UserAccount user(ReadRepository tx, Actor actor) {
            return new UserAccount(actor.userId(), 0, actor.userId(), "hash", "", Set.of(), true);
        }

        @Override
        public UserAccount lockActiveUser(Repository tx, Actor actor) {
            if (rejectLockActiveUserWith != null) {
                throw new BusinessException(rejectLockActiveUserWith);
            }
            lockedUsers.add(actor.userId());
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
            return tx.get(Merchant.class, id);
        }

        @Override
        public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            if (rejectMerchantAnyWith != null) {
                throw new BusinessException(rejectMerchantAnyWith);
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
            return new AccessContext(actor.userId(), actor.userId(), false, Set.of(), Set.of(), 0L, Map.of());
        }

        @Override
        public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
            throw new UnsupportedOperationException("not needed in stub");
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
        private final Clock clock;
        private final Settings settings;
        private final CommandValidation validation;
        private final AtomicInteger sequence = new AtomicInteger();

        StubCaseRuntime(MemoryUnitOfWork uow, Codec codec, Clock clock, Settings settings) {
            this.uow = uow;
            this.codec = codec;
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
            throw new UnsupportedOperationException("not needed in stub");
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

    private static final class StubObjectStoragePort implements ObjectStorageAccessPort {
        private final Map<String, byte[]> files = new HashMap<>();

        void put(String key, byte[] content) {
            files.put(key, content);
        }

        @Override
        public String putObject(StorageVisibility visibility, String logicalKey, byte[] content, String contentType) {
            String key = (visibility.isPublic() ? "public/media/" : "private/sensitive/") + logicalKey;
            files.put(key, content);
            return key;
        }

        @Override
        public byte[] getObject(StorageVisibility visibility, String objectKey) {
            return files.get(objectKey);
        }

        @Override
        public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
            files.remove(objectKey);
        }

        @Override
        public PresignedDownloadUrl presignDownload(
                StorageVisibility visibility, String objectKey, java.time.Duration ttl) {
            throw new UnsupportedOperationException();
        }

        @Override
        public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
            throw new UnsupportedOperationException();
        }

        @Override
        public boolean supportsExternalUrlDelivery() {
            return false;
        }

        @Override
        public boolean healthy() {
            return true;
        }
    }
}
