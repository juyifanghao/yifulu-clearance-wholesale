package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.operations.model.aggregate.Records.OutboxEvent;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 微信小程序发货信息异步同步用例。
 * 1. Outbox 消费阶段（事务内）仅创建幂等同步单，不执行任何网络请求；
 * 2. sweep 阶段在事务外调用 WechatShippingPort，再以短事务落库 SYNCED / FAILED / DEAD；
 * 3. 支持财务/运维在补齐凭证或排障后手动重试失败/跳过的记录。
 */
public final class WechatShippingSyncCases {
    private static final Actor SYSTEM = new Actor("system-wechat-shipping");
    private final CaseSupport caseSupport;
    private final WechatShippingPort port;

    public WechatShippingSyncCases(CaseSupport support, WechatShippingPort port) {
        this.caseSupport = support;
        this.port = port;
    }

    public boolean configured() {
        return port != null && port.configured();
    }

    public boolean simulator() {
        return port != null && port.simulator();
    }

    /** 由 ReliabilityJobs.dispatch() 在事务内调用：仅为 GoodsShipped / GoodsHandedOver / ShipmentTrackingCorrected 幂等入队，绝不发起外呼。 */
    public void enqueueFromOutbox(Repository tx, OutboxEvent event) {
        if (!Set.of("GoodsShipped", "GoodsHandedOver", "ShipmentTrackingCorrected").contains(event.eventType())) {
            return;
        }
        var shipmentOpt = tx.find(Shipment.class, event.aggregateId());
        if (shipmentOpt.isEmpty())
            return;
        var shipment = shipmentOpt.get();
        String syncId = WechatShippingSync.idForShipment(shipment.id());
        String expressCompany = shipment.method() == DeliveryMethod.PICKUP
                ? ""
                : WechatShippingSync.resolveExpressCompany(shipment.carrierCode(), shipment.carrier());
        var existingOpt = tx.find(WechatShippingSync.class, syncId);
        if (existingOpt.isPresent()) {
            if (event.eventType().equals("ShipmentTrackingCorrected")) {
                var existing = existingOpt.get();
                if (!existing.expressCompany().equals(expressCompany)
                        || !existing.trackingNo().equals(shipment.trackingNo())) {
                    var updated = existing.updateCorrectedTracking(expressCompany, shipment.trackingNo(),
                            caseSupport.now());
                    tx.save(updated, existing.version());
                }
            }
            return;
        }

        var paymentOpt = tx.find(PaymentOrder.class, "pay_" + shipment.orderId());
        int logisticsType = shipment.method() == DeliveryMethod.PICKUP ? 4 : 1;
        String paymentId = paymentOpt.map(PaymentOrder::id).orElse("");
        String txId = paymentOpt
                .map(paymentOrder -> paymentOrder.providerTradeNo() == null ? "" : paymentOrder.providerTradeNo())
                .orElse("");
        String snapshottedOpenId = paymentOpt.map(PaymentOrder::payerOpenId).filter(v -> !v.isBlank()).orElse("");
        if (snapshottedOpenId.isEmpty()) {
            snapshottedOpenId = tx.find(UserAccount.class, shipment.ownerId())
                    .map(u -> u.openId() == null ? "" : u.openId().strip())
                    .orElse("");
        }
        if (snapshottedOpenId.isEmpty() && simulator()) {
            snapshottedOpenId = "sim_openid_" + shipment.ownerId();
        }

        String initialState;
        String note = "";
        boolean simTx = txId.startsWith("SIMULATED_");
        if (paymentOpt.isEmpty()
                || !paymentOpt.get().channel().equals("WECHAT")
                || !paymentOpt.get().state().equals("SUCCEEDED")
                || txId.isBlank()
                || (simTx && !simulator())) {
            initialState = "SKIPPED_NON_WECHAT";
            note = "非真实微信支付订单，无需上报微信发货信息";
        } else if (!configured()) {
            initialState = "SKIPPED_NOT_CONFIGURED";
            note = "未配置小程序发货上报凭证（WECHAT_SHIPPING_UPLOAD_ENABLED）";
        } else {
            initialState = "PENDING";
        }

        var sync = new WechatShippingSync(
                syncId, 0, shipment.ownerId(), shipment.merchantId(), shipment.orderId(), shipment.id(),
                paymentId, txId, logisticsType, expressCompany, shipment.trackingNo(),
                initialState, 0, note, "", caseSupport.now(), null, caseSupport.now(), snapshottedOpenId);
        tx.save(sync, -1);
    }

