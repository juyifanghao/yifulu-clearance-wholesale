package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.operations.model.aggregate.Records.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.Records.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Records.Reconciliation;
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
import static com.yifulu.market.verification.CoreVerification.*;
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
        try (var f = new Fixture(db, Settings.local())) {
            var messages = new ArrayList<String>();
            var support = new CaseSupport(db, f.json, f.s.security, f.time, f.s.settings,
                    new StructuredJsonLogger(f.time, messages::add));
            var router = new ApiRouter(support, f.identity, f.fulfill, f.evidenceCases, f.query, f.jobs, f.commands);
            var user = f.identity.register("receipt_http", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(actor.userId(), Set.of("FINANCE")));
            String key = f.key();
            var payload = new ScalarRequests.Reconcile(f.merchant.id(), "private-statement", List.of());
            var winner = change == UserChange.REVOKE
                    ? payload
                    : new ScalarRequests.Reconcile(f.merchant.id(), "other-statement", List.of());
            String code = change == UserChange.REVOKE ? "FORBIDDEN" : "IDEMPOTENCY_CONFLICT";
            int status = change == UserChange.REVOKE ? 403 : 409;
            var request = new Request("POST", "/api/commands/finance.reconcile", Map.of(),
                    Map.of("authorization", "Bearer " + user.token(), "idempotency-key", key, "x-request-id",
                            "receipt-http"),
                    f.json.encode(payload), "local");
            db.verify(() -> {
                var response = router.handle(request);
                assertEquals(status, response.status());
                assertEquals(
                        Map.of("requestId", "receipt-http", "code", code, "message", code, "txOutcome", "UNKNOWN"),
                        f.json.parse(new String(response.body(), StandardCharsets.UTF_8)));
                return null;
            }, () -> {
                f.reconciliation.reconcile(actor, key, winner);
                return null;
            }, () -> {
                if (change == UserChange.REVOKE)
                    f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(actor.userId(), Set.of()));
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

    private void verifyCommandRecovery(UserChange change, ContendedStore db) throws Exception {
        try (var f = new Fixture(db, Settings.local())) {
            var user = f.identity.register("receipt_finance", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(actor.userId(), Set.of("FINANCE")));
            var payload = new ScalarRequests.Reconcile(f.merchant.id(), "statement-01", List.of());
            var winningPayload = change == UserChange.DIFFERENT_PAYLOAD
                    ? new ScalarRequests.Reconcile(f.merchant.id(), "statement-02", List.of())
                    : payload;
            var key = f.key();
            db.verify(() -> f.reconciliation.reconcile(actor, key, payload),
                    () -> f.reconciliation.reconcile(actor, key, winningPayload), () -> {
                        if (change == UserChange.REVOKE)
                            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(actor.userId(), Set.of()));
                        if (change == UserChange.DISABLE)
                            f.identity.changeStatus(ADMIN, f.key(),
                                    new ScalarRequests.UserStatusChange(actor.userId(), false, "fixture"));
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
        try (var f = new Fixture(db, Settings.local())) {
            var arbitrator = new Actor(f.identity.register("receipt_arbitrator", "ContractPass#1234").userId());
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(arbitrator.userId(), Set.of("SUPPORT")));
            var order = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            f.after.review(SELLER, f.key(),
                    new ScalarRequests.AfterSalesReview(after.id(), false, "fixture rejection"));
            f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(after.id(), "fixture dispute"));
            var key = f.key();
            var review = new ScalarRequests.AfterSalesReview(after.id(), true, "fixture arbitration");
            Callable<AfterSalesCase> sameRequest = () -> f.after.review(arbitrator,
                    key, review);
            db.verify(sameRequest, sameRequest, () -> {
                if (revoke)
                    f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(arbitrator.userId(), Set.of()));
            }, revoke ? "FORBIDDEN" : null);
            assertEquals("APPROVED",
                    f.get(AfterSalesCase.class, after.id()).state());
            var changed = new ScalarRequests.AfterSalesReview("unrelated-case", true, "different reason");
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
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            if (arbitration) {
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(after.id(), false, "rejected"));
                f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(after.id(), "disputed"));
            }
            var reviewer = arbitration ? SUPPORT : SELLER;
            var review = new ScalarRequests.AfterSalesReview(after.id(), true, "approved");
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
                f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(reviewer.userId(), Set.of()));
                f.merchantCases.member(SELLER, f.key(),
                        new ScalarRequests.MemberChange(f.merchant.id(), reviewer.userId(), Set.of("AFTERSALES")));
                reject("FORBIDDEN", () -> f.after.review(reviewer, key, review));
            }
        }
    }

    @Test
    void committedBindingRemainsReadableWhenTargetIsDisabled() throws Exception {
        var db = new ContendedStore();
        try (var f = new Fixture(db, Settings.local())) {
            var role = f.authorization.create(ADMIN, f.key(),
                    new ScalarRequests.RoleCreate("PLATFORM", "", "RECEIPT_TEST",
                            "binding", Set.of("platform.catalog.manage")));
            var bind = new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "PLATFORM", "", true);
            String key = f.key();
            Callable<RoleBinding> request = () -> f.authorization.bind(ADMIN, key, bind);
            var committed = new AtomicReference<RoleBinding>();
            db.verify(request, () -> {
                var binding = request.call();
                committed.set(binding);
                return binding;
            }, () -> f.identity.changeStatus(ADMIN, f.key(),
                    new ScalarRequests.UserStatusChange(OTHER.userId(), false, "fixture")), null);
            long receipts = f.count(CommandReceipt.class);
            long audit = f.count(AuditEntry.class);
            assertEquals(committed.get(), request.call());
            reject("ACCOUNT_DISABLED", () -> f.authorization.bind(ADMIN, f.key(), bind));
            reject("FORBIDDEN", () -> f.authorization.bind(SELLER, key, bind));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audit, f.count(AuditEntry.class));
        }
    }

    @Test
    void bindingReplayChecksCommittedMerchantEvenWhenActorManagesRequestedMerchant() {
        try (var f = new Fixture()) {
            var original = f.merchant.id();
            var other = f.merchantCases.apply(OTHER, f.key(), new ScalarRequests.MerchantApply("second merchant",
                    f.proof(OTHER, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(other.id(), true, "fixture", "second-payee"));
            var role = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("MERCHANT", original,
                    "STAFF_MANAGER", "manage staff", Set.of("merchant.staff.manage")));
            var secondRole = f.authorization.create(OTHER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", other.id(),
                            "STAFF_MANAGER", "manage staff", Set.of("merchant.staff.manage")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT", original, true));
            var bind = new ScalarRequests.RoleBindingChange(BUYER.userId(), role.id(), "MERCHANT", original, true);
            var changed = new ScalarRequests.RoleBindingChange(BUYER.userId(), secondRole.id(), "MERCHANT", other.id(),
                    true);
            String key = f.key();
            f.authorization.bind(OTHER, key, bind);
            reject("IDEMPOTENCY_CONFLICT", () -> f.authorization.bind(OTHER, key, changed));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT", original, false));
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
        try (var f = new Fixture(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new ScalarRequests.SupplierCreate(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            String key = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
            beforeRecovery.set(() -> f.suppliers.setState(SELLER, f.key(),
                    new ScalarRequests.SupplierStateChange(supplier.id(), "DISABLED", "fixture")));
            var request = new ScalarRequests.SupplierApiShip("absent-dispatch", "package", Map.of(), "fixture", "JD",
                    "JD1");
            reject("NOT_FOUND", () -> f.fulfill.supplierApiShip(supplier.id(), key, request));
            assertNull(beforeRecovery.get());
            assertEquals(0, f.count(Shipment.class));
            reject("SUPPLIER_DISABLED", () -> f.fulfill.supplierApiShip(supplier.id(), key, request));
        }
    }

    private static FulfillmentDispatch paidSupplierDispatch(Fixture f, String supplierId) {
        var image = f.proof(SELLER, "PRODUCT");
        var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(f.merchant.id(),
                "spu", "sku", "fixture product", "GENERAL", "unit", 1, 1, List.of(new WholesaleOffer.Tier(1, 100)),
                "", Set.of(DeliveryMethod.SHIP), 0, "fixture", List.of(image.id()), 5, Map.of(),
                "SUPPLIER_DROPSHIP", supplierId, "supplier-sku", 20L));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ScalarRequests.ListingReview(offer.id(), offer.version(), true, "fixture"));
        var order = f.order(offer.id(), 2);
        f.paid(order);
        return (FulfillmentDispatch) f.query.list(SELLER, "dispatches", "merchant", f.merchant.id(),
                supplierId, null, null).items().get(0);
    }

    @Test
    void missingDispatchClaimReplaysOriginalErpShipmentAfterConflictAndOnRetry() throws Exception {
        var db = new ContendedStore();
        try (var f = new Fixture(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new ScalarRequests.SupplierCreate(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            String key = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
            var dispatch = paidSupplierDispatch(f, supplier.id());
            f.db.transact(tx -> {
                tx.releaseClaim("orderSupplierDispatch", dispatch.orderId() + ":" + supplier.id(), dispatch.id());
                return null;
            });
            var line = dispatch.lines().get(0);
            var request = new ScalarRequests.SupplierApiShip(dispatch.id(), "legacy-package", Map.of(line.lineId(), 1),
                    "fixture", "JD", "JD12345");
            Callable<Shipment> retry = () -> f.fulfill.supplierApiShip(supplier.id(), key, request);
            var first = new AtomicReference<Shipment>();
            db.verify(retry, () -> {
                first.set(retry.call());
                return first.get();
            }, () -> assertEquals("", first.get().dispatchId()), null);

            long receipts = f.count(CommandReceipt.class);
            long audit = f.count(AuditEntry.class);
            assertEquals(first.get(), retry.call());
            var changedTracking = new ScalarRequests.SupplierApiShip(dispatch.id(), request.externalShipmentNo(),
                    request.quantities(), request.carrier(), request.carrierCode(), "JD12346");
            reject("IDEMPOTENCY_CONFLICT", () -> f.fulfill.supplierApiShip(supplier.id(), key, changedTracking));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audit, f.count(AuditEntry.class));
            var otherOrder = f.order(line.listingId(), 1);
            f.paid(otherOrder);
            String otherDispatch = f.db.readOnly(tx -> tx.claimOwner("orderSupplierDispatch",
                    otherOrder.id() + ":" + supplier.id()).orElseThrow());
            var wrongOrder = new ScalarRequests.SupplierApiShip(otherDispatch, request.externalShipmentNo(),
                    request.quantities(), request.carrier(), request.carrierCode(), request.trackingNo());
            reject("NOT_FOUND", () -> f.fulfill.supplierApiShip(supplier.id(), key, wrongOrder));
            assertEquals(1, f.count(Shipment.class));
            assertEquals(dispatch, f.get(FulfillmentDispatch.class, dispatch.id()));
        }
    }

    enum SupplierChange {
        KEEP, ROTATE_KEY, DISABLE, DIFFERENT_PAYLOAD, ROTATE_KEY_AND_DIFFERENT_PAYLOAD
    }

    @ParameterizedTest
    @EnumSource(SupplierChange.class)
    void shipmentRecoveryUsesCurrentSupplierAndCredential(SupplierChange change) throws Exception {
        var db = new ContendedStore();
        try (var f = new Fixture(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new ScalarRequests.SupplierCreate(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            var key = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
            var dispatch = paidSupplierDispatch(f, supplier.id());
            var quantities = Map.of(dispatch.lines().get(0).lineId(), 1);
            var request = new ScalarRequests.SupplierApiShip(dispatch.id(), "package-01", quantities, "fixture", "JD",
                    "JD12345");
            var winningRequest = change == SupplierChange.DIFFERENT_PAYLOAD
                    || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD
                            ? new ScalarRequests.SupplierApiShip(dispatch.id(), "package-01", quantities, "fixture",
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
                                    new ScalarRequests.SupplierStateChange(supplier.id(), "DISABLED", "fixture"));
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
        try (var f = new Fixture(db, Settings.local())) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "http supplier", "", "", ""));
            var otherSupplier = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "other supplier", "", "", ""));
            var key = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
            var otherKey = (String) f.suppliers.rotateApiKey(SELLER, otherSupplier.id()).get("apiKey");
            var dispatch = paidSupplierDispatch(f, supplier.id());
            var quantities = Map.of(dispatch.lines().get(0).lineId(), 1);
            var payload = new ScalarRequests.SupplierApiShip(dispatch.id(), "http-pkg-01", quantities, "JD", "JD",
                    "JD88888");
            var winningPayload = change == SupplierChange.DIFFERENT_PAYLOAD
                    || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD
                            ? new ScalarRequests.SupplierApiShip(dispatch.id(), "http-pkg-01", quantities, "JD", "JD",
                                    "JD99999")
                            : payload;

            // Cross-supplier attempt before and after must fail closed with 404 NOT_FOUND
            var crossReq = new Request("POST", "/api/supplier-api/shipments", Map.of(),
                    Map.of("x-supplier-id", otherSupplier.id(), "x-supplier-key", otherKey),
                    f.json.encode(payload), "local");
            assertEquals(404, router.handle(crossReq).status());

            var httpReq = new Request("POST", "/api/supplier-api/shipments", Map.of(),
                    Map.of("x-supplier-id", supplier.id(), "x-supplier-key", key, "x-request-id", "sup-http-eq"),
                    f.json.encode(payload), "local");
            var winHttpReq = new Request("POST", "/api/supplier-api/shipments", Map.of(),
                    Map.of("x-supplier-id", supplier.id(), "x-supplier-key", key, "x-request-id", "sup-http-eq"),
                    f.json.encode(winningPayload), "local");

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
                var resp = router.handle(httpReq);
                assertEquals(expectedStatus, resp.status());
                var body = (Map<?, ?>) f.json.parse(new String(resp.body(), StandardCharsets.UTF_8));
                if (expectedCode == null) {
                    return body.get("data");
                }
                assertEquals(expectedCode, body.get("code"));
                return null;
            }, () -> {
                var resp = router.handle(winHttpReq);
                assertEquals(200, resp.status());
                var body = (Map<?, ?>) f.json.parse(new String(resp.body(), StandardCharsets.UTF_8));
                return expectedCode == null ? body.get("data") : null;
            }, () -> {
                if (change == SupplierChange.ROTATE_KEY || change == SupplierChange.ROTATE_KEY_AND_DIFFERENT_PAYLOAD)
                    f.suppliers.rotateApiKey(SELLER, supplier.id());
                if (change == SupplierChange.DISABLE)
                    f.suppliers.setState(SELLER, f.key(),
                            new ScalarRequests.SupplierStateChange(supplier.id(), "DISABLED", "fixture"));
            }, null);

            assertEquals(404, router.handle(crossReq).status());
            assertEquals(1, f.count(Shipment.class));
        }
    }
}
