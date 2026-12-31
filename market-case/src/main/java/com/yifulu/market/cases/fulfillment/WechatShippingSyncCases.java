package com.yifulu.market.cases.fulfillment;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.cases.trade.OrderShipments;
import com.yifulu.market.api.dto.fulfillment.WechatShippingRetryRequestDTO;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 微信小程序发货信息异步同步用例。
 * 1. Outbox 消费阶段（事务内）仅创建幂等同步单，不执行任何网络请求；
 * 2. sweep 阶段在事务外调用 WechatShippingPort，再以短事务落库 SYNCED / FAILED / DEAD；
 * 3. 支持财务/运维在补齐凭证或排障后手动重试失败/跳过的记录。
 */
@Service
public class WechatShippingSyncCases {
    public static final String LEASE_WECHAT_SHIPPING_SWEEP = "job:wechatShipping.sweep";
    private static final int DUE_BATCH_SIZE = 50;
    private static final int MAX_SWEEP_ROUNDS = 20;
    private static final Actor SYSTEM = new Actor("system-wechat-shipping");
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final WechatShippingPort port;
    private final JobLeaseCoordinator leaseCoordinator;
    private final AtomicLong deadTransitions = new AtomicLong(0L);

    /** 进程启动以来微信发货信息同步落入 DEAD 状态（未知超限或终态失败）的累计次数，供 Prometheus 告警采集。 */
    public long deadTransitionCount() {
        return deadTransitions.get();
    }

    public WechatShippingSyncCases(CaseSupport support, WechatShippingPort port) {
        this(support, support, support, support, port);
    }

