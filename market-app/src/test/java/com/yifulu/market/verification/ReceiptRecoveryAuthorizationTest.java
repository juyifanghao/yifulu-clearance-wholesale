package com.yifulu.market.verification;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.aftersales.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.Shipment;
import com.yifulu.market.domain.operations.Records.Reconciliation;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class ReceiptRecoveryAuthorizationTest {
    // Abort one private transaction snapshot at commit. Its caller resumes after a second
    // request commits the winning receipt and the test applies any intervening access change.
    static final class ContendedStore extends MemoryUnitOfWork {
        final AtomicBoolean rejectCommit = new AtomicBoolean();
        final CountDownLatch rolledBack = new CountDownLatch(1);
        final CountDownLatch resume = new CountDownLatch(1);

        @Override
        public <T> T transact(Function<Repository, T> work) {
            if (!rejectCommit.compareAndSet(true, false))
                return super.transact(work);
            var conflict = new BusinessException("VERSION_CONFLICT");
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
        var db = new ContendedStore();
        try (var f = new Fixture(db, Settings.local())) {
            var user = f.identity.register("receipt_finance", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(ADMIN, f.key(), new Commands.RoleChange(actor.userId(), Set.of("FINANCE")));
            var payload = new Commands.Reconcile(f.merchant.id(), "statement-01", List.of());
            var winningPayload = change == UserChange.DIFFERENT_PAYLOAD
                    ? new Commands.Reconcile(f.merchant.id(), "statement-02", List.of())
                    : payload;
            var key = f.key();
            db.verify(() -> f.reconciliation.reconcile(actor, key, payload),
                    () -> f.reconciliation.reconcile(actor, key, winningPayload), () -> {
                        if (change == UserChange.REVOKE)
                            f.identity.grant(ADMIN, f.key(), new Commands.RoleChange(actor.userId(), Set.of()));
                        if (change == UserChange.DISABLE)
                            f.identity.changeStatus(ADMIN, f.key(),
                                    new Commands.UserStatusChange(actor.userId(), false, "fixture"));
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
            f.identity.grant(ADMIN, f.key(), new Commands.RoleChange(arbitrator.userId(), Set.of("SUPPORT")));
            var order = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new Commands.AfterSalesReview(after.id(), false, "fixture rejection"));
            f.after.dispute(BUYER, f.key(), new Commands.AfterSalesDispute(after.id(), "fixture dispute"));
            var key = f.key();
            var review = new Commands.AfterSalesReview(after.id(), true, "fixture arbitration");
            Callable<AfterSalesCase> sameRequest = () -> f.after.review(arbitrator,
                    key, review);
            db.verify(sameRequest, sameRequest, () -> {
                if (revoke)
                    f.identity.grant(ADMIN, f.key(), new Commands.RoleChange(arbitrator.userId(), Set.of()));
            }, revoke ? "FORBIDDEN" : null);
            assertEquals("APPROVED",
                    f.get(AfterSalesCase.class, after.id()).state());
        }
    }

    enum SupplierChange {
        KEEP, ROTATE_KEY, DISABLE, DIFFERENT_PAYLOAD
    }

    @ParameterizedTest
    @EnumSource(SupplierChange.class)
    void shipmentRecoveryUsesCurrentSupplierAndCredential(SupplierChange change) throws Exception {
        var db = new ContendedStore();
        try (var f = new Fixture(db, Settings.local())) {
            var supplier = f.suppliers.create(SELLER, f.key(), new Commands.SupplierCreate(f.merchant.id(),
                    "fixture supplier", "", "", ""));
            var key = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
            var image = f.proof(SELLER, "PRODUCT");
            var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(f.merchant.id(),
                    "spu", "sku", "fixture product", "GENERAL", "unit", 1, 1, List.of(new WholesaleOffer.Tier(1, 100)),
                    "", Set.of(DeliveryMethod.SHIP), 0, "fixture", List.of(image.id()), 5, Map.of(),
                    "SUPPLIER_DROPSHIP", supplier.id(), "supplier-sku", 20L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new Commands.ListingReview(offer.id(), offer.version(), true, "fixture"));
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var dispatch = (FulfillmentDispatch) f.query.list(SELLER, "dispatches", "merchant", f.merchant.id(),
                    supplier.id(), null, null).items().get(0);
            var quantities = Map.of(offer.id(), 1);
            var request = new Commands.SupplierApiShip(dispatch.id(), "package-01", quantities, "fixture", "JD",
                    "JD12345");
            var winningRequest = change == SupplierChange.DIFFERENT_PAYLOAD
                    ? new Commands.SupplierApiShip(dispatch.id(), "package-01", quantities, "fixture", "JD", "JD12346")
                    : request;
            db.verify(() -> f.fulfill.supplierApiShip(supplier.id(), key, request),
                    () -> f.fulfill.supplierApiShip(supplier.id(), key, winningRequest), () -> {
                        if (change == SupplierChange.ROTATE_KEY)
                            f.suppliers.rotateApiKey(SELLER, supplier.id());
                        if (change == SupplierChange.DISABLE)
                            f.suppliers.setState(SELLER, f.key(),
                                    new Commands.SupplierStateChange(supplier.id(), "DISABLED", "fixture"));
                    }, switch (change) {
                        case KEEP -> null;
                        case ROTATE_KEY -> "UNAUTHORIZED";
                        case DISABLE -> "SUPPLIER_DISABLED";
                        case DIFFERENT_PAYLOAD -> "IDEMPOTENCY_CONFLICT";
                    });
            assertEquals(1, f.count(Shipment.class));
            assertEquals(quantities, f.get(FulfillmentDispatch.class, dispatch.id()).shipped());
        }
    }
}