    /** Reserve one version in a short transaction before any external upload. */
    public Map<String, Integer> sweep() {
        int synced = 0, failed = 0, skipped = 0;
        if (!configured())
            return Map.of("synced", 0, "failed", 0, "skipped", 0);
        for (String state : List.of("PENDING", "FAILED")) {
            var candidates = JobScan.due(caseSupport.uow, WechatShippingSync.class, state, caseSupport.now(),
                    WechatShippingSync::nextAttemptAt, 50, 500);
            for (var item : candidates) {
                JobProgress.advanced();
                String outcome;
                try {
                    outcome = deliver(item.id());
                } catch (RuntimeException error) {
                    // A failed acknowledgment commit leaves the durable attempt reserved for investigation.
                    caseSupport.log.error("job.wechat_shipping.item_failed", Map.of("syncId", item.id()), error);
                    failed++;
                    continue;
                }
                switch (outcome) {
                    case "SYNCED" -> synced++;
                    case "FAILED", "DEAD" -> failed++;
                    default -> skipped++;
                }
            }
        }
        return Map.of("synced", synced, "failed", failed, "skipped", skipped);
    }

    private String deliver(String syncId) {
        var prepared = caseSupport.uow.transact(tx -> prepareUpload(tx, syncId));
        if (prepared == null)
            return "SKIPPED";
        WechatShippingPort.UploadResult result;
        try {
            result = port.upload(prepared.command());
        } catch (RuntimeException error) {
            caseSupport.log.error("job.wechat_shipping.outcome_unknown", Map.of("syncId", syncId), error);
            result = null;
        }
        var reply = result;
        return caseSupport.uow.transact(tx -> finish(tx, syncId, prepared, reply));
    }

    private String finish(Repository tx, String syncId, PreparedUpload prepared,
            WechatShippingPort.UploadResult reply) {
        var sent = prepared.command();
        var order = tx.getForUpdate(TradeOrder.class, sent.orderId());
        var current = tx.getForUpdate(WechatShippingSync.class, syncId);
        boolean unknown = reply == null || !reply.accepted() && reply.errCode() == -1 && !simulator();
        if (!current.isCurrentUpload(prepared.attempt())) {
            if (unknown || reply.accepted())
                requeueStaleReport(tx, order, current, sent);
            return "SKIPPED";
        }

        var now = caseSupport.now();
        if (unknown) {
            var next = current.awaitVerification(now);
            tx.save(next, current.version());
            caseSupport.emit(tx, SYSTEM, "WechatShippingSyncDead", next);
            return next.state();
        }
        if (!reply.accepted()) {
            var next = current.markFailed("WECHAT_ERR_" + reply.errCode() + ":" + reply.errMsg(), now);
            tx.save(next, current.version());
            if (next.state().equals("DEAD"))
                caseSupport.emit(tx, SYSTEM, "WechatShippingSyncDead", next);
            return next.state();
        }
        var next = current.markSynced(reply.providerTraceId(), now, sent.splitDelivery());
        tx.save(next, current.version());
        caseSupport.emit(tx, SYSTEM, "WechatShippingSynced", next);
        if (current.repairRequiredAfterUpload()
                || !sent.allDelivered() && goodsDispatched(order)
                        && siblingsSynced(tx, OrderShipments.list(tx, order), current.shipmentId())) {
            tx.save(next.updateCorrectedTracking(next.expressCompany(), next.trackingNo(), now), next.version());
        }
        return next.state();
    }

    public WechatShippingSync retry(Actor financeOperator, String key, ScalarRequests.WechatShippingRetry command) {
        return caseSupport.write(financeOperator, "RetryWechatShippingSync", key, command, WechatShippingSync.class,
                tx -> caseSupport.platform(tx, financeOperator, "platform.payment.verify"),
                tx -> {
                    require(configured(), "WECHAT_SHIPPING_NOT_CONFIGURED");
                    var current = tx.getForUpdate(WechatShippingSync.class,
                            Checks.text(command.syncId(), "WECHAT_SHIPPING_SYNC", 100));
                    var reset = current.resetForRetry(caseSupport.now());
                    tx.save(reset, current.version());
                    caseSupport.emit(tx, financeOperator, "WechatShippingRetryQueued", reset);
                    return reset;
                });
    }

    private record PreparedUpload(WechatShippingSync attempt, WechatShippingPort.UploadCommand command) {}

