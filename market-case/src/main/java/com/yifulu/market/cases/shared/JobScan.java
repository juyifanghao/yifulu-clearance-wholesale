package com.yifulu.market.cases.shared;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;

/** Bounded keyset scan. The in-memory checkpoint is a best-effort resume hint; eligibility is rechecked on consume. */
public final class JobScan {
    private static final ConcurrentHashMap<String, String> CHECKPOINTS = new ConcurrentHashMap<>();

    private record Batch<T>(String next, List<T> items) {}

    public static <T extends Aggregate> List<T> due(UnitOfWork db, Class<T> type, String state, Instant now,
            Function<T, Instant> dueAt, int maxItems, int maxRows) {
        String key = System.identityHashCode(db) + ":" + Aggregate.typeCode(type) + ":" + state;
        String start = CHECKPOINTS.get(key);
        var batch = db.readOnly(tx -> {
            String cursor = start;
            var items = new ArrayList<T>();
            int scanned = 0;
            while (scanned < maxRows && items.size() < maxItems) {
                int limit = Math.min(100, maxRows - scanned);
                var page = tx.query(type, new Repository.Query(null, null, state, cursor, limit));
                JobProgress.advanced();
                for (T row : page) {
                    cursor = row.id();
                    scanned++;
                    if (!dueAt.apply(row).isAfter(now)) {
                        items.add(row);
                    }
                    if (items.size() == maxItems) {
                        break;
                    }
                }
                if (page.size() < limit && (page.isEmpty() || page.get(page.size() - 1).id().equals(cursor))) {
                    cursor = null;
                    break;
                }
            }
            return new Batch<>(cursor, items);
        });
        if (batch.next() == null) {
            CHECKPOINTS.remove(key);
        } else {
            CHECKPOINTS.put(key, batch.next());
        }
        batch.items().sort(Comparator.comparing(dueAt).thenComparing(Aggregate::id));
        return batch.items();
    }

    private JobScan() {
    }
}
