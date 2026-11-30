package com.yifulu.market.verification;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;

/** Exercises the real repository against measure.py's private MySQL. No host clock is changed. */
public class OrderingProbe {
    private static Session row(String id) {
        return new Session(id, 0, "ordering-test", Instant.parse("2030-01-01T00:00:00Z"), false);
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(20, TimeUnit.SECONDS))
                throw new AssertionError("barrier timeout");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }

    private static void check(boolean ok, String name) {
        if (!ok)
            throw new AssertionError(name);
        System.out.println("ORDER," + name);
    }

    public static void main(String[] args) throws Exception {
        String url = "jdbc:mysql://127.0.0.1:" + Integer.parseInt(args[0])
                + "/workload_test?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        try (var db = new JdbcUnitOfWork(url, "root", System.getenv("BENCH_PASSWORD"), new RecordJsonCodec())) {
            if (args.length > 1) {
                db.transact(tx -> { tx.save(row("cold-worker"), -1); return null; });
                return;
            }
            var barrier = new CountDownLatch(1);
            var release = new CountDownLatch(1);
            var pool = Executors.newSingleThreadExecutor();
            var all = new Repository.Query("ordering-test", null, null, null, 10);
            try {
                var slow = pool.submit(() -> db.transact(tx -> {
                    tx.save(row("first-write"), -1);
                    barrier.countDown();
                    await(release);
                    return null;
                }));
                await(barrier);
                db.transact(tx -> { tx.save(row("first-commit"), -1); return null; });
                var interim = db.readOnly(tx -> tx.queryNewest(Session.class, all));
                check(interim.stream().map(Session::id).toList().equals(List.of("first-commit")), "early_commit_visible");
                release.countDown();
                slow.get(20, TimeUnit.SECONDS);
            } finally {
                release.countDown();
                pool.shutdownNow();
            }
            var committed = db.readOnly(tx -> tx.queryNewestPage(Session.class, all)).entries();
            check(committed.get(0).item().id().equals("first-commit")
                    && committed.get(1).item().id().equals("first-write"), "write_order_differs_from_commit_order");
            var first = db.readOnly(tx -> tx.queryNewestPage(Session.class,
                    new Repository.Query("ordering-test", null, null, null, 1)));
            check(first.items().size() == 1 && first.items().get(0).id().equals("first-commit") && first.nextCursor() != null,
                    "first_page_exposes_real_continuation");
            var after = new Repository.Query("ordering-test", null, null, first.nextCursor(), 1);
            check(db.readOnly(tx -> tx.queryNewest(Session.class, after)).stream().map(Session::id).toList()
                    .equals(List.of("first-write")), "unmodified_unseen_row_follows_cursor");
            db.transact(tx -> { tx.save(tx.get(Session.class, "first-write").revoke(), 0); return null; });
            check(db.readOnly(tx -> tx.queryNewest(Session.class, after)).isEmpty(), "updated_unseen_row_moves_before_cursor");

            // Model a prior wall-clock reading one day ahead, then write using the actual lower clock.
            var field = Class.forName("com.yifulu.market.infrastructure.persistence.JdbcRepository")
                    .getDeclaredField("LAST_UPDATED_AT_MS");
            field.setAccessible(true);
            long previous = System.currentTimeMillis() + 86400000L;
            ((AtomicLong) field.get(null)).set(previous);
            db.transact(tx -> { tx.save(row("before-restart"), -1); return null; });
            var high = db.readOnly(tx -> tx.queryNewestPage(Session.class, all)).entries().get(0);
            check(high.item().id().equals("before-restart") && high.updatedAtMs() == previous + 1, "same_jvm_rollback_monotonic");
            var child = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                    "-cp", System.getProperty("java.class.path"), OrderingProbe.class.getName(), args[0], "child")
                    .inheritIO().start();
            try {
                check(child.waitFor(20, TimeUnit.SECONDS) && child.exitValue() == 0, "fresh_jvm_committed");
            } finally {
                if (child.isAlive()) child.destroyForcibly().waitFor();
            }
            var pages = db.readOnly(tx -> tx.queryNewestPage(Session.class, all)).entries();
            check(pages.get(0).item().id().equals("before-restart")
                    && pages.stream().anyMatch(e -> e.item().id().equals("cold-worker") && e.updatedAtMs() < high.updatedAtMs()),
                    "fresh_writer_has_no_persisted_timestamp_highwater");
        }
    }
}