    private PreparedUpload prepareUpload(Repository tx, String syncId) {
        var syncOpt = tx.findForUpdate(WechatShippingSync.class, syncId);
        if (syncOpt.isEmpty())
            return null;
        var sync = syncOpt.get();
        if (!Set.of("PENDING", "FAILED").contains(sync.state()) || sync.nextAttemptAt().isAfter(caseSupport.now()))
            return null;
        if (sync.uploadInProgress()) {
            var unknown = sync.awaitVerification(caseSupport.now());
            tx.save(unknown, sync.version());
            caseSupport.emit(tx, SYSTEM, "WechatShippingSyncDead", unknown);
            return null;
        }
        var order = tx.get(TradeOrder.class, sync.orderId());
        var buyer = tx.get(UserAccount.class, sync.buyerUserId());
        String payerOpenId = !sync.payerOpenId().isBlank() ? sync.payerOpenId() : "";
        if (payerOpenId.isBlank()) {
            String targetPayId = !sync.paymentId().isBlank() ? sync.paymentId() : "pay_" + sync.orderId();
            payerOpenId = tx.find(PaymentOrder.class, targetPayId)
                    .map(PaymentOrder::payerOpenId)
                    .filter(v -> !v.isBlank())
                    .orElse("");
        }
        if (payerOpenId.isBlank()) {
            payerOpenId = buyer.openId();
        }
        if ((payerOpenId == null || payerOpenId.isBlank()) && simulator()) {
            payerOpenId = "sim_openid_" + buyer.id();
        }
        if (payerOpenId == null || payerOpenId.isBlank()) {
            return null;
        }
        var shipments = OrderShipments.list(tx, order);
        boolean allDelivered = goodsDispatched(order) && siblingsSynced(tx, shipments, sync.shipmentId());
        boolean splitDelivery = sync.logisticsType() != 4
                && (sync.reportedSplitDelivery() || !allDelivered || shipments.size() > 1);
        String itemDesc = order.lines().get(0).title();
        if (order.lines().size() > 1)
            itemDesc = itemDesc + " 等" + order.lines().size() + "项商品";
        if (itemDesc.length() > 120)
            itemDesc = itemDesc.substring(0, 120);
        String maskedPhone = maskPhone(order.delivery().phone());
        var started = sync.beginUpload(splitDelivery, caseSupport.now());
        tx.save(started, sync.version());
        return new PreparedUpload(started, new WechatShippingPort.UploadCommand(
                order.id(), sync.shipmentId(), sync.transactionId(), payerOpenId,
                sync.logisticsType(), sync.expressCompany(), sync.trackingNo(),
                itemDesc, maskedPhone, allDelivered, splitDelivery, caseSupport.now()));
    }

    private static boolean siblingsSynced(ReadRepository tx, List<Shipment> shipments, String shipmentId) {
        return shipments.stream().filter(shipment -> !shipment.id().equals(shipmentId))
                .allMatch(shipment -> tx.find(WechatShippingSync.class, WechatShippingSync.idForShipment(shipment.id()))
                        .map(other -> other.state().equals("SYNCED")).orElse(false));
    }

    private void requeueStaleReport(Repository tx, TradeOrder order, WechatShippingSync current,
            WechatShippingPort.UploadCommand sent) {
        if (!Set.of("PENDING", "FAILED", "SYNCED").contains(current.state()))
            return;
        if (!current.trackingNo().equals(sent.trackingNo()) || !current.expressCompany().equals(sent.expressCompany())
                || !sent.allDelivered() && goodsDispatched(order)
                        && siblingsSynced(tx, OrderShipments.list(tx, order), current.shipmentId())) {
            // An older write can reach the channel while the corrected upload is still outstanding.
            // Flag that attempt for a final repair without opening its reservation to another worker.
            var next = current.uploadInProgress()
                    ? current.requireRepairAfterUpload()
                    : current.updateCorrectedTracking(current.expressCompany(), current.trackingNo(),
                            caseSupport.now());
            tx.save(next, current.version());
        }
    }

    static void refreshLastShipmentAfterRefund(Repository tx, TradeOrder previous, TradeOrder updated,
            java.time.Instant now) {
        if (goodsDispatched(previous) || !goodsDispatched(updated))
            return;
        var shipments = OrderShipments.list(tx, updated);
        if (shipments.isEmpty())
            return;
        for (var shipment : shipments) {
            var existing = tx.find(WechatShippingSync.class, WechatShippingSync.idForShipment(shipment.id()));
            if (existing.isEmpty() || !Set.of("PENDING", "FAILED", "SYNCED").contains(existing.get().state()))
                return;
        }
        String lastSyncId = WechatShippingSync.idForShipment(shipments.get(shipments.size() - 1).id());
        var sync = tx.getForUpdate(WechatShippingSync.class, lastSyncId);
        // Until every sibling is acknowledged the wire command remains partial.
        if (sync.uploadInProgress() && !siblingsSynced(tx, shipments, sync.shipmentId()))
            return;
        tx.save(sync.requeueFinalDelivery(now), sync.version());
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
