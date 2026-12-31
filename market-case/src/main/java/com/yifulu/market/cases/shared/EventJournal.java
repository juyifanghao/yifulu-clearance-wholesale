package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.List;
import java.util.Objects;

/** 用例事件通知与审核留痕记录能力（事务内直写站内信 Inbox、微信发货同步入队与审核流水落盘）。 */
public interface EventJournal {
    void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate);

    default void emit(Repository tx, Actor actor, OutboxEventType eventType, Aggregate aggregate) {
        emit(tx, actor, Objects.requireNonNull(eventType, "eventType").eventCode(), aggregate);
    }

    /** 批量写入同类型聚合事件（默认逐条委托 {@link #emit}，标准实现预取商家避免逐条重复查库）。 */
    default void emitAll(Repository tx, Actor actor, OutboxEventType eventType, List<? extends Aggregate> aggregates) {
        emitAll(tx, actor, Objects.requireNonNull(eventType, "eventType").eventCode(), aggregates);
    }

    default void emitAll(Repository tx, Actor actor, String eventType, List<? extends Aggregate> aggregates) {
        if (aggregates == null || aggregates.isEmpty()) {
            return;
        }
        for (Aggregate aggregate : aggregates) {
            emit(tx, actor, eventType, aggregate);
        }
    }

    default void emit(
            Repository tx,
            Actor actor,
            OutboxEventType eventType,
            String ownerId,
            String merchantId,
            String targetType,
            String targetId) {
        emit(tx, actor, Objects.requireNonNull(eventType, "eventType").eventCode(),
                ownerId, merchantId, targetType, targetId);
    }

    default void emit(
            Repository tx,
            Actor actor,
            String eventType,
            String ownerId,
            String merchantId,
            String targetType,
            String targetId) {
        // Test stubs overriding only Aggregate emit can safely ignore non-aggregate notifications.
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

    /** 挂载微信发货同步协作者，供发货/自提/修正单号事件在同事务内直写入队。 */
    default void attachWechatShipping(WechatShippingSyncCases service) {
    }

    /** 挂载微信订阅消息旁路通知端口，仅记录/模拟投递且绝不阻塞主业务事务。 */
    default void attachWechatSubscriptionNotifier(WechatSubscriptionNotifyPort notifier) {
    }
}
