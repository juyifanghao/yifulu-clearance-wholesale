package com.yifulu.market.cases;

import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;

/** 退款确认、取消、独立审批隔离与退款事实结算协作者。 */
final class AfterSalesRefundFlow {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final Function<Repository, PaymentReservationRepository> reservations;
    private final AfterSalesReturnFlow returnFlow;

    AfterSalesRefundFlow(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            Function<Repository, PaymentReservationRepository> reservations,
            AfterSalesReturnFlow returnFlow) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.reservations = Objects.requireNonNull(reservations, "reservations");
        this.returnFlow = Objects.requireNonNull(returnFlow, "returnFlow");
    }

    RefundOrder confirmRefund(Actor refundApprover, String key, ScalarRequests.RefundConfirm command) {
        ScalarRequests.RefundConfirm normalized = command != null && command.externalReference() != null
                ? new ScalarRequests.RefundConfirm(command.refundId(), command.externalReference().trim(),
                        command.amountCents(),
                        command.refundedAt())
                : command;
        return commandKernel.write(refundApprover, CommandId.REFUND_CONFIRM, key, normalized, RefundOrder.class,
                tx -> authorization.platform(tx, refundApprover, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    Checks.notNull(normalized, "REFUND_CONFIRM");
                    String external = Checks.text(normalized.externalReference(), "REFUND_REFERENCE", 160);
                    var refundPeek = tx.get(RefundOrder.class, normalized.refundId());
                    tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, refundPeek.paymentId());
                    var refund = tx.getForUpdate(RefundOrder.class, normalized.refundId());
                    requireIndependentApprover(tx, refundApprover, refund);
                    require(payment.channelEnum() == PaymentChannel.BANK
                            || (!runtime.settings().liveMode() && payment.channelEnum() == PaymentChannel.TEST),
                            AfterSalesErrorCode.REFUND_CHANNEL_ADAPTER_REQUIRED);
                    if (payment.channelEnum() == PaymentChannel.BANK && runtime.settings().liveMode()) {
                        require(normalized.refundedAt() != null, PaymentErrorCode.INVALID_REFUND_TIME);
                    }
                    if (normalized.refundedAt() != null) {
                        require(!normalized.refundedAt().isAfter(runtime.now().plusSeconds(300)),
                                PaymentErrorCode.INVALID_REFUND_TIME);
                        require(payment.paidAt() == null || !normalized.refundedAt().isBefore(payment.paidAt()),
                                PaymentErrorCode.INVALID_REFUND_TIME);
                    }
                    Instant providerRefundedAt = normalized.refundedAt() != null
                            ? normalized.refundedAt()
                            : runtime.now();
                    return applyRefundFact(tx, refundApprover, refund, normalized.amountCents(), external,
                            refundApprover.userId(),
                            providerRefundedAt, payment.channel());
                }, (tx, committed) -> {
                    authorization.platform(tx, refundApprover, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    requireIndependentApprover(tx, refundApprover, committed);
                });
    }

    RefundOrder cancelRefund(Actor financeOperator, String key, ScalarRequests.RefundCancel command) {
        return commandKernel.write(financeOperator, CommandId.REFUND_CANCEL, key, command, RefundOrder.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    Checks.notNull(command, "REFUND_CANCEL");
                    String targetRefundId = Checks.text(command.refundId(), "REFUND_ID", 100);
                    String reason = Checks.text(command.reason(), "REASON", 1000);
                    RefundOrder refundPeek = tx.get(RefundOrder.class, targetRefundId);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
                    RefundOrder refund = tx.getForUpdate(RefundOrder.class, targetRefundId);
                    require(!refund.ownerId().equals(financeOperator.userId())
                            && !authorization.isMerchantMember(tx, financeOperator, refund.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    if (refund.stateEnum() == RefundOrderState.CANCELLED)
                        return refund;
                    RefundOrder cancelled = refund.cancel(financeOperator.userId(), runtime.now());
                    if (refund.afterSalesId() != null && !refund.afterSalesId().isBlank()) {
                        AfterSalesCase afterSalesCase = tx.getForUpdate(AfterSalesCase.class, refund.afterSalesId());
                        tx.save(order.budget(order.refundBudget().release(afterSalesCase.allocation())),
                                order.version());
                        AfterSalesCase.TimelineEntry entry = AfterSalesCase.TimelineEntry.of(
                                runtime.now(), financeOperator.userId(),
                                AfterSalesActorRole.PLATFORM, AfterSalesTimelineAction.REFUND_CANCELLED,
                                AfterSalesState.CLOSED, reason);
                        AfterSalesCase closedCase = afterSalesCase.cancelRefund(entry);
                        tx.save(closedCase, afterSalesCase.version());
                        eventJournal.emit(tx, financeOperator, OutboxEventType.AFTER_SALES_CLOSED, closedCase);
                    } else {
                        RefundBudget budget = order.refundBudget();
                        RefundBudget.Allocation allocation = new RefundBudget.Allocation(
                                budget.heldQty(), budget.heldCents(), budget.freightHeld());
                        tx.save(order.budget(budget.release(allocation)), order.version());
                    }
                    tx.save(cancelled, refund.version());
                    eventJournal.recordReview(tx, financeOperator, cancelled.merchantId(),
                            Aggregate.typeCode(RefundOrder.class), cancelled.id(), refund.version(),
                            "REFUND_CANCELLED", reason, refund);
                    eventJournal.emit(tx, financeOperator, OutboxEventType.REFUND_CANCELLED, cancelled);
                    return cancelled;
                }, (tx, committed) -> {
                    authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    require(!committed.ownerId().equals(financeOperator.userId())
                            && !authorization.isMerchantMember(tx, financeOperator, committed.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                });
    }

    void requireIndependentApprover(ReadRepository tx, Actor refundApprover, RefundOrder refund) {
        require(!refund.ownerId().equals(refundApprover.userId())
                && !authorization.isMerchantMember(tx, refundApprover, refund.merchantId()),
                CommonErrorCode.MAKER_CHECKER_REQUIRED);
        require(refund.requestedBy().isEmpty() || !refund.requestedBy().equals(refundApprover.userId()),
                CommonErrorCode.MAKER_CHECKER_REQUIRED);
        if (refund.requestedBy().isEmpty() && refund.afterSalesId() != null && !refund.afterSalesId().isBlank()) {
            tx.find(AfterSalesCase.class, refund.afterSalesId()).ifPresent(afterCase -> {
                String latestRequester = null;
                for (var entry : afterCase.timeline()) {
                    if (AfterSalesCase.ACTION_REFUND_REQUESTED.equals(entry.action())) {
                        latestRequester = entry.actorId();
                    }
                }
                if (latestRequester != null) {
                    require(!latestRequester.equals(refundApprover.userId()), CommonErrorCode.MAKER_CHECKER_REQUIRED);
                }
            });
        }
    }

    RefundOrder applyRefundFact(
            Repository tx,
            Actor recordingActor,
            RefundOrder refund,
            long amount,
            String external,
            String directApproverId,
            Instant providerRefundedAt,
            String settlementChannel) {
        external = Checks.text(external, "REFUND_REFERENCE", 160);
        // 1. 按固定锁序锁定订单/支付单/退款单，校验三方归属一致并唯一认领外部退款流水号
        TradeOrder order = tx.getForUpdate(TradeOrder.class, refund.orderId());
        PaymentOrder payment = tx.getForUpdate(PaymentOrder.class, refund.paymentId());
        refund = tx.getForUpdate(RefundOrder.class, refund.id());
        require(amount == refund.amountCents() && order.id().equals(payment.orderId())
                && order.merchantId().equals(payment.merchantId()) && order.merchantId().equals(refund.merchantId())
                && order.ownerId().equals(payment.ownerId()) && order.ownerId().equals(refund.ownerId()),
                PaymentErrorCode.REFUND_FACT_MISMATCH);
        String effectiveChannel = settlementChannel != null && !settlementChannel.isBlank()
                ? settlementChannel.strip().toUpperCase(Locale.ROOT)
                : payment.channel();
        String claimRef = effectiveChannel.equals("WECHAT") ? external : external.toUpperCase(Locale.ROOT);
        tx.claim("refundProvider",
                runtime.security().hash(effectiveChannel + ":" + payment.payeeRef() + ":" + claimRef),
                refund.id());
        if (refund.stateEnum() == RefundOrderState.SUCCEEDED) {
            require(effectiveChannel.equals("WECHAT")
                    ? external.equals(refund.providerRefundNo())
                    : external.equalsIgnoreCase(refund.providerRefundNo()),
                    AfterSalesErrorCode.REFUND_REFERENCE_MISMATCH);
            return refund;
        }

        // 2. 落定退款单渠道/直核确认事实，并扣减支付单已退余额
        Instant now = runtime.now();
        Instant effectiveRefundedAt = providerRefundedAt != null ? providerRefundedAt : now;
        RefundOrder confirmedRefund = directApproverId != null
                ? refund.confirm(external, amount, now, directApproverId, effectiveRefundedAt, effectiveChannel)
                : refund.confirmChannel(external, amount, now, effectiveRefundedAt);
        tx.save(payment.refund(confirmedRefund.amountCents()), payment.version());
        TradeOrder updatedOrder;

        // 3. 分支 A（售后退款）：结算履约来源池、返仓额度、清仓停售及包裹扣减，并推进售后单至 REFUNDED
        if (refund.afterSalesId() != null) {
            AfterSalesCase afterSalesCase = tx.getForUpdate(AfterSalesCase.class, refund.afterSalesId());
            require(afterSalesCase.orderId().equals(order.id()) && afterSalesCase.ownerId().equals(order.ownerId())
                    && afterSalesCase.merchantId().equals(order.merchantId()), PaymentErrorCode.REFUND_FACT_MISMATCH);
            Map<String, Integer> confirmedQuantities = afterSalesCase.allocation().quantities();
            var byShipment = new TreeMap<String, Map<String, Integer>>();
            var pending = new TreeMap<String, RefundBudget.PendingLine>();
            AfterSalesCase.ParcelRefundFact parcelFact = null;
            RefundFulfillmentAllocation fulfillment = RefundFulfillmentAllocation.empty();
            if (afterSalesCase.typeEnum().isRefundOnly()) {
                AfterSalesCase.RefundTarget target = afterSalesCase.refundTarget();
                var shipments = OrderShipments.list(tx, order);
                if (order.delivery().method() == DeliveryMethod.SHIP)
                    parcelFact = OrderShipments.captureRefundFact(tx, order, afterSalesCase, effectiveRefundedAt,
                            target == null ? confirmedQuantities.keySet() : target.inTransit().keySet(), shipments);
                if (target == null) {
                    var historical = HistoricalRefundAllocation.plan(tx, runtime.codec(), order, afterSalesCase,
                            shipments, AfterSalesCases.listOpenCasesForOrder(tx, order), parcelFact);
                    fulfillment = historical.fulfillment();
                    pending.putAll(historical.pending());
                    byShipment.putAll(historical.parcels());
                } else {
                    fulfillment = returnFlow.settleReservedPreReceipt(tx, order, afterSalesCase);
                    var transit = new TreeMap<>(target.inTransit());
                    for (var entry : target.inTransit().entrySet()) {
                        String line = entry.getKey();
                        String shipmentId = target.shipmentByLine().get(line);
                        if (parcelFact != null && !parcelFact.includes(line, shipmentId)) {
                            transit.remove(line);
                            pending.put(line, RefundBudget.PendingLine.conflicting(entry.getValue()));
                        } else if (parcelFact == null || !parcelFact.unordered().contains(shipmentId)) {
                            byShipment.computeIfAbsent(shipmentId, ignored -> new TreeMap<>())
                                    .put(line, entry.getValue());
                        }
                    }
                    fulfillment = new RefundFulfillmentAllocation(fulfillment.unshippedByLine(), transit,
                            fulfillment.cancelledPickupByLine(), fulfillment.cancelledByShipment());
                }
            }
            returnFlow.recordReturnAllowance(tx, order, afterSalesCase.typeEnum().isReturnRefund()
                    ? confirmedQuantities
                    : fulfillment.unshippedByLine());
            if (afterSalesCase.typeEnum().isReturnRefund()) {
                returnFlow.suspendClearanceListingsOnReturn(tx, recordingActor, order, confirmedQuantities);
            }
            if (parcelFact != null)
                parcelFact = parcelFact.settled(fulfillment.inTransitByLine(), byShipment);
            RefundBudget confirmedBudget = order.refundBudget().confirm(
                    afterSalesCase.allocation(),
                    fulfillment.unshippedByLine(),
                    fulfillment.inTransitByLine()).withPending(afterSalesCase.id(), pending);
            for (var parcel : byShipment.entrySet()) {
                Shipment shipment = tx.getForUpdate(Shipment.class, parcel.getKey());
                require(returnFlow.sameOrder(order, shipment), SharedDomainErrorCode.INVALID_REFUND_SHIPMENT);
                tx.save(shipment.refundInTransit(parcel.getValue()), shipment.version());
            }
            for (var cancelEntry : fulfillment.cancelledByShipment().entrySet()) {
                Shipment shipment = tx.getForUpdate(Shipment.class, cancelEntry.getKey());
                Shipment updatedShipment = shipment.reduceOrCancelReadyPickup(cancelEntry.getValue());
                if (updatedShipment != shipment) {
                    tx.save(updatedShipment, shipment.version());
                    if (updatedShipment.stateEnum() == ShipmentState.CANCELLED) {
                        eventJournal.emit(tx, recordingActor, OutboxEventType.PICKUP_CANCELLED, updatedShipment);
                    }
                }
            }
            updatedOrder = returnFlow.applyWithRemainingSources(tx, order, confirmedBudget,
                    fulfillment.cancelledPickupByLine(),
                    confirmedQuantities.keySet());
            tx.save(updatedOrder, order.version());
            AfterSalesCase.TimelineEntry entry = AfterSalesCase.TimelineEntry.of(
                    runtime.now(),
                    recordingActor.userId(),
                    recordingActor.userId().startsWith("system") ? "SYSTEM" : "PLATFORM",
                    AfterSalesTimelineAction.REFUND_CONFIRMED,
                    AfterSalesState.REFUNDED,
                    external);
            tx.save(afterSalesCase.refunded(entry).withSettlementFacts(parcelFact, fulfillment.unshippedByLine()),
                    afterSalesCase.version());
        } else {
            // 4. 分支 B（迟到异常收款全额冲正）：订单闭环为 CANCELLED/REFUNDED_EXCEPTION 并释放库存预占
            RefundBudget budget = order.refundBudget();
            RefundBudget.Allocation allocation = new RefundBudget.Allocation(
                    budget.heldQty(), budget.heldCents(), budget.freightHeld());
            updatedOrder = order.exceptionRefunded(budget.confirm(allocation));
            tx.save(updatedOrder, order.version());
            PaymentReservationRepository inventory = reservations.apply(tx);
            var hold = inventory.lock(order.id());
            if (hold.isReserved())
                inventory.release(hold);
        }

        // 5. 同步代发对账结算、微信发货状态与关联开票申请（已开票标记待红冲，待开票自动退回）
        returnFlow.syncSupplierDispatchOnRefund(tx, recordingActor, updatedOrder);
        WechatShippingSyncCases.refreshLastShipmentAfterRefund(tx, order, updatedOrder, now);
        tx.save(confirmedRefund, refund.version());
        reconcileInvoiceOnRefund(tx, recordingActor, order, confirmedRefund);
        // 已出库并签收的退货/破损退款不自动恢复库存，返仓再售须经独立质检上架流程；未出库或未核销自提退款已原位还原在库可售数。
        eventJournal.emit(tx, recordingActor, OutboxEventType.REFUND_CONFIRMED, confirmedRefund);
        return confirmedRefund;
    }

    private void reconcileInvoiceOnRefund(
            Repository tx, Actor recordingActor, TradeOrder order, RefundOrder confirmedRefund) {
        tx.findForUpdate(InvoiceRequest.class, InvoiceCases.invoiceIdForOrder(order.id()))
                .ifPresent(invoice -> {
                    if (invoice.stateEnum() == InvoiceRequestState.ISSUED
                            || invoice.stateEnum() == InvoiceRequestState.RED_FLUSH_REQUIRED) {
                        var flagged = invoice.requireRedFlush("订单退款触发待红冲:" + confirmedRefund.id(), runtime.now());
                        tx.save(flagged, invoice.version());
                        eventJournal.emit(tx, recordingActor, OutboxEventType.INVOICE_RED_FLUSH_REQUIRED, flagged);
                    } else if (invoice.stateEnum() == InvoiceRequestState.REQUESTED) {
                        var rejected = invoice.reject("订单发生退款，原开票申请已自动退回:" + confirmedRefund.id(), runtime.now());
                        tx.save(rejected, invoice.version());
                        eventJournal.emit(tx, recordingActor, OutboxEventType.INVOICE_REJECTED, rejected);
                    }
                });
    }
}
