package com.yifulu.market.verification;

import com.sun.management.ThreadMXBean;
import com.yifulu.market.api.dto.ScalarRequests.Reconcile;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.lang.management.ManagementFactory;
import java.time.Instant;
import java.util.*;

/** Invoked only by measure.py against its ephemeral server. Output contains measurements only. */
public class WindowProbe {
    public static void main(String[] args) {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromKeyring(Map.of("fixture",
                HexFormat.of().parseHex(System.getenv("BENCH_KEY"))), "fixture", codec);
        String url = "jdbc:mysql://127.0.0.1:" + Integer.parseInt(args[0])
                + "/workload_test?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        try (var db = new JdbcUnitOfWork(url, "root", System.getenv("BENCH_PASSWORD"), codec, cipher);
                var f = new CoreVerification.Fixture(db)) {
            db.transact(tx -> {
                if (tx.find(Merchant.class, "m0").isEmpty()) {
                    tx.save(new Merchant("m0", 0, "u0", "合成", "fixture", Set.of("GENERAL"),
                            Map.of(), "ACTIVE", "", "m0", true), -1);
                }
                return null;
            });
            var bean = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
            for (int days : List.of(1, 30)) {
                Instant start = Instant.parse("2024-11-01T00:00:00Z");
                var statement = new Reconcile("m0", "bench", List.of(), start, start.plusSeconds(86400L * days),
                        "BANK", "m0");
                for (int sample = 0; sample < 4; sample++) {
                    long bytes = bean.getCurrentThreadAllocatedBytes();
                    long before = System.nanoTime();
                    var result = f.reconciliation.reconcile(CoreVerification.FINANCE, f.key(), statement);
                    long elapsed = System.nanoTime() - before;
                    System.out.printf(Locale.ROOT, "WINDOW,%d,%d,%d,%d,%.3f,%d%n", days, sample,
                            result.comparedPayments(), result.comparedRefunds(), elapsed / 1e6,
                            bean.getCurrentThreadAllocatedBytes() - bytes);
                }
            }
            for (int sample = 0; sample < 6; sample++) {
                long bytes = bean.getCurrentThreadAllocatedBytes();
                long before = System.nanoTime();
                int[] counters = db.readOnly(tx -> {
                    int matches = 0, decoded = 0, queries = 0;
                    Set<String> ids = Set.of("m1", "m2", "m3");
                    String cursor = null;
                    do {
                        var rows = tx.query(PickupPoint.class, new Repository.Query(null,null,"ACTIVE",cursor,100));
                        queries++;
                        decoded += rows.size();
                        for (var point : rows)
                            if (point.enabled() && ids.contains(point.merchantId()))
                                matches++;
                        cursor = rows.size() == 100 ? rows.get(99).id() : null;
                    } while (cursor != null);
                    return new int[]{matches, decoded, queries};
                });
                long elapsed = System.nanoTime() - before;
                System.out.printf(Locale.ROOT, "PICKUP,%d,%d,%d,%d,%.3f,%d%n", sample, counters[0],
                        counters[1], counters[2], elapsed / 1e6, bean.getCurrentThreadAllocatedBytes() - bytes);
            }
        }
    }
}
