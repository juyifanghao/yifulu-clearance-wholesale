package com.yifulu.market.verification;
import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierApiShipRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.logging.LogRedactor;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.sql.SQLException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class ReceiptRecoveryAuthorizationTest {
    // Abort one private transaction snapshot at commit. Its caller resumes after a second
    // request commits the winning receipt and the test applies any intervening access change.
    static final class ContendedStore extends MemoryUnitOfWork {
        final BusinessException conflict;

        ContendedStore() {
            this(new BusinessException("VERSION_CONFLICT"));
        }

        ContendedStore(BusinessException conflict) {
            this.conflict = conflict;
        }

        final AtomicBoolean rejectCommit = new AtomicBoolean();
        final CountDownLatch rolledBack = new CountDownLatch(1);
        final CountDownLatch resume = new CountDownLatch(1);

        @Override
        public <T> T transact(Function<Repository, T> work) {
            if (!rejectCommit.compareAndSet(true, false))
                return super.transact(work);
            try {
                return super.transact(tx -> {
                    work.apply(tx);
                    throw conflict;
                });
            } catch (BusinessException failure) {
                if (failure != conflict)
                    throw failure;
                rolledBack.countDown();
                await(resume);
                throw failure;
            }
        }

        private static void await(CountDownLatch latch) {
            try {
                assertTrue(latch.await(10, TimeUnit.SECONDS), "Timed out at transaction boundary");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError(e);
            }
        }

        <T> void verify(Callable<T> contender, Callable<T> winner, Runnable afterWinner, String expectedError)
                throws Exception {
            var executor = Executors.newSingleThreadExecutor();
            try {
                rejectCommit.set(true);
                var pending = executor.submit(contender);
                await(rolledBack);
                var committed = winner.call();
                afterWinner.run();
                resume.countDown();
                if (expectedError == null) {
                    assertEquals(committed, pending.get(10, TimeUnit.SECONDS));
                } else {
                    var failure = assertThrows(ExecutionException.class, () -> pending.get(10, TimeUnit.SECONDS));
                    assertEquals(expectedError, assertInstanceOf(BusinessException.class, failure.getCause()).code());
                }
            } finally {
                resume.countDown();
                executor.shutdownNow();
                assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
            }
        }
    }

    enum UserChange {
        KEEP, REVOKE, DISABLE, DIFFERENT_PAYLOAD
    }

    @ParameterizedTest
    @EnumSource(UserChange.class)
    void commandRecoveryUsesCurrentAccountAndPermission(UserChange change) throws Exception {
        verifyCommandRecovery(change, new ContendedStore());
    }

    @ParameterizedTest
    @EnumSource(UserChange.class)
    void lockTimeoutRecoveryUsesCurrentAccountPermissionAndFingerprint(UserChange change) throws Exception {
        verifyCommandRecovery(change,
                new ContendedStore(new DatabaseRetryableConflict(new SQLException("timeout", "40001", 1205))));
    }

    @ParameterizedTest
    @EnumSource(value = UserChange.class, names = {"REVOKE", "DIFFERENT_PAYLOAD"})
    void rejectedReceiptLogsOriginalTimeoutAndReturnsBusinessCode(UserChange change) throws Exception {
        var conflict = new DatabaseRetryableConflict(new SQLException("private-driver-example", "40001", 1205));
        conflict.addSuppressed(new SQLException("private-cleanup-example", "08006"));
        conflict.recordTransactionExit(1, 1);
        var db = new ContendedStore(conflict);
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var messages = new ArrayList<String>();
            var support = new CaseSupport(db, f.json, f.s.security, f.time, f.s.settings,
                    capturingJsonLog(f.time, f.json, messages));
            var api = MockMvcApiDriver.builder(f).withCaseSupport(support).build();
            var user = f.identity.register("receipt_http", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(actor.userId(), Set.of("FINANCE")));
            String key = f.key();
            var payload = new ReconcileRequestDTO(f.merchant.id(), "private-statement", List.of());
            var winner = change == UserChange.REVOKE
                    ? payload
                    : new ReconcileRequestDTO(f.merchant.id(), "other-statement", List.of());
            String code = change == UserChange.REVOKE ? "FORBIDDEN" : "IDEMPOTENCY_CONFLICT";
            int status = change == UserChange.REVOKE ? 403 : 409;
            var headers = Map.of("authorization", "Bearer " + user.token(), "idempotency-key", key, "x-request-id",
                    "receipt-http");
            String bodyJson = f.json.encode(payload);
            db.verify(() -> {
                var response = api.post("/api/commands/finance.reconcile", headers, bodyJson);
                assertEquals(status, response.status());
                assertEquals(
                        Map.of("requestId", "receipt-http", "code", code, "message", code, "txOutcome", "UNKNOWN"),
                        f.json.parse(response.bodyText()));
                return null;
            }, () -> {
                f.reconciliation.reconcile(actor, key, winner);
                return null;
            }, () -> {
                if (change == UserChange.REVOKE)
                    f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(actor.userId(), Set.of()));
            }, null);
            assertEquals(1, messages.size());
            var log = messages.get(0);
            var event = (Map<?, ?>) f.json.parse(log);
            assertEquals("http.business_rejected", event.get("event"));
            assertEquals("WARN", event.get("level"));
            assertEquals(code, event.get("code"));
            assertEquals(status, ((Number) event.get("status")).intValue());
            assertEquals("40001", event.get("dbSqlState"));
            assertEquals(1205, ((Number) event.get("dbVendorCode")).intValue());
            assertEquals(1, ((Number) event.get("dbAttempts")).intValue());
            assertEquals(1, ((Number) event.get("dbCleanupFailures")).intValue());
            assertFalse(event.containsKey("exception"));
            for (String privateValue : List.of("private-driver-example", "private-cleanup-example", "private-statement",
                    key, user.token()))
                assertFalse(log.contains(privateValue));
        }
    }

    private static DiagnosticLogPort capturingJsonLog(
            java.time.Clock clock, com.yifulu.market.types.Codec json, List<String> sink) {
        Set<String> reserved = Set.of(
                "timestamp", "level", "event", "exception", "errormessage", "sqlstate", "sqlerrorcode", "stacktrace");
        return new DiagnosticLogPort() {
            @Override
            public void info(String event, Map<String, Object> fields) {
                emit("INFO", event, fields, null);
            }

            @Override
            public void warn(String event, Map<String, Object> fields, Throwable error) {
                emit("WARN", event, fields, error);
            }

            @Override
            public void error(String event, Map<String, Object> fields, Throwable error) {
                emit("ERROR", event, fields, error);
            }

            private void emit(String level, String event, Map<String, Object> fields, Throwable error) {
                var root = new LinkedHashMap<String, Object>();
                root.put("timestamp", clock.instant().toString());
                root.put("level", level);
                root.put("event", event == null ? "unknown" : event);
                if (fields != null && !fields.isEmpty()) {
                    LogRedactor.sanitizeFields(fields).forEach((k, v) -> {
                        String outKey = reserved.contains(k.toLowerCase(Locale.ROOT)) ? "field_" + k : k;
                        root.put(outKey, v);
                    });
                }
                if (error != null) {
                    Throwable safe = LogRedactor.sanitizeThrowable(error);
                    root.put("exception", error.getClass().getName());
                    if (safe != null && safe.getMessage() != null && !safe.getMessage().isBlank()) {
                        root.put("errorMessage", safe.getMessage());
                    }
                    SQLException sql = LogRedactor.findSqlException(error);
                    if (sql != null) {
                        if (sql.getSQLState() != null) {
                            root.put("sqlState", sql.getSQLState());
                        }
                        root.put("sqlErrorCode", sql.getErrorCode());
                    }
                }
                sink.add(json.encode(root));
            }
        };
    }

    private void verifyCommandRecovery(UserChange change, ContendedStore db) throws Exception {
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var user = f.identity.register("receipt_finance", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(actor.userId(), Set.of("FINANCE")));
            var payload = new ReconcileRequestDTO(f.merchant.id(), "statement-01", List.of());
            var winningPayload = change == UserChange.DIFFERENT_PAYLOAD
                    ? new ReconcileRequestDTO(f.merchant.id(), "statement-02", List.of())
                    : payload;
            var key = f.key();
            db.verify(() -> f.reconciliation.reconcile(actor, key, payload),
                    () -> f.reconciliation.reconcile(actor, key, winningPayload), () -> {
                        if (change == UserChange.REVOKE)
                            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(actor.userId(), Set.of()));
                        if (change == UserChange.DISABLE)
                            f.identity.changeStatus(ADMIN, f.key(),
                                    new UserStatusChangeRequestDTO(actor.userId(), false, "fixture"));
                    }, switch (change) {
                        case KEEP -> null;
                        case REVOKE -> "FORBIDDEN";
                        case DISABLE -> "ACCOUNT_DISABLED";
                        case DIFFERENT_PAYLOAD -> "IDEMPOTENCY_CONFLICT";
                    });
            assertEquals(1, f.count(Reconciliation.class));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void arbitrationRecoveryChecksTheWinningReviewRoleAfterTheDisputeEnds(boolean revoke) throws Exception {
        var db = new ContendedStore();
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var arbitrator = new Actor(f.identity.register("receipt_arbitrator", "ContractPass#1234").userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(arbitrator.userId(), Set.of("SUPPORT")));
            var order = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            f.after.review(SELLER, f.key(),
                    new AfterSalesReviewRequestDTO(after.id(), false, "fixture rejection"));
            f.after.dispute(BUYER, f.key(), new AfterSalesDisputeRequestDTO(after.id(), "fixture dispute"));
            var key = f.key();
            var review = new AfterSalesReviewRequestDTO(after.id(), true, "fixture arbitration");
            Callable<AfterSalesCase> sameRequest = () -> f.after.review(arbitrator,
                    key, review);
            db.verify(sameRequest, sameRequest, () -> {
                if (revoke)
                    f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(arbitrator.userId(), Set.of()));
            }, revoke ? "FORBIDDEN" : null);
            assertEquals("APPROVED",
                    f.get(AfterSalesCase.class, after.id()).state());
            var changed = new AfterSalesReviewRequestDTO("unrelated-case", true, "different reason");
            long receipts = f.count(CommandReceipt.class);
            long audit = f.count(AuditEntry.class);
            if (revoke) {
                reject("FORBIDDEN", () -> f.after.review(arbitrator, key, review));
                reject("FORBIDDEN", () -> f.after.review(arbitrator, key, changed));
            } else {
                assertEquals(f.get(AfterSalesCase.class, after.id()), sameRequest.call());
                reject("IDEMPOTENCY_CONFLICT", () -> f.after.review(arbitrator, key, changed));
            }
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audit, f.count(AuditEntry.class));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void reviewReceiptWrittenBeforeTimelinesStillRequiresItsOriginalReviewRole(boolean arbitration) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            if (arbitration) {
                f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), false, "rejected"));
                f.after.dispute(BUYER, f.key(), new AfterSalesDisputeRequestDTO(after.id(), "disputed"));
            }
            var reviewer = arbitration ? SUPPORT : SELLER;
            var review = new AfterSalesReviewRequestDTO(after.id(), true, "approved");
            String key = f.key();
            var decision = f.after.review(reviewer, key, review);
            // The stored pre-timeline JSON has the decision version and no timeline member.
            var receiptId = f.s.security.hash(reviewer.userId() + "\nReviewAfterSales\n" + key);
            f.db.transact(tx -> {
                var receipt = tx.get(CommandReceipt.class, receiptId);
                var snapshot = (Map<?, ?>) f.json.parse(receipt.resultJson());
                assertNotNull(snapshot.remove("timeline"));
                tx.save(new CommandReceipt(receipt.id(), receipt.version() + 1, receipt.ownerId(), receipt.command(),
                        receipt.fingerprint(), receipt.resultType(), f.json.encode(snapshot), receipt.createdAt()),
                        receipt.version());
                return null;
            });
            var replay = f.after.review(reviewer, key, review);
            assertEquals(decision.id(), replay.id());
            assertEquals(decision.version(), replay.version());
            assertEquals(decision.state(), replay.state());
            assertTrue(replay.timeline().isEmpty());
            if (arbitration) {
                f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(reviewer.userId(), Set.of()));
                f.merchantCases.member(SELLER, f.key(),
                        new MemberChangeRequestDTO(f.merchant.id(), reviewer.userId(), Set.of("AFTERSALES")));
                reject("FORBIDDEN", () -> f.after.review(reviewer, key, review));
            }
        }
    }

    @Test
    void committedBindingRemainsReadableWhenTargetIsDisabled() throws Exception {
        var db = new ContendedStore();
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var bind = new RoleBindingChangeRequestDTO(OTHER.userId(), Role.REVIEWER.code(), "PLATFORM", "", true);
            String key = f.key();
            Callable<UserRoleBinding> request = () -> f.authorization.bind(ADMIN, key, bind);
            var committed = new AtomicReference<UserRoleBinding>();
            db.verify(request, () -> {
                var binding = request.call();
                committed.set(binding);
                return binding;
            }, () -> f.identity.changeStatus(ADMIN, f.key(),
                    new UserStatusChangeRequestDTO(OTHER.userId(), false, "fixture")), null);
            long receipts = f.count(CommandReceipt.class);
            long audit = f.count(AuditEntry.class);
            assertEquals(committed.get(), request.call());
            reject("TARGET_ACCOUNT_DISABLED", () -> f.authorization.bind(ADMIN, f.key(), bind));
            reject("FORBIDDEN", () -> f.authorization.bind(SELLER, key, bind));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audit, f.count(AuditEntry.class));
        }
    }

    @Test
    void bindingReplayChecksCommittedMerchantEvenWhenActorManagesRequestedMerchant() {
        try (var f = new MarketTestWorld()) {
            var other = f.merchantCases.apply(OTHER, f.key(), new MerchantApplyRequestDTO("second merchant",
                    f.proof(OTHER, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(other.id(), true, "fixture", "second-payee"));
            f.authorization.bind(ADMIN, f.key(),
                    new RoleBindingChangeRequestDTO(OTHER.userId(), Role.ADMIN.code(), "PLATFORM", "", true));
            var bind = new RoleBindingChangeRequestDTO(BUYER.userId(), Role.SUPPORT.code(), "PLATFORM", "", true);
            var changed = new RoleBindingChangeRequestDTO(BUYER.userId(), Role.FULFILLMENT.code(), "MERCHANT",
                    other.id(), true);
            String key = f.key();
            f.authorization.bind(OTHER, key, bind);
            reject("IDEMPOTENCY_CONFLICT", () -> f.authorization.bind(OTHER, key, changed));
            f.authorization.bind(ADMIN, f.key(),
                    new RoleBindingChangeRequestDTO(OTHER.userId(), Role.ADMIN.code(), "PLATFORM", "", false));
            long receipts = f.count(CommandReceipt.class);
            long audit = f.count(AuditEntry.class);
            reject("FORBIDDEN", () -> f.authorization.bind(OTHER, key, changed));
            reject("FORBIDDEN", () -> f.authorization.bind(OTHER, key, bind));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audit, f.count(AuditEntry.class));
            assertEquals(other.id(), f.authorization.bind(OTHER, f.key(), changed).scopeId());
        }
    }

    @Test
    void supplierFailureWithoutCommittedReceiptPreservesOriginalError() {
        var beforeRecovery = new AtomicReference<Runnable>();
        var db = new MemoryUnitOfWork() {
            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                var change = beforeRecovery.getAndSet(null);
                if (change != null)
                    change.run();
                return super.readOnly(work);
            }
        };
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreateRequestDTO(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            String key = f.suppliers.rotateApiKey(SELLER, supplier.id()).apiKey();
            beforeRecovery.set(() -> f.suppliers.setState(SELLER, f.key(),
                    new SupplierStateChangeRequestDTO(supplier.id(), "DISABLED", "fixture")));
            var request = new SupplierApiShipRequestDTO("absent-dispatch", "package", Map.of(), "fixture", "JD",
                    "JD1");
            reject("NOT_FOUND", () -> f.fulfill.supplierApiShip(supplier.id(), key, request));
            assertNull(beforeRecovery.get());
            assertEquals(0, f.count(Shipment.class));
            reject("SUPPLIER_DISABLED", () -> f.fulfill.supplierApiShip(supplier.id(), key, request));
        }
    }

    private static FulfillmentDispatch paidSupplierDispatch(MarketTestWorld f, String supplierId) {
        var image = f.proof(SELLER, "PRODUCT");
        var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(f.merchant.id(),
                "spu", "sku", "fixture product", "GENERAL", "unit", 1, 1, List.of(new WholesaleOffer.Tier(1, 100)),
                "", Set.of(DeliveryMethod.SHIP), 0, "fixture", List.of(image.id()), 5, Map.of(),
                "SUPPLIER_DROPSHIP", supplierId, "supplier-sku", 20L));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "fixture"));
        var order = f.order(offer.id(), 2);
        f.paid(order);
        return (FulfillmentDispatch) f.query.list(SELLER, "dispatches", "merchant", f.merchant.id(),
                supplierId, null, null).items().get(0);
    }

    @Test
    void erpShipmentReplaysOriginalShipmentAfterConflictAndRejectsForeignDispatch() throws Exception {
        var db = new ContendedStore();
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreateRequestDTO(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            String key = f.suppliers.rotateApiKey(SELLER, supplier.id()).apiKey();
            var dispatch = paidSupplierDispatch(f, supplier.id());
            var line = dispatch.lines().get(0);
            var request = new SupplierApiShipRequestDTO(dispatch.id(), "legacy-package", Map.of(line.lineId(), 1),
                    "fixture", "JD", "JD12345");
            Callable<Shipment> retry = () -> f.fulfill.supplierApiShip(supplier.id(), key, request);
            var first = new AtomicReference<Shipment>();
            db.verify(retry, () -> {
                first.set(retry.call());
                return first.get();
            }, () -> assertEquals(dispatch.id(), first.get().dispatchId()), null);

            long receipts = f.count(CommandReceipt.class);
            long audit = f.count(AuditEntry.class);
            assertEquals(first.get(), retry.call());
            var changedTracking = new SupplierApiShipRequestDTO(dispatch.id(), request.externalShipmentNo(),
                    request.quantities(), request.carrier(), request.carrierCode(), "JD12346");
            reject("IDEMPOTENCY_CONFLICT", () -> f.fulfill.supplierApiShip(supplier.id(), key, changedTracking));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audit, f.count(AuditEntry.class));
            var otherOrder = f.order(line.listingId(), 1);
            f.paid(otherOrder);
            String otherDispatch = f.db.readOnly(tx -> tx.findDispatchIdByOrderAndSupplier(
                    otherOrder.id(), supplier.id()).orElseThrow());
            var wrongOrder = new SupplierApiShipRequestDTO(otherDispatch, request.externalShipmentNo(),
                    request.quantities(), request.carrier(), request.carrierCode(), request.trackingNo());
            reject("IDEMPOTENCY_CONFLICT", () -> f.fulfill.supplierApiShip(supplier.id(), key, wrongOrder));
            assertEquals(1, f.count(Shipment.class));
            assertEquals(dispatch.version() + 1, f.get(FulfillmentDispatch.class, dispatch.id()).version());
        }
    }

    enum SupplierChange {
        KEEP, ROTATE_KEY, DISABLE, DIFFERENT_PAYLOAD, ROTATE_KEY_AND_DIFFERENT_PAYLOAD
    }

    @ParameterizedTest
    @EnumSource(SupplierChange.class)
    void shipmentRecoveryUsesCurrentSupplierAndCredential(SupplierChange change) throws Exception {
        var db = new ContendedStore();
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreateRequestDTO(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            var key = f.suppliers.rotateApiKey(SELLER, supplier.id()).apiKey();
            var dispatch = paidSupplierDispatch(f, supplier.id());
            var quantities = Map.of(dispatch.lines().get(0).lineId(), 1);
            var request = new SupplierApiShipRequestDTO(dispatch.id(), "package-01", quantities, "fixture", "JD",
                    "JD12345");
            var winningRequest = change == SupplierChange.DIFFERENT_PAYLOAD
                    || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD
                            ? new SupplierApiShipRequestDTO(dispatch.id(), "package-01", quantities, "fixture",
                                    "JD",
                                    "JD12346")
                            : request;
            db.verify(() -> f.fulfill.supplierApiShip(supplier.id(), key, request),
                    () -> f.fulfill.supplierApiShip(supplier.id(), key, winningRequest), () -> {
                        if (change == SupplierChange.ROTATE_KEY
                                || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD)
                            f.suppliers.rotateApiKey(SELLER, supplier.id());
                        if (change == SupplierChange.DISABLE)
                            f.suppliers.setState(SELLER, f.key(),
                                    new SupplierStateChangeRequestDTO(supplier.id(), "DISABLED", "fixture"));
                    }, switch (change) {
                        case KEEP -> null;
                        case ROTATE_KEY, ROTATE_KEY_AND_DIFFERENT_PAYLOAD -> "UNAUTHORIZED";
                        case DISABLE -> "SUPPLIER_DISABLED";
                        case DIFFERENT_PAYLOAD -> "IDEMPOTENCY_CONFLICT";
                    });
            assertEquals(1, f.count(Shipment.class));
            assertEquals(quantities, f.get(FulfillmentDispatch.class, dispatch.id()).shipped());
        }
    }

    @ParameterizedTest
    @EnumSource(SupplierChange.class)
    void supplierApiHttpRoutePreservesAuthDisableCrossSupplierAndRecoveryEquivalence(SupplierChange change)
            throws Exception {
        var db = new ContendedStore();
        try (var f = new MarketTestWorld(db, Settings.local())) {
            var api = MockMvcApiDriver.of(f);
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "http supplier", "", "", ""));
            var otherSupplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "other supplier", "", "", ""));
            var key = f.suppliers.rotateApiKey(SELLER, supplier.id()).apiKey();
            var otherKey = f.suppliers.rotateApiKey(SELLER, otherSupplier.id()).apiKey();
            var dispatch = paidSupplierDispatch(f, supplier.id());
            var quantities = Map.of(dispatch.lines().get(0).lineId(), 1);
            var payload = new SupplierApiShipRequestDTO(dispatch.id(), "http-pkg-01", quantities, "JD", "JD",
                    "JD88888");
            var winningPayload = change == SupplierChange.DIFFERENT_PAYLOAD
                    || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD
                            ? new SupplierApiShipRequestDTO(dispatch.id(), "http-pkg-01", quantities, "JD", "JD",
                                    "JD99999")
                            : payload;

            // Cross-supplier attempt before and after must fail closed with 404 NOT_FOUND
            var crossHeaders = Map.of("x-supplier-id", otherSupplier.id(), "x-supplier-key", otherKey);
            String payloadJson = f.json.encode(payload);
            String winningPayloadJson = f.json.encode(winningPayload);
            assertEquals(404, api.post("/api/supplier-api/shipments", crossHeaders, payloadJson).status());

            var supHeaders = Map.of("x-supplier-id", supplier.id(), "x-supplier-key", key, "x-request-id",
                    "sup-http-eq");

            int expectedStatus = switch (change) {
                case KEEP -> 200;
                case ROTATE_KEY, ROTATE_KEY_AND_DIFFERENT_PAYLOAD -> 401;
                case DISABLE -> 403;
                case DIFFERENT_PAYLOAD -> 409;
            };
            String expectedCode = switch (change) {
                case KEEP -> null;
                case ROTATE_KEY, ROTATE_KEY_AND_DIFFERENT_PAYLOAD -> "UNAUTHORIZED";
                case DISABLE -> "SUPPLIER_DISABLED";
                case DIFFERENT_PAYLOAD -> "IDEMPOTENCY_CONFLICT";
            };

            db.verify(() -> {
                var resp = api.post("/api/supplier-api/shipments", supHeaders, payloadJson);
                assertEquals(expectedStatus, resp.status());
                var body = resp.jsonMap(f.json);
                if (expectedCode == null) {
                    return body.get("data");
                }
                assertEquals(expectedCode, body.get("code"));
                return null;
            }, () -> {
                var resp = api.post("/api/supplier-api/shipments", supHeaders, winningPayloadJson);
                assertEquals(200, resp.status());
                var body = resp.jsonMap(f.json);
                return expectedCode == null ? body.get("data") : null;
            }, () -> {
                if (change == SupplierChange.ROTATE_KEY || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD)
                    f.suppliers.rotateApiKey(SELLER, supplier.id());
                if (change == SupplierChange.DISABLE)
                    f.suppliers.setState(SELLER, f.key(),
                            new SupplierStateChangeRequestDTO(supplier.id(), "DISABLED", "fixture"));
            }, null);

            assertEquals(404, api.post("/api/supplier-api/shipments", crossHeaders, payloadJson).status());
            assertEquals(1, f.count(Shipment.class));
        }
    }
}
