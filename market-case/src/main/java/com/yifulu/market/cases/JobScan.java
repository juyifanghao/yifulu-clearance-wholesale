package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;

/** Bounded keyset scan. The checkpoint is a hint; eligibility is rechecked when consuming a row. */
final class JobScan {
    private static final String CHECKPOINT = "schedulerScanAfterId";

    private record Batch<T>(String start, String next, List<T> items) {}

    static <T extends Aggregate> List<T> due(UnitOfWork db, Class<T> type, String state, Instant now,
            Function<T, Instant> dueAt, int maxItems, int maxRows) {
        String key = Aggregate.typeCode(type) + ":" + state;
        var batch = db.readOnly(tx -> {
            String start = tx.claimOwner(CHECKPOINT, key).orElse(null);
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
                    if (!dueAt.apply(row).isAfter(now))
                        items.add(row);
                    if (items.size() == maxItems)
                        break;
                }
                if (page.size() < limit && (page.isEmpty() || page.get(page.size() - 1).id().equals(cursor))) {
                    cursor = null;
                    break;
                }
            }
            return new Batch<>(start, cursor, items);
        });
        if (!Objects.equals(batch.start(), batch.next())) {
            try {
                db.transact(tx -> {
                    if (Objects.equals(batch.start(), tx.claimOwner(CHECKPOINT, key).orElse(null))) {
                        if (batch.start() != null)
                            tx.releaseClaim(CHECKPOINT, key, batch.start());
                        if (batch.next() != null)
                            tx.claim(CHECKPOINT, key, batch.next());
                    }
                    return null;
                });
            } catch (BusinessException conflict) {
                // Another scheduler advanced this hint. Its position is also a valid resume point.
                if (!JobLeaseCoordinator.isLeaseContention(conflict))
                    throw conflict;
            }
        }
        batch.items().sort(Comparator.comparing(dueAt).thenComparing(Aggregate::id));
        return batch.items();
    }

    private JobScan() {
    }
}
