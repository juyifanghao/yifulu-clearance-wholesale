package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Instant;
import java.util.Objects;
import java.util.TreeSet;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 标准事件通知与审核留痕记录器：
 * 在业务主事务内直写 {@code inbox_entry} 站内信，并在发货/自提/修正单号事件发生时同步入队
 * {@code wechat_shipping_sync}（零外呼、零中转 {@code outbox_event} 表）。
 */
@Service
public class DefaultEventJournal implements EventJournal {
    private final CaseRuntime runtime;
    private final ReviewRecordStore reviewRecords;
    private final InboxStore inboxStore;
    private volatile WechatShippingSyncCases wechatShipping;

    public DefaultEventJournal(CaseRuntime runtime) {
        this(
                runtime,
                Objects.requireNonNull(runtime, "runtime").reviewRecordStore(),
                runtime.inboxStore());
    }

    public DefaultEventJournal(CaseRuntime runtime, ReviewRecordStore reviewRecords) {
        this(runtime, reviewRecords, Objects.requireNonNull(runtime, "runtime").inboxStore());
    }

    @Autowired
    public DefaultEventJournal(CaseRuntime runtime, ReviewRecordStore reviewRecords, InboxStore inboxStore) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.reviewRecords = Objects.requireNonNull(reviewRecords, "reviewRecords");
        this.inboxStore = Objects.requireNonNull(inboxStore, "inboxStore");
    }

    public void attachWechatShipping(WechatShippingSyncCases service) {
        this.wechatShipping = service;
    }

    @Override
    public void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate) {
        emitInternal(tx, eventType, aggregate.ownerId(), aggregate.merchantId(), aggregate.id(), aggregate);
    }

    @Override
    public void emit(
            Repository tx,
            Actor actor,
            String eventType,
            String ownerId,
            String merchantId,
            String targetType,
            String targetId) {
        emitInternal(tx, eventType, ownerId, merchantId, targetId, null);
    }

    private void emitInternal(
            Repository tx,
            String eventType,
            String ownerId,
            String merchantId,
            String targetId,
            Aggregate aggregate) {
        String safeMerchantId = merchantId == null ? "" : merchantId;
        var recipients = new TreeSet<String>();
        if (ownerId != null && !ownerId.isBlank()) {
            recipients.add(ownerId);
        }
        if (!safeMerchantId.isBlank()) {
            tx.find(Merchant.class, safeMerchantId)
                    .ifPresent(merchant -> recipients.add(merchant.ownerId()));
        }
        String eventId = runtime.id("evt");
        Instant occurredAt = runtime.now();
        for (String user : recipients) {
            String inboxId = runtime.security().hash(eventId + ":" + user);
            inboxStore.appendIfAbsent(new InboxEntry(
                    inboxId, 0, user, safeMerchantId, eventType, targetId, occurredAt));
        }
        WechatShippingSyncCases sync = this.wechatShipping;
        if (sync != null && aggregate instanceof Shipment shipment) {
            sync.enqueueForShipment(tx, eventType, shipment);
        }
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
