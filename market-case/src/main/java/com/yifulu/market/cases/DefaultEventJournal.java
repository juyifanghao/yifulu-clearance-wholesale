package com.yifulu.market.cases;

import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.Map;
import java.util.Objects;

/** 标准事件与审核留痕记录器：负责 Outbox 事件落盘与审核记录持久化。 */
public final class DefaultEventJournal implements EventJournal {
    private final CaseRuntime runtime;
    private final ReviewRecordStore reviewRecords;

    public DefaultEventJournal(CaseRuntime runtime) {
        this(runtime, Objects.requireNonNull(runtime, "runtime").reviewRecordStore());
    }

    public DefaultEventJournal(CaseRuntime runtime, ReviewRecordStore reviewRecords) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.reviewRecords = Objects.requireNonNull(reviewRecords, "reviewRecords");
    }

    @Override
    public void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate) {
        tx.save(new OutboxEvent(
                runtime.id("evt"),
                0,
                aggregate.merchantId(),
                eventType,
                Aggregate.typeCode(aggregate.getClass()),
                aggregate.id(),
                aggregate.version(),
                actor.userId(),
                runtime.now(),
                Map.of("ownerId", aggregate.ownerId()),
                OutboxEventState.NEW.name(),
                0,
                runtime.now()), -1);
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
        reviewRecords.append(new ReviewRecord(
                runtime.id("rev"),
                0,
                reviewer.userId(),
                merchantId,
                targetType,
                targetId,
                targetVersion,
                decision,
                reason,
                runtime.codec().encode(snapshot),
                runtime.now()));
    }
}
