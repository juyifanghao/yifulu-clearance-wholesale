package com.yifulu.market.cases.aftersales;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.merchant.SupplierDispatchSettlement;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.cases.trade.OrderShipments;
import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.AttributeRefundSourceRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.RefundCancelRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.aftersales.service.RefundTargetPolicy;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 售后申请、审核仲裁、争议撤回、退货检验与退款全生命周期用例编排。 */
@Service
public class AfterSalesCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final AfterSalesReturnFlow returnFlow;
    private final AfterSalesRefundFlow refundFlow;

    public AfterSalesCases(
            CaseSupport caseSupport, Function<Repository, PaymentReservationRepository> reservations) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, reservations);
    }

    @Autowired
    public AfterSalesCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            Function<Repository, PaymentReservationRepository> reservations) {
        this(
                commandKernel,
                authorization,
                eventJournal,
                runtime,
                reservations,
                (tx, actor, updatedOrder) -> SupplierDispatchSettlement.onRefund(eventJournal, tx, actor,
                        updatedOrder));
    }

    public AfterSalesCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            Function<Repository, PaymentReservationRepository> reservations,
            AfterSalesReturnFlow.RefundDispatchSync refundDispatchSync) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        var requiredReservations = Objects.requireNonNull(reservations, "reservations");
        this.returnFlow = new AfterSalesReturnFlow(
                this.commandKernel, this.authorization, this.eventJournal, this.runtime, refundDispatchSync);
        this.refundFlow = new AfterSalesRefundFlow(
                this.commandKernel,
                this.authorization,
                this.eventJournal,
                this.runtime,
                requiredReservations,
                this.returnFlow);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "OpenAfterSalesCase")
    public AfterSalesCase open(Actor buyer, String key, AfterSalesOpenRequestDTO command) {
        return commandKernel.write(buyer, CommandId.AFTERSALES_OPEN, key, command.fingerprintFields(),
                AfterSalesCase.class,
                tx -> authorization.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    // 1. 锁活买家与交易订单，并校验实付状态、售后类型与退款件数
                    authorization.lockActiveUser(tx, buyer);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    order.requirePaid();
                    AfterSalesType afterSalesType = AfterSalesType.parse(command.type());
                    require(command.quantities() != null && !command.quantities().isEmpty(),
                            TradeErrorCode.EMPTY_REFUND);

                    // 2. 校验售后举证材料归属及用途，按订单领域规则核验运费退款资格
                    CommandValidation validation = runtime.validation();
                    validation.evidence(tx, buyer, command.evidenceIds());
                    for (String id : command.evidenceIds())
                        require(runtime.evidenceStore().getById(id).purposeEnum().isAfterSales(),
                                OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
                    boolean refundFreight = command.includeFreight() && order.freightCents() > 0;
                    if (refundFreight) {
                        order.requireEligibleForFreightRefund(command.quantities());
                    }

                    // 3. 汇总在途包裹余量，校验退款来源池容量并冻结订单退款预算
                    List<AfterSalesCase> activeCases = listOpenCasesForOrder(tx, order);
                    var shipments = !order.shipped().isEmpty()
                            ? OrderShipments.list(tx, order)
                            : List.<Shipment>of();
                    var inTransitByLine = new TreeMap<String, Map<String, Integer>>();
                    for (String lineId : command.quantities().keySet()) {
                        require(lineId != null, TradeErrorCode.INVALID_ORDER_LINE);
                        inTransitByLine.put(lineId,
                                OrderShipments.remainingInTransitByShipment(order, shipments, lineId));
                    }
                    AfterSalesCase.RefundTarget target = RefundTargetPolicy.reserve(
                            order, activeCases, inTransitByLine, command.quantities(),
                            afterSalesType.name(),
                            command.refundPool(), command.shipmentId());
                    RefundBudget refundBudget = order.refundBudget();
                    RefundBudget.Reserved reserved = refundBudget.reserve(order.lines(), command.quantities(),
                            refundFreight,
                            order.freightCents());
                    TradeOrder updatedOrder = order.budget(reserved.budget());
                    tx.save(updatedOrder, order.version());

                    // 4. 通过领域工厂创建 APPLIED 售后单并写入首条时间线
                    Instant openedAt = runtime.now();
                    AfterSalesCase openedCase = AfterSalesCase.open(
                            runtime.id("as"),
                            buyer.userId(),
                            order.merchantId(),
                            order.id(),
                            afterSalesType,
                            reserved.allocation(),
                            command.reason(),
                            command.evidenceIds(),
                            target,
                            openedAt,
                            openedAt.plus(runtime.settings().afterSalesReviewTtl()));
                    tx.save(openedCase, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.AFTER_SALES_OPENED, openedCase);
                    return openedCase;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReviewAfterSales")
    public AfterSalesCase review(Actor reviewer, String key, AfterSalesReviewRequestDTO command) {
        return commandKernel.write(reviewer, CommandId.AFTERSALES_REVIEW, key, command.fingerprintFields(),
                AfterSalesCase.class,
                tx -> {
                    var after = tx.get(AfterSalesCase.class, command.afterSalesId());
                    returnFlow.authorizeReviewer(tx, reviewer, after, after.stateEnum() == AfterSalesState.DISPUTED);
                }, tx -> {
                    // 1. 驳回路径可能终结关闭并释放预算，须先锁订单再锁售后单（保持固定锁顺序防死锁）
                    AfterSalesCase casePeek = tx.get(AfterSalesCase.class, command.afterSalesId());
                    TradeOrder lockedOrder = !command.approve()
                            ? tx.getForUpdate(TradeOrder.class, casePeek.orderId())
                            : null;
                    AfterSalesCase currentCase = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    boolean isPlatform = currentCase.stateEnum() == AfterSalesState.DISPUTED;
                    returnFlow.authorizeReviewer(tx, reviewer, currentCase, isPlatform);

                    // 2. 推导审核/仲裁动作并执行领域状态流转
                    AfterSalesCase.TimelineEntry entry = AfterSalesCase.TimelineEntry.of(
                            runtime.now(),
                            reviewer.userId(),
                            isPlatform ? AfterSalesActorRole.PLATFORM : AfterSalesActorRole.MERCHANT,
                            resolveReviewTimelineAction(isPlatform, command.approve()),
                            currentCase.stateEnum(),
                            command.reason());
                    AfterSalesCase reviewedCase = currentCase.review(command.approve(), command.reason(),
                            runtime.now().plus(runtime.settings().afterSalesReviewTtl()), entry,
                            command.returnDisposition());

                    // 3. 若仲裁驳回进入 CLOSED 终态，立即释放该笔售后占用的退款预算
                    if (reviewedCase.stateEnum() == AfterSalesState.CLOSED) {
                        TradeOrder order = lockedOrder;
                        tx.save(order.budget(order.refundBudget().release(currentCase.allocation())), order.version());
                    }
                    tx.save(reviewedCase, currentCase.version());
                    eventJournal.emit(tx, reviewer,
                            resolveReviewEventType(command.approve(), reviewedCase.stateEnum()), reviewedCase);
                    return reviewedCase;
                }, (tx, decision) -> authorizeReviewReplay(tx, reviewer, decision));
    }

    private static AfterSalesTimelineAction resolveReviewTimelineAction(boolean isPlatform, boolean approve) {
        if (isPlatform) {
            return approve
                    ? AfterSalesTimelineAction.PLATFORM_ARBITRATED_APPROVE
                    : AfterSalesTimelineAction.PLATFORM_ARBITRATED_REJECT;
        }
        return approve
                ? AfterSalesTimelineAction.MERCHANT_APPROVED
                : AfterSalesTimelineAction.MERCHANT_REJECTED;
    }

    private static OutboxEventType resolveReviewEventType(boolean approve, AfterSalesState reviewedState) {
        if (approve) {
            return OutboxEventType.AFTER_SALES_APPROVED;
        }
        return reviewedState == AfterSalesState.CLOSED
                ? OutboxEventType.AFTER_SALES_CLOSED
                : OutboxEventType.AFTER_SALES_REJECTED;
    }

    private void authorizeReviewReplay(ReadRepository tx, Actor reviewer, AfterSalesCase decision) {
        var current = tx.get(AfterSalesCase.class, decision.id());
        var history = decision.timeline();
        if (history.isEmpty()) {
            // Pre-timeline ReviewAfterSales receipts: the merchant reviewed APPLIED v0 once.
            // Each later review followed reviewer REJECTED -> DISPUTED pair (decision v3, v5, ...).
            long version = decision.version();
            require(version >= 1 && version % 2 == 1
                    && EnumSet.of(AfterSalesState.REJECTED, AfterSalesState.APPROVED,
                            AfterSalesState.RETURN_REQUIRED).contains(decision.stateEnum()),
                    CommonErrorCode.FORBIDDEN);
            returnFlow.authorizeReviewer(tx, reviewer, current, version > 1);
            return;
        }
        // The winning decision may have closed the dispute. Its timeline identifies
        // the reviewing side; membership, independence and permissions come from this snapshot.
        var decisionEntry = history.get(history.size() - 1);
        require(decisionEntry.actorId().equals(reviewer.userId())
                && AfterSalesActorRole.isReviewer(decisionEntry.actorRole()), CommonErrorCode.FORBIDDEN);
        returnFlow.authorizeReviewer(tx, reviewer, current,
                AfterSalesActorRole.isPlatform(decisionEntry.actorRole()));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "DisputeAfterSales")
    public AfterSalesCase dispute(Actor buyer, String key, AfterSalesDisputeRequestDTO command) {
        return commandKernel.write(buyer, CommandId.AFTERSALES_DISPUTE, key, command, AfterSalesCase.class,
                tx -> authorization.owner(buyer, tx.get(AfterSalesCase.class, command.afterSalesId())), tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    require(runtime.now().isBefore(old.reviewDeadline()), AfterSalesErrorCode.DISPUTE_WINDOW_EXPIRED);
                    var entry = AfterSalesCase.TimelineEntry.of(runtime.now(), buyer.userId(),
                            AfterSalesActorRole.BUYER,
                            AfterSalesTimelineAction.BUYER_DISPUTED,
                            AfterSalesState.DISPUTED, command.reason());
                    var next = old.dispute(command.reason(), entry);
                    tx.save(next, old.version());
                    eventJournal.emit(tx, buyer, OutboxEventType.TRADE_DISPUTE_OPENED, next);
                    return next;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "WithdrawAfterSales")
    public AfterSalesCase withdraw(Actor buyer, String key, AfterSalesIdRequestDTO command) {
        return commandKernel.write(buyer, CommandId.AFTERSALES_WITHDRAW, key, command, AfterSalesCase.class,
                tx -> authorization.owner(buyer, tx.get(AfterSalesCase.class, command.afterSalesId())), tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    var peek = tx.get(AfterSalesCase.class, command.afterSalesId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    var entry = AfterSalesCase.TimelineEntry.of(runtime.now(), buyer.userId(),
                            AfterSalesActorRole.BUYER,
                            AfterSalesTimelineAction.BUYER_WITHDREW,
                            AfterSalesState.CLOSED, "买家主动撤回售后申请");
                    var next = old.withdraw(entry);
                    tx.save(order.budget(order.refundBudget().release(old.allocation())), order.version());
                    tx.save(next, old.version());
                    eventJournal.emit(tx, buyer, OutboxEventType.AFTER_SALES_CLOSED, next);
                    return next;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "SubmitReturnShipment")
    public AfterSalesCase returnGoods(Actor buyer, String key, ReturnGoodsRequestDTO command) {
        return returnFlow.returnGoods(buyer, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "InspectReturnedGoods")
    public AfterSalesCase inspect(Actor returnInspector, String key, ReturnInspectRequestDTO command) {
        return returnFlow.inspect(returnInspector, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RequestRefund")
    public RefundOrder requestRefund(Actor refundRequester, String key, AfterSalesIdRequestDTO command) {
        return commandKernel.write(refundRequester, CommandId.REFUND_REQUEST, key, command, RefundOrder.class, tx -> {
            var after = tx.get(AfterSalesCase.class, command.afterSalesId());
            if (authorization.hasMerchantPermission(tx, refundRequester, after.merchantId(),
                    PermissionCatalog.MERCHANT_REFUND_REQUEST)) {
                require(!after.ownerId().equals(refundRequester.userId()), CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            } else {
                authorization.platform(tx, refundRequester, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                require(!after.ownerId().equals(refundRequester.userId())
                        && !authorization.isMerchantMember(tx, refundRequester, after.merchantId()),
                        CommonErrorCode.MAKER_CHECKER_REQUIRED);
            }
        }, tx -> {
            AfterSalesCase afterSalesCase = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
            String refundId = "refund_" + afterSalesCase.id();
            var previous = tx.find(RefundOrder.class, refundId);
            if (previous.isPresent())
                return previous.get();
            TradeOrder order = tx.get(TradeOrder.class, afterSalesCase.orderId());
            PaymentOrder payment = tx.get(PaymentOrder.class, "pay_" + order.id());
            require(payment.stateEnum() == PaymentOrderState.SUCCEEDED, PaymentErrorCode.PAYMENT_NOT_CONFIRMED);
            require(afterSalesCase.allocation().total() > 0
                    && afterSalesCase.allocation().total() <= payment.amountCents() - payment.refundedCents(),
                    SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED);
            AfterSalesActorRole role = authorization.hasMerchantPermission(
                    tx, refundRequester, afterSalesCase.merchantId(), PermissionCatalog.MERCHANT_REFUND_REQUEST)
                            ? AfterSalesActorRole.MERCHANT
                            : AfterSalesActorRole.PLATFORM;
            AfterSalesCase.TimelineEntry entry = AfterSalesCase.TimelineEntry.of(
                    runtime.now(), refundRequester.userId(), role,
                    AfterSalesTimelineAction.REFUND_REQUESTED, AfterSalesState.REFUNDING,
                    refundId);
            AfterSalesCase pendingCase = afterSalesCase.refundRequested(entry);
            RefundOrder refund = RefundOrder.requested(
                    refundId,
                    afterSalesCase.ownerId(),
                    afterSalesCase.merchantId(),
                    afterSalesCase.orderId(),
                    payment.id(),
                    afterSalesCase.id(),
                    afterSalesCase.allocation().total(),
                    refundRequester.userId());
            tx.save(refund, -1);
            tx.save(pendingCase, afterSalesCase.version());
            eventJournal.emit(tx, refundRequester, OutboxEventType.REFUND_REQUESTED, refund);
            return refund;
        });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReverseLatePayment")
    public RefundOrder resolveLatePayment(Actor financeOperator, String key, LatePaymentRefundRequestDTO command) {
        return commandKernel.write(financeOperator, CommandId.PAYMENT_REVERSE_LATE, key, command, RefundOrder.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    Checks.text(command.reason(), "REASON", 1000);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    require(order.stateEnum().isPaymentException(), AfterSalesErrorCode.ORDER_NOT_PAYMENT_EXCEPTION);
                    require(!order.ownerId().equals(financeOperator.userId())
                            && !authorization.isMerchantMember(tx, financeOperator, order.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    String id = "late_" + order.id();
                    var previous = tx.findForUpdate(RefundOrder.class, id);
                    if (previous.isPresent() && !previous.get().isCancelled())
                        return previous.get();
                    if (previous.isPresent()) {
                        id = "late_" + order.id() + "_" + runtime.id("retry");
                    }
                    require(order.refundBudget().held() == 0, AfterSalesErrorCode.REFUND_IN_PROGRESS);
                    var payment = tx.get(PaymentOrder.class, "pay_" + order.id());
                    require(payment.stateEnum() == PaymentOrderState.SUCCEEDED, PaymentErrorCode.PAYMENT_NOT_CONFIRMED);
                    var qty = new TreeMap<String, Integer>();
                    order.lines().forEach(line -> qty.put(line.lineId(), line.quantity()));
                    var allocation = order.refundBudget().reserve(order.lines(), qty, order.freightCents() > 0,
                            order.freightCents());
                    tx.save(order.budget(allocation.budget()), order.version());
                    var refund = RefundOrder.requested(id, order.ownerId(), order.merchantId(), order.id(),
                            payment.id(), null, order.totalCents(), financeOperator.userId());
                    tx.save(refund, -1);
                    eventJournal.emit(tx, financeOperator, OutboxEventType.LATE_PAYMENT_REFUND_REQUESTED, refund);
                    return refund;
                }, (tx, committed) -> {
                    authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    require(!committed.ownerId().equals(financeOperator.userId())
                            && !authorization.isMerchantMember(tx, financeOperator, committed.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ConfirmRefundFact")
    public RefundOrder confirmRefund(Actor refundApprover, String key, RefundConfirmRequestDTO command) {
        return refundFlow.confirmRefund(refundApprover, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "CancelRefundOrder")
    public RefundOrder cancelRefund(Actor financeOperator, String key, RefundCancelRequestDTO command) {
        return refundFlow.cancelRefund(financeOperator, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "AttributeRefundSource")
    public AfterSalesCase attributeRefundSource(
            Actor operator, String key, AttributeRefundSourceRequestDTO command) {
        return returnFlow.attributeRefundSource(operator, key, command);
    }

    public void requireIndependentApprover(ReadRepository tx, Actor refundApprover, RefundOrder refund) {
        refundFlow.requireIndependentApprover(tx, refundApprover, refund);
    }

    public RefundOrder applyRefundFact(
            Repository tx,
            Actor recordingActor,
            RefundOrder refund,
            long amount,
            String external,
            String directApproverId,
            Instant providerRefundedAt,
            String settlementChannel) {
        return refundFlow.applyRefundFact(
                tx, recordingActor, refund, amount, external, directApproverId, providerRefundedAt, settlementChannel);
    }

    public static List<AfterSalesCase> listOpenCasesForOrder(ReadRepository tx, TradeOrder order) {
        var result = new ArrayList<AfterSalesCase>();
        String cursor = null;
        do {
            var page = tx.query(AfterSalesCase.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), null, cursor, 100));
            for (var afterSales : page) {
                if (afterSales.orderId().equals(order.id()) && !afterSales.isTerminal()) {
                    result.add(afterSales);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return result;
    }
}