    @Autowired
    public WechatShippingSyncCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            WechatShippingPort port) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.port = port;
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
    }

    public boolean configured() {
        return port != null && port.configured();
    }

    public boolean simulator() {
        return port != null && port.simulator();
    }

    private static final Set<OutboxEventType> SHIPPING_OUTBOX_TRIGGERS = EnumSet.of(
            OutboxEventType.GOODS_SHIPPED,
            OutboxEventType.GOODS_HANDED_OVER,
            OutboxEventType.SHIPMENT_TRACKING_CORRECTED);

    /** 由 DefaultEventJournal 在主业务事务内同步调用：仅为 GoodsShipped / GoodsHandedOver / ShipmentTrackingCorrected 幂等入队，绝不发起外呼。 */
    public void enqueueForShipment(Repository tx, String rawEventType, Shipment shipment) {
        var eventTypeOpt = OutboxEventType.tryParse(rawEventType);
        if (eventTypeOpt.isEmpty() || !SHIPPING_OUTBOX_TRIGGERS.contains(eventTypeOpt.get()) || shipment == null) {
            return;
        }
        OutboxEventType eventType = eventTypeOpt.get();
        String syncId = WechatShippingSync.idForShipment(shipment.id());
        String expressCompany = shipment.method() == DeliveryMethod.PICKUP
                ? ""
                : WechatShippingSync.resolveExpressCompany(shipment.carrierCode(), shipment.carrier());
        var existingOpt = tx.findForUpdate(WechatShippingSync.class, syncId);
        if (existingOpt.isPresent()) {
            if (eventType == OutboxEventType.SHIPMENT_TRACKING_CORRECTED) {
                var existing = existingOpt.get();
                if (!existing.expressCompany().equals(expressCompany)
                        || !existing.trackingNo().equals(shipment.trackingNo())) {
                    var updated = existing.updateCorrectedTracking(expressCompany, shipment.trackingNo(),
                            runtime.now());
                    tx.save(updated, existing.version());
                }
            }
            return;
        }

        // 1. 解析关联支付单、交易流水号与买家 openId 快照
        var paymentOpt = tx.find(PaymentOrder.class, "pay_" + shipment.orderId());
        int logisticsType = shipment.method() == DeliveryMethod.PICKUP ? 4 : 1;
        String paymentId = paymentOpt.map(PaymentOrder::id).orElse("");
        String txId = paymentOpt
                .map(paymentOrder -> paymentOrder.providerTradeNo() == null ? "" : paymentOrder.providerTradeNo())
                .orElse("");
        String snapshottedOpenId = resolvePayerOpenId(tx, shipment, paymentOpt);

        // 2. 按支付渠道实收事实与通道开关决定初始同步状态并落库
        InitialSyncDecision decision = decideInitialSyncState(paymentOpt, txId);
        var sync = new WechatShippingSync(
                syncId, 0, shipment.ownerId(), shipment.merchantId(), shipment.orderId(), shipment.id(),
                paymentId, txId, logisticsType, expressCompany, shipment.trackingNo(),
                decision.state().name(), 0, decision.note(), "", runtime.now(), null, runtime.now(),
                snapshottedOpenId);
        tx.save(sync, -1);
    }

    private String resolvePayerOpenId(ReadRepository tx, Shipment shipment, Optional<PaymentOrder> paymentOpt) {
        String openId = paymentOpt.map(PaymentOrder::payerOpenId).filter(v -> !v.isBlank()).orElse("");
        if (openId.isEmpty()) {
            openId = tx.find(UserAccount.class, shipment.ownerId())
                    .map(u -> u.openId() == null ? "" : u.openId().strip())
                    .orElse("");
        }
        if (openId.isEmpty() && simulator()) {
            openId = "sim_openid_" + shipment.ownerId();
        }
        return openId;
    }

    private record InitialSyncDecision(WechatShippingSyncState state, String note) {}

    private InitialSyncDecision decideInitialSyncState(Optional<PaymentOrder> paymentOpt, String txId) {
        boolean simTx = txId.startsWith("SIMULATED_");
        if (paymentOpt.isEmpty()
                || !paymentOpt.get().isWechat()
                || !paymentOpt.get().isPaid()
                || txId.isBlank()
                || (simTx && !simulator())) {
            return new InitialSyncDecision(WechatShippingSyncState.SKIPPED_NON_WECHAT,
                    "非真实微信支付订单，无需上报微信发货信息");
        }
        if (!configured()) {
            return new InitialSyncDecision(WechatShippingSyncState.SKIPPED_NOT_CONFIGURED,
                    "未配置小程序发货上报凭证（WECHAT_SHIPPING_UPLOAD_ENABLED）");
        }
        return new InitialSyncDecision(WechatShippingSyncState.PENDING, "");
    }

    /** 多实例后台定时扫描入口：先竞争数据库调度租约，未抢到租约的实例静默跳过。 */
    public Map<String, Integer> sweepScheduled() {
        if (!configured())
            return Map.of("synced", 0, "failed", 0, "skipped", 0);
        var synced = new AtomicInteger();
        var failed = new AtomicInteger();
        var skipped = new AtomicInteger();
        try {
            return leaseCoordinator.tryRunWithLease(
                    LEASE_WECHAT_SHIPPING_SWEEP,
                    JobLeaseCoordinator.DEFAULT_TTL,
                    () -> sweep(synced, failed, skipped),
                    () -> Map.of("synced", 0, "failed", 0, "skipped", 0));
        } catch (LeaseLostException lost) {
            runtime.log().warn("job.wechat_shipping.lease_lost", Map.of(
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken(),
                    "syncedBeforeLoss", synced.get(),
                    "failedBeforeLoss", failed.get(),
                    "skippedBeforeLoss", skipped.get()));
            return Map.of("synced", synced.get(), "failed", failed.get(), "skipped", skipped.get());
        }
    }

    /** Reserve one version in a short transaction before any external upload. */
    public Map<String, Integer> sweep() {
        return sweep(new AtomicInteger(), new AtomicInteger(), new AtomicInteger());
    }

    private record DueBatch(List<String> ids, Instant lastTime) {
        String tailId() {
            return ids.get(ids.size() - 1);
        }
    }

    private Map<String, Integer> sweep(AtomicInteger synced, AtomicInteger failed, AtomicInteger skipped) {
        if (!configured())
            return Map.of("synced", 0, "failed", 0, "skipped", 0);
        for (WechatShippingSyncState state : List.of(WechatShippingSyncState.PENDING, WechatShippingSyncState.FAILED)) {
            sweepState(state, synced, failed, skipped);
        }
        return Map.of("synced", synced.get(), "failed", failed.get(), "skipped", skipped.get());
    }

    private void sweepState(
            WechatShippingSyncState state, AtomicInteger synced, AtomicInteger failed, AtomicInteger skipped) {
        Set<String> seen = new HashSet<>();
        Instant afterTime = null;
        String afterId = null;
        for (int round = 0; round < MAX_SWEEP_ROUNDS; round++) {
            Instant cursorTime = afterTime;
            String cursorId = afterId;
            DueBatch batch = runtime.uow().readOnly(tx -> {
                var due = tx.findDueWechatShippingSyncIds(
                        state.name(), runtime.now(), cursorTime, cursorId, DUE_BATCH_SIZE);
                Instant tailTime = due.size() < DUE_BATCH_SIZE
                        ? null
                        : tx.find(WechatShippingSync.class, due.get(due.size() - 1))
                                .map(WechatShippingSync::nextAttemptAt)
                                .orElse(null);
                return new DueBatch(due, tailTime);
            });
            List<String> candidateIds = batch.ids();
            JobProgress.advanced();
            if (candidateIds.isEmpty()) {
                break;
            }
            int progressed = 0;
            for (String syncId : candidateIds) {
                if (!seen.add(syncId)) {
                    continue;
                }
                JobProgress.advanced();
                WechatShippingSyncState outcome;
                try {
                    outcome = deliver(syncId);
                } catch (LeaseLostException lost) {
                    throw lost;
                } catch (RuntimeException error) {
                    // A failed acknowledgment commit leaves the durable attempt reserved for investigation.
                    runtime.log().error(
                            "job.wechat_shipping.item_failed",
                            Map.of("syncId", syncId),
                            error);
                    failed.incrementAndGet();
                    progressed++;
                    continue;
                }
                if (outcome == WechatShippingSyncState.SYNCED) {
                    synced.incrementAndGet();
                    progressed++;
                } else if (outcome == WechatShippingSyncState.FAILED || outcome == WechatShippingSyncState.DEAD) {
                    failed.incrementAndGet();
                    progressed++;
                } else {
                    skipped.incrementAndGet();
                }
            }
            if (candidateIds.size() < DUE_BATCH_SIZE || (batch.lastTime() == null && progressed == 0)) {
                break;
            }
            if (batch.lastTime() != null) {
                afterTime = batch.lastTime();
                afterId = batch.tailId();
            }
        }
    }

    private WechatShippingSyncState deliver(String syncId) {
        var prepared = runtime.uow().transact(tx -> prepareUpload(tx, syncId));
        if (prepared == null)
            return null;
        var attempt = prepared.attempt();
        WechatShippingPort.UploadResult result;
        try {
            result = port.upload(prepared.command());
        } catch (RuntimeException error) {
            runtime.log().error(
                    "job.wechat_shipping.outcome_unknown",
                    Map.of(
                            "syncId", syncId,
                            "orderId", attempt.orderId(),
                            "shipmentId", attempt.shipmentId(),
                            "merchantId", attempt.merchantId()),
                    error);
            result = null;
        }
        var reply = result;
        return runtime.uow().transact(tx -> finish(tx, syncId, prepared, reply));
    }

    private WechatShippingSyncState finish(Repository tx, String syncId, PreparedUpload prepared,
            WechatShippingPort.UploadResult reply) {
        var sent = prepared.command();
        var order = tx.getForUpdate(TradeOrder.class, sent.orderId());
        var current = tx.getForUpdate(WechatShippingSync.class, syncId);
        // 1. 校验本次外呼仍对应当前预约版本；过期或未知回执按需触发修复重排
        boolean unknown = reply == null || !reply.accepted() && reply.errCode() == -1 && !simulator();
        if (!current.isCurrentUpload(prepared.attempt())) {
            if (unknown || reply.accepted())
                requeueStaleReport(tx, order, current, sent);
            return null;
        }

        // 2. 按未知、失败、成功三类渠道结果落库状态并补发终态刷新
        var now = runtime.now();
        if (unknown) {
            recordUnknown(tx, order, current);
            return WechatShippingSyncState.DEAD;
        }
        if (!reply.accepted()) {
            var next = current.markFailed("WECHAT_ERR_" + reply.errCode() + ":" + reply.errMsg(), now);
            tx.save(next, current.version());
            if (next.isDead()) {
                deadTransitions.incrementAndGet();
                eventJournal.emit(tx, SYSTEM, OutboxEventType.WECHAT_SHIPPING_SYNC_DEAD, next);
            }
            return next.stateEnum();
        }
        var next = current.markSynced(reply.providerTraceId(), now, sent.splitDelivery());
        tx.save(next, current.version());
        eventJournal.emit(tx, SYSTEM, OutboxEventType.WECHAT_SHIPPING_SYNCED, next);
        if (current.repairRequiredAfterUpload()) {
            tx.save(next.updateCorrectedTracking(next.expressCompany(), next.trackingNo(), now), next.version());
        } else if (!sent.allDelivered() && goodsDispatched(order)) {
            refreshFinalReport(tx, order, next, now);
        }
        return next.stateEnum();
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RetryWechatShippingSync")
    public WechatShippingSync retry(Actor financeOperator, String key, WechatShippingRetryRequestDTO command) {
        return commandKernel.write(financeOperator, CommandId.WECHAT_SHIPPING_RETRY, key, command,
                WechatShippingSync.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                tx -> {
                    require(configured(), PaymentErrorCode.WECHAT_SHIPPING_NOT_CONFIGURED);
                    var current = tx.getForUpdate(WechatShippingSync.class,
                            Checks.text(command.syncId(), "WECHAT_SHIPPING_SYNC", 100));
                    var reset = current.resetForRetry(runtime.now());
                    tx.save(reset, current.version());
                    eventJournal.emit(tx, financeOperator, OutboxEventType.WECHAT_SHIPPING_RETRY_QUEUED, reset);
                    return reset;
                });
    }

    private record PreparedUpload(WechatShippingSync attempt, WechatShippingPort.UploadCommand command) {}

    private PreparedUpload prepareUpload(Repository tx, String syncId) {
        var peekOpt = tx.find(WechatShippingSync.class, syncId);
        if (peekOpt.isEmpty())
            return null;
        var order = tx.getForUpdate(TradeOrder.class, peekOpt.get().orderId());
        var syncOpt = tx.findForUpdate(WechatShippingSync.class, syncId);
        if (syncOpt.isEmpty())
            return null;
        var sync = syncOpt.get();
        if (!sync.isDeliverable() || sync.nextAttemptAt().isAfter(runtime.now()))
            return null;
        if (sync.uploadInProgress()) {
            recordUnknown(tx, order, sync);
            return null;
        }
        String payerOpenId = !sync.payerOpenId().isBlank() ? sync.payerOpenId() : "";
        if (payerOpenId.isBlank()) {
            String targetPayId = !sync.paymentId().isBlank() ? sync.paymentId() : "pay_" + sync.orderId();
            payerOpenId = tx.find(PaymentOrder.class, targetPayId)
                    .map(PaymentOrder::payerOpenId)
                    .filter(v -> !v.isBlank())
                    .orElse("");
        }
        if (payerOpenId.isBlank()) {
            var buyer = tx.get(UserAccount.class, sync.buyerUserId());
            payerOpenId = buyer.openId();
            if ((payerOpenId == null || payerOpenId.isBlank()) && simulator()) {
                payerOpenId = "sim_openid_" + buyer.id();
            }
        }
        if (payerOpenId == null || payerOpenId.isBlank()) {
            return null;
        }
        var shipments = OrderShipments.list(tx, order);
        boolean allDelivered = goodsDispatched(order) && siblingsSynced(tx, shipments, sync.shipmentId());
        // A sibling can lose its acknowledgement after the refund transaction queued this final.
        // Leave it due so a later sweep can reserve it once all siblings are confirmed again.
        if (sync.finalReportOnly() && !allDelivered)
            return null;
        boolean splitDelivery = sync.logisticsType() != 4
                && (sync.reportedSplitDelivery() || !allDelivered || shipments.size() > 1);
        String itemDesc = order.lines().get(0).title();
        if (order.lines().size() > 1)
            itemDesc = itemDesc + " 等" + order.lines().size() + "项商品";
        if (itemDesc.length() > 120)
            itemDesc = itemDesc.substring(0, 120);
        String maskedPhone = maskPhone(order.delivery().phone());
        var started = sync.beginUpload(splitDelivery, allDelivered, runtime.now());
        tx.save(started, sync.version());
        return new PreparedUpload(started, new WechatShippingPort.UploadCommand(
                order.id(), sync.shipmentId(), sync.transactionId(), payerOpenId,
                sync.logisticsType(), sync.expressCompany(), sync.trackingNo(),
                itemDesc, maskedPhone, allDelivered, splitDelivery, runtime.now()));
    }

    private void recordUnknown(Repository tx, TradeOrder order, WechatShippingSync attempted) {
        var now = runtime.now();
        var unknown = attempted.awaitVerification(now);
        tx.save(unknown, attempted.version());
        deadTransitions.incrementAndGet();
        eventJournal.emit(tx, SYSTEM, OutboxEventType.WECHAT_SHIPPING_SYNC_DEAD, unknown);
        if (Boolean.FALSE.equals(unknown.lastUploadAllDelivered()) && goodsDispatched(order)
                && siblingsSynced(tx, OrderShipments.list(tx, order), unknown.shipmentId())) {
            // The partial attempt is unknown; the newly eligible final report is a different command.
            tx.save(unknown.requeueFinalDelivery(now), unknown.version());
        }
    }

    private static boolean siblingsSynced(ReadRepository tx, List<Shipment> shipments, String shipmentId) {
        List<String> siblingSyncIds = shipments.stream()
                .filter(shipment -> !shipment.id().equals(shipmentId))
                .map(shipment -> WechatShippingSync.idForShipment(shipment.id()))
                .toList();
        if (siblingSyncIds.isEmpty()) {
            return true;
        }
        Map<String, WechatShippingSync> syncedById = tx.findAll(WechatShippingSync.class, siblingSyncIds);
        for (String syncId : siblingSyncIds) {
            WechatShippingSync sibling = syncedById.get(syncId);
            if (sibling == null || !sibling.isSynced()) {
                return false;
            }
        }
        return true;
    }

    private void requeueStaleReport(Repository tx, TradeOrder order, WechatShippingSync current,
            WechatShippingPort.UploadCommand sent) {
        if (!current.stateEnum().canRefreshReport())
            return;
        if (!current.trackingNo().equals(sent.trackingNo()) || !current.expressCompany().equals(sent.expressCompany())
                || !sent.allDelivered() && goodsDispatched(order)
                        && siblingsSynced(tx, OrderShipments.list(tx, order), current.shipmentId())) {
            // An older write can reach the channel while the corrected upload is still outstanding.
            // Flag that attempt for a final repair without opening its reservation to another worker.
            var next = current.uploadInProgress()
                    ? current.requireRepairAfterUpload()
                    : current.updateCorrectedTracking(current.expressCompany(), current.trackingNo(),
                            runtime.now());
            tx.save(next, current.version());
        }
    }

    public static void refreshLastShipmentAfterRefund(Repository tx, TradeOrder previous, TradeOrder updated,
            java.time.Instant now) {
        if (goodsDispatched(previous) || !goodsDispatched(updated))
            return;
        refreshFinalReport(tx, updated, null, now);
    }

    /** Called under the order lock after a delivery-completing refund or a partial channel acknowledgement. */
    private static void refreshFinalReport(Repository tx, TradeOrder order, WechatShippingSync acknowledgedPartial,
            Instant now) {
        var shipments = OrderShipments.list(tx, order);
        if (shipments.isEmpty())
            return;
        List<String> syncIds = shipments.stream()
                .map(shipment -> WechatShippingSync.idForShipment(shipment.id()))
                .toList();
        Map<String, WechatShippingSync> syncsById = tx.findAll(WechatShippingSync.class, syncIds);
        String outstanding = null;
        int outstandingCount = 0;
        for (String syncId : syncIds) {
            var sync = syncsById.get(syncId);
            if (acknowledgedPartial == null && sync != null && sync.hasUnclassifiedAttempt()) {
                sync = tx.getForUpdate(WechatShippingSync.class, syncId);
                if (sync.hasUnclassifiedAttempt())
                    tx.save(sync.recordPartialAttempt(), sync.version());
            }
            if (sync == null || !sync.isSynced()) {
                outstandingCount++;
                outstanding = syncId;
            }
        }
        if (outstandingCount > 1)
            return;
        String target = outstanding;
        if (target == null)
            target = acknowledgedPartial == null
                    ? WechatShippingSync.idForShipment(shipments.get(shipments.size() - 1).id())
                    : acknowledgedPartial.id();
        var current = tx.findForUpdate(WechatShippingSync.class, target).orElse(null);
        if (current == null)
            return;
        if (current.awaitingVerification() || current.uploadInProgress()) {
            if (!Boolean.FALSE.equals(current.lastUploadAllDelivered()))
                return;
            // An active partial will recheck its siblings when its own acknowledgement arrives.
            if (current.uploadInProgress() && acknowledgedPartial != null)
                return;
        } else if (!current.stateEnum().canRefreshReport()) {
            return;
        } else if (outstanding != null && acknowledgedPartial != null) {
            // A normal pending/rejected report will recompute its final flag when already scheduled.
            return;
        }
        tx.save(current.requeueFinalDelivery(now), current.version());
    }
    private static boolean goodsDispatched(TradeOrder order) {
        var delivered = order.delivery().method() == DeliveryMethod.PICKUP ? order.received() : order.shipped();
        return order.lines().stream().allMatch(line -> delivered.getOrDefault(line.lineId(), 0)
                + order.refundBudget().unshippedRefundedQty().getOrDefault(line.lineId(), 0) >= line.quantity());
    }
    private static String maskPhone(String phone) {
        if (phone == null || phone.length() < 7)
            return "";
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }
}
