package com.yifulu.market.cases;

import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.Objects;

/** 用例事件与审核留痕记录能力（Outbox 事件发布与审核流水落盘）。 */
public interface EventJournal {
    void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate);

    default void emit(Repository tx, Actor actor, OutboxEventType eventType, Aggregate aggregate) {
        emit(tx, actor, Objects.requireNonNull(eventType, "eventType").eventCode(), aggregate);
    }

    void recordReview(
            Repository tx,
            Actor reviewer,
            String merchantId,
            String targetType,
            String targetId,
            long targetVersion,
            String decision,
            String reason,
            Object snapshot);
}
