package com.yifulu.market.cases;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.AuditAction;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPaySimulatorPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.service.WechatPaymentFactPolicy;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import java.util.function.BiConsumer;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Supplier;
import static com.yifulu.market.types.BusinessException.require;
/** 先持久化支付/退款意图，再在事务外调用渠道；验签结果以原渠道号提交本地事务。 */
public final class WechatPaymentCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final PaymentCases payments;
    private final AfterSalesCases after;
    private final WechatPayPort port;
    private final Supplier<Map<String, Integer>> compensationSweep;
    private static final Actor SYSTEM = new Actor("system:wechat");
    private static final long INFLIGHT_PREPAY_GUARD_SECONDS = 120L;

    public WechatPaymentCases(CaseSupport caseSupport, PaymentCases payments, AfterSalesCases after,
            WechatPayPort port) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, payments, after, port,
                (reconcilePayment, reconcileRefund) -> new WechatCompensationJob(
                        caseSupport, port, reconcilePayment, reconcileRefund)::sweep);
    }

    public WechatPaymentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            AfterSalesCases after,
            WechatPayPort port) {
        this(
                commandKernel,
                authorization,
                eventJournal,
                runtime,
                payments,
                after,
                port,
                (reconcilePayment, reconcileRefund) -> new WechatCompensationJob(runtime, port, reconcilePayment,
                        reconcileRefund)::sweep);
    }

    WechatPaymentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            AfterSalesCases after,
            WechatPayPort port,
            BiFunction<Consumer<PaymentOrder>, BiConsumer<RefundOrder, PaymentOrder>, Supplier<Map<String, Integer>>> compensationSweepFactory) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.payments = payments;
        this.after = after;
        this.port = port;
        this.compensationSweep = Objects.requireNonNull(compensationSweepFactory, "compensationSweepFactory")
                .apply(this::reconcilePayment, this::reconcileRefund);
    }
    public boolean enabled() {
        return port != null;
    }
    /** 仅演示：渠道为模拟器（LIVE_MODE=false 且显式开启）。模拟事实永远不是真实资金凭证。 */
    public boolean simulator() {
        return port instanceof WechatPaySimulatorPort;
    }
    private String out(String id) {
        return runtime.security().hash(id).substring(0, 32);
    }
    private String payerOpenId(UserAccount user) {
        if (user.openId() != null && !user.openId().isBlank())
            return user.openId();
        return simulator() ? "SIMULATED_OPENID_" + user.id() : user.openId();
    }
    private PaymentOrder authorized(Actor requestingActor, String id) {
        return runtime.uow().readOnly(tx -> {
            authorization.user(tx, requestingActor);
            var paymentOrder = tx.get(PaymentOrder.class, id);
            require(paymentOrder.ownerId().equals(requestingActor.userId())
                    || authorization.hasPlatformPermission(tx, requestingActor,
                            PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                    CommonErrorCode.NOT_FOUND);
            require(paymentOrder.isWechat(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            return paymentOrder;
        });
    }
    public WechatPayPort.Prepay prepare(Actor buyer, String paymentId) {
        var pPeek = authorized(buyer, paymentId);
        var request = runtime.uow().transact(tx -> {
            var actorUser = authorization.lockActiveUser(tx, buyer);
            var order = tx.getForUpdate(TradeOrder.class, pPeek.orderId());
            var paymentOrder = tx.getForUpdate(PaymentOrder.class, pPeek.id());
            authorization.owner(buyer, order);
            require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT && paymentOrder.isPending()
                    && runtime.now().isBefore(order.expiresAt())
                    && (simulator() || order.expiresAt().isAfter(runtime.now().plusSeconds(60))),
                    TradeErrorCode.ORDER_NOT_PAYABLE);
            var user = paymentOrder.ownerId().equals(actorUser.id())
                    ? actorUser
                    : tx.get(UserAccount.class, paymentOrder.ownerId());
            String openId = payerOpenId(user);
            require(openId != null && !openId.isBlank(), PaymentErrorCode.WECHAT_LOGIN_REQUIRED);
            var marked = paymentOrder.markPrepayRequested(runtime.now(), openId);
            if (marked != paymentOrder)
                tx.save(marked, paymentOrder.version());
            return new WechatPayPort.PayRequest(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                    out(paymentOrder.id()), paymentOrder.amountCents(), openId,
                    "易富路清仓/批发交易", order.expiresAt());
        });
        return port.prepay(request);
    }
    /** 仅演示：订单买家本人触发模拟渠道结果（SUCCESS|CLOSED|FAIL|PAYERROR），并经真实查单/事实校验链路同步本地状态，绝不直接改写 TradeOrder。 */
    public PaymentOrder simulate(Actor buyer, String paymentId, String outcome) {
        require(port instanceof WechatPaySimulatorPort, CommonErrorCode.NOT_FOUND);
        require(outcome != null && Set.of("SUCCESS", "CLOSED", "FAIL", "FAILURE", "PAYERROR").contains(outcome),
                CommonErrorCode.INVALID_SIMULATED_OUTCOME);
        record Target(PaymentOrder payment, TradeOrder order) {}
        var target = runtime.uow().readOnly(tx -> {
            authorization.user(tx, buyer);
            var payment = tx.get(PaymentOrder.class, paymentId);
            require(payment.ownerId().equals(buyer.userId()), CommonErrorCode.NOT_FOUND);
            require(payment.isWechat(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            var order = tx.get(TradeOrder.class, payment.orderId());
            authorization.owner(buyer, order);
            if (payment.isPaid()) {
                require(outcome.equals("SUCCESS"), PaymentErrorCode.WECHAT_ORDER_PAID);
                return new Target(payment, order);
            }
            if (outcome.equals("CLOSED")) {
                if (payment.isClosed() && order.stateEnum() == TradeOrderState.CANCELLED)
                    return new Target(payment, order);
                require((order.stateEnum() == TradeOrderState.PENDING_PAYMENT
                        || order.stateEnum() == TradeOrderState.CLOSING)
                        && payment.isPending(), TradeErrorCode.ORDER_NOT_PAYABLE);
                return new Target(payment, order);
            }
            require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT && payment.isPending()
                    && runtime.now().isBefore(order.expiresAt()), TradeErrorCode.ORDER_NOT_PAYABLE);
            return new Target(payment, order);
        });
        var paymentOrder = target.payment();
        if (paymentOrder.isClosed() && target.order().stateEnum().isCancelled())
            return paymentOrder;
        ((WechatPaySimulatorPort) port).simulatePayment(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                out(paymentOrder.id()), outcome);
        if (outcome.equals("CLOSED") && target.order().stateEnum() == TradeOrderState.CLOSING) {
            closeVerified(paymentOrder);
            return runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, paymentOrder.id()));
        }
        return query(buyer, paymentOrder.id());
    }
    public PaymentOrder query(Actor requestingActor, String id) {
        var paymentOrder = authorized(requestingActor, id);
        var fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
        return applyPayment(fact);
    }
    public PaymentOrder applyPayment(WechatPayPort.PaymentFact fact) {
        return runtime.uow().transact(tx -> {
            String id = tx.claimOwner("wxPayment", fact.outTradeNo())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            var peek = tx.get(PaymentOrder.class, id);
            validate(tx, peek, fact);
            if (fact.tradeState().equals("SUCCESS")) {
                require(fact.paidAt() != null && !fact.paidAt().isAfter(runtime.now().plusSeconds(300)),
                        PaymentErrorCode.WECHAT_PAYMENT_TIME_INVALID);
                tx.getForUpdate(UserAccount.class, peek.ownerId());
                tx.getForUpdate(TradeOrder.class, peek.orderId());
                var paymentOrder = tx.getForUpdate(PaymentOrder.class, id);
                validate(tx, paymentOrder, fact);
                if (paymentOrder.payerOpenId().isBlank() && fact.payerOpenId() != null
                        && !fact.payerOpenId().isBlank()) {
                    var withOpenId = paymentOrder.withPayerOpenId(fact.payerOpenId());
                    tx.save(withOpenId, paymentOrder.version());
                    paymentOrder = withOpenId;
                }
                boolean wasPending = !paymentOrder.isPaid();
                var next = payments.applyFact(tx, SYSTEM, paymentOrder, fact.totalCents(), fact.payeeRef(),
                        fact.transactionId(),
                        fact.paidAt());
                if (wasPending)
                    audit(tx, AuditAction.WECHAT_PAYMENT_VERIFIED, next);
                return next;
            }
            return peek;
        });
    }
    private void validate(ReadRepository tx, PaymentOrder payment, WechatPayPort.PaymentFact fact) {
        WechatPaymentFactPolicy.requireMatchingOrder(payment, fact, out(payment.id()));
        if ("SUCCESS".equals(fact.tradeState())) {
            require(fact.payerOpenId() != null && !fact.payerOpenId().isBlank(),
                    PaymentErrorCode.PAYMENT_PAYER_MISMATCH);
            String actualOpenId = fact.payerOpenId().strip();
            if (!payment.payerOpenId().isBlank()) {
                require(payment.payerOpenId().equals(actualOpenId), PaymentErrorCode.PAYMENT_PAYER_MISMATCH);
            } else {
                var payer = tx.get(UserAccount.class, payment.ownerId());
                if (!payer.login().startsWith("deleted_") || !payer.openId().isEmpty()) {
                    String expected = payerOpenId(payer);
                    require(expected != null && !expected.isBlank() && expected.equals(actualOpenId),
                            PaymentErrorCode.PAYMENT_PAYER_MISMATCH);
                }
            }
        }
    }
    public void notification(String accountKey, Map<String, String> headers, String body) {
        var n = port.notification(accountKey, headers, body);
        if (n.payment() != null)
            applyPayment(n.payment());
        else if (n.refund() != null)
            applyRefund(n.refund());
    }
    /** 关闭和再次查单必须都成功；任何未知结果都保留 CLOSING 与原库存占用。 */
    public TradeOrder close(Actor requestingActor, String id) {
        var paymentOrder = authorized(requestingActor, id);
        return closeVerified(paymentOrder);
    }
    private TradeOrder closeVerified(PaymentOrder paymentOrder) {
        var order = runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        require(order.stateEnum() == TradeOrderState.CLOSING, TradeErrorCode.ORDER_NOT_CLOSING);
        WechatPayPort.PaymentFact fact;
        try {
            fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
        } catch (BusinessException paymentQueryFailure) {
            if (simulator() && paymentQueryFailure.code().equals("WECHAT_HTTP_404")) {
                ((WechatPaySimulatorPort) port).sealUncreatedClosed(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                        out(paymentOrder.id()),
                        paymentOrder.amountCents());
                fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
            } else if (!simulator() && paymentQueryFailure.code().equals("WECHAT_HTTP_404")) {
                var currentSnap = runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, paymentOrder.id()));
                if (currentSnap.isPaid())
                    return runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
                if (currentSnap.prepayRequestedAt() != null
                        && runtime.now()
                                .isBefore(currentSnap.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS)))
                    throw new BusinessException(PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
                try {
                    port.close(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
                } catch (BusinessException closeEx) {
                    if (!closeEx.code().equals("WECHAT_HTTP_404"))
                        throw closeEx;
                }
                try {
                    fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
                } catch (BusinessException queryAgainEx) {
                    if (!queryAgainEx.code().equals("WECHAT_HTTP_404"))
                        throw queryAgainEx;
                    return closeUncreatedVerified(paymentOrder);
                }
            } else
                throw paymentQueryFailure;
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        }
        var initialFact = fact;
        runtime.uow().readOnly(tx -> {
            validate(tx, tx.get(PaymentOrder.class, paymentOrder.id()), initialFact);
            return null;
        });
        if (!fact.tradeState().equals("CLOSED")) {
            require(Set.of("NOTPAY", "PAYERROR").contains(fact.tradeState()), PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
            port.close(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
            fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        }
        require(fact.tradeState().equals("CLOSED"), PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
        var closedFact = fact;
        return runtime.uow().transact(tx -> {
            var currentOrder = tx.getForUpdate(TradeOrder.class, paymentOrder.orderId());
            var current = tx.getForUpdate(PaymentOrder.class, paymentOrder.id());
            validate(tx, current, closedFact);
            if (currentOrder.stateEnum().isCancelled())
                return currentOrder;
            require(current.isPending(), PaymentErrorCode.PAYMENT_STATE_CONFLICT);
            tx.save(current.close(), current.version());
            var next = payments.cancelAndRelease(tx, SYSTEM, currentOrder);
            audit(tx, AuditAction.WECHAT_ORDER_CLOSED, next);
            return next;
        });
    }
    private TradeOrder closeUncreatedVerified(PaymentOrder paymentOrder) {
        return runtime.uow().transact(tx -> {
            var currentOrder = tx.getForUpdate(TradeOrder.class, paymentOrder.orderId());
            var current = tx.getForUpdate(PaymentOrder.class, paymentOrder.id());
            if (currentOrder.stateEnum().isCancelled())
                return currentOrder;
            require(currentOrder.stateEnum() == TradeOrderState.CLOSING, TradeErrorCode.ORDER_NOT_CLOSING);
            require(current.isPending(), PaymentErrorCode.PAYMENT_STATE_CONFLICT);
            require(current.prepayRequestedAt() == null
                    || !runtime.now()
                            .isBefore(current.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS)),
                    PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
            tx.save(current.close(), current.version());
            var next = payments.cancelAndRelease(tx, SYSTEM, currentOrder);
            audit(tx, AuditAction.WECHAT_ORDER_CLOSED, next);
            return next;
        });
    }
    public RefundOrder executeRefund(Actor refundApprover, String refundId) {
        // 1. 事务内校验独立财务审批权限，并将待审退款单授权转为 EXECUTING
        var refund = runtime.uow().transact(tx -> {
            authorization.platform(tx, refundApprover, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
            var refundOrder = tx.getForUpdate(RefundOrder.class, refundId);
            after.requireIndependentApprover(tx, refundApprover, refundOrder);
            require(!refundOrder.isCancelled(), PaymentErrorCode.REFUND_CANCEL_STATE_CONFLICT);
            var paymentOrder = tx.get(PaymentOrder.class, refundOrder.paymentId());
            require(paymentOrder.isWechat() && paymentOrder.isPaid(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            if (refundOrder.isSucceeded())
                return refundOrder;
            require(!refundOrder.isAbnormal(), PaymentErrorCode.WECHAT_REFUND_ABNORMAL);
            if (refundOrder.isRequested()) {
                var authorized = refundOrder.authorize(refundApprover.userId(), runtime.now());
                tx.save(authorized, refundOrder.version());
                tx.claim("wxRefund", out(authorized.id()), authorized.id());
                tx.save(new AuditEntry(runtime.id("audit"), 0, refundApprover.userId(), authorized.merchantId(),
                        AuditAction.WECHAT_REFUND_AUTHORIZED.code(), Aggregate.typeCode(RefundOrder.class),
                        authorized.id(), "finance-maker-checker-approved", runtime.now()), -1);
                eventJournal.emit(tx, refundApprover, OutboxEventType.WECHAT_REFUND_AUTHORIZED, authorized);
                return authorized;
            }
            return refundOrder;
        });
        // 2. 事务外按最新状态直接返回、查单对账或向微信提交原路退款
        if (refund.isSucceeded())
            return refund;
        if (refund.isUnknown()) {
            var payment = runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, refund.paymentId()));
            reconcileRefund(refund, payment);
            return runtime.uow().readOnly(tx -> tx.get(RefundOrder.class, refund.id()));
        }
        return sendRefund(refund);
    }
    public RefundOrder resolveAbnormalRefund(Actor financeOperator, String idempotencyKey, String refundId,
            String offlineReference,
            long amountCents, Instant refundedAt) {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("refundId", refundId);
        payload.put("offlineReference", offlineReference);
        payload.put("amountCents", amountCents);
        payload.put("refundedAt", refundedAt == null ? null : refundedAt.toString());
        return commandKernel.write(financeOperator, CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE, idempotencyKey, payload,
                RefundOrder.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    authorization.lockActiveUser(tx, financeOperator);
                    String targetRefundId = Checks.text(refundId, "REFUND_ID", 100);
                    String normalizedRef = Checks.text(offlineReference, "OFFLINE_REFUND_REF", 160);
                    var rPeek = tx.get(RefundOrder.class, targetRefundId);
                    tx.getForUpdate(TradeOrder.class, rPeek.orderId());
                    var paymentOrder = tx.getForUpdate(PaymentOrder.class, rPeek.paymentId());
                    var refundOrder = tx.getForUpdate(RefundOrder.class, targetRefundId);
                    // 1. 校验已入账微信原单、异常退款状态与双人独立复核隔离
                    require(paymentOrder.isWechat() && paymentOrder.isPaid(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
                    after.requireIndependentApprover(tx, financeOperator, refundOrder);
                    if (refundOrder.authorizedBy() != null
                            && refundOrder.authorizedBy().equals(financeOperator.userId())) {
                        require(!refundOrder.requestedBy().isEmpty()
                                && authorization.hasPlatformPermission(tx, new Actor(refundOrder.requestedBy()),
                                        PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                                CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    }
                    require(refundOrder.isAbnormal(), PaymentErrorCode.REFUND_NOT_ABNORMAL);
                    if (runtime.settings().liveMode())
                        require(refundedAt != null, PaymentErrorCode.INVALID_REFUND_TIME);
                    if (refundedAt != null) {
                        require(!refundedAt.isAfter(runtime.now().plusSeconds(300)),
                                PaymentErrorCode.INVALID_REFUND_TIME);
                        require(paymentOrder.paidAt() == null || !refundedAt.isBefore(paymentOrder.paidAt()),
                                PaymentErrorCode.INVALID_REFUND_TIME);
                    }
                    // 2. 按银行线下结算通道收口并记账退款事实
                    Instant effectiveRefundedAt = refundedAt != null ? refundedAt : runtime.now();
                    var resolved = after.applyRefundFact(tx, financeOperator, refundOrder, amountCents, normalizedRef,
                            financeOperator.userId(), effectiveRefundedAt, PaymentChannel.BANK.name());
                    eventJournal.emit(tx, financeOperator, OutboxEventType.WECHAT_ABNORMAL_REFUND_RESOLVED_OFFLINE,
                            resolved);
                    return resolved;
                },
                (tx, committed) -> {
                    authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    after.requireIndependentApprover(tx, financeOperator, committed);
                    if (committed.authorizedBy() != null && committed.authorizedBy().equals(financeOperator.userId())) {
                        require(!committed.requestedBy().isEmpty()
                                && authorization.hasPlatformPermission(tx, new Actor(committed.requestedBy()),
                                        PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                                CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    }
                });
    }
    private RefundOrder sendRefund(RefundOrder refundOrder) {
        var request = runtime.uow().transact(tx -> {
            var current = tx.getForUpdate(RefundOrder.class, refundOrder.id());
            if (current.isSucceeded())
                return null;
            require(!current.isAbnormal(), PaymentErrorCode.WECHAT_REFUND_ABNORMAL);
            require(current.stateEnum().isInFlight(), PaymentErrorCode.REFUND_APPROVAL_REQUIRED);
            var paymentOrder = tx.get(PaymentOrder.class, current.paymentId());
            require(paymentOrder.isWechat() && paymentOrder.isPaid(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            tx.claim("wxRefund", out(current.id()), current.id());
            return new WechatPayPort.RefundRequest(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                    out(paymentOrder.id()), out(current.id()),
                    paymentOrder.amountCents(), current.amountCents(), paymentOrder.providerTradeNo());
        });
        if (request == null)
            return runtime.uow().readOnly(tx -> tx.get(RefundOrder.class, refundOrder.id()));
        // 同一 out_refund_no 的重复请求为同一退款意图；超时后仍不更换单号。
        try {
            return applyRefund(port.refund(request));
        } catch (BusinessException refundSubmissionFailure) {
            runtime.uow().transact(tx -> {
                var current = tx.getForUpdate(RefundOrder.class, refundOrder.id());
                if (!current.isSucceeded() && !current.isUnknown() && !current.isAbnormal()) {
                    var unk = current.unknown();
                    tx.save(unk, current.version());
                    eventJournal.emit(tx, SYSTEM, OutboxEventType.REFUND_RESULT_UNKNOWN, unk);
                }
                return null;
            });
            throw refundSubmissionFailure;
        }
    }
    private RefundOrder applyRefund(WechatPayPort.RefundFact refundFact) {
        return runtime.uow().transact(tx -> {
            String id = tx.claimOwner("wxRefund", refundFact.outRefundNo())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            var rPeek = tx.get(RefundOrder.class, id);
            tx.getForUpdate(TradeOrder.class, rPeek.orderId());
            var paymentOrder = tx.getForUpdate(PaymentOrder.class, rPeek.paymentId());
            var refundOrder = tx.getForUpdate(RefundOrder.class, id);
            // 1. 校验渠道退款回执与本地支付/退款单金额及流水号一致
            require(paymentOrder.isWechat() && paymentOrder.merchantId().equals(refundFact.merchantId())
                    && paymentOrder.payeeRef().equals(refundFact.payeeRef())
                    && out(paymentOrder.id()).equals(refundFact.outTradeNo())
                    && paymentOrder.providerTradeNo().equals(refundFact.transactionId())
                    && refundFact.totalCents() == paymentOrder.amountCents()
                    && refundFact.refundCents() == refundOrder.amountCents() && refundFact.currency().equals("CNY"),
                    PaymentErrorCode.REFUND_FACT_MISMATCH);
            // 2. 成功回执直接提交退款事实；异常/关闭终态落库 ABNORMAL 交财务收口
            if (refundFact.status().equals("SUCCESS")) {
                if (refundFact.refundedAt() != null) {
                    require(!refundFact.refundedAt().isAfter(runtime.now().plusSeconds(300)),
                            PaymentErrorCode.INVALID_REFUND_TIME);
                    require(paymentOrder.paidAt() == null || !refundFact.refundedAt().isBefore(paymentOrder.paidAt()),
                            PaymentErrorCode.INVALID_REFUND_TIME);
                }
                boolean wasPending = !refundOrder.isSucceeded();
                Instant refundedAt = refundFact.refundedAt() != null ? refundFact.refundedAt() : runtime.now();
                var next = after.applyRefundFact(tx, SYSTEM, refundOrder, refundFact.refundCents(),
                        refundFact.refundId(), null, refundedAt, PaymentChannel.WECHAT.name());
                if (wasPending)
                    audit(tx, AuditAction.WECHAT_REFUND_VERIFIED, next);
                return next;
            }
            if (!Set.of("PROCESSING", "ABNORMAL", "CLOSED").contains(refundFact.status()))
                throw new BusinessException(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN);
            if (!refundFact.status().equals("PROCESSING") && !refundOrder.isTerminal()
                    && (!refundOrder.isAbnormal()
                            || !refundOrder.providerStatus().equals(refundFact.status()))) {
                var next = refundOrder.abnormal(refundFact.status());
                tx.save(next, refundOrder.version());
                audit(tx, AuditAction.WECHAT_REFUND_ABNORMAL, next);
                eventJournal.emit(tx, SYSTEM, OutboxEventType.WECHAT_REFUND_ABNORMAL, next);
                runtime.log().warn("wechat.refund.abnormal", Map.of(
                        "refundId", next.id(),
                        "orderId", next.orderId(),
                        "paymentId", next.paymentId(),
                        "providerStatus", refundFact.status()));
                return next;
            }
            return refundOrder;
        });
    }
    private void reconcileRefund(RefundOrder refund, PaymentOrder payment) {
        try {
            applyRefund(port.queryRefund(payment.merchantId(), payment.payeeRef(), out(refund.id())));
        } catch (BusinessException e) {
            if (!e.code().equals("WECHAT_HTTP_404"))
                throw e;
            sendRefund(refund);
        }
    }
    private void audit(Repository tx, AuditAction action, Aggregate aggregate) {
        tx.save(new AuditEntry(runtime.id("audit"), 0, SYSTEM.userId(), aggregate.merchantId(), action.code(),
                Aggregate.typeCode(aggregate.getClass()),
                aggregate.id(),
                simulator() ? "simulated-provider-fact-demo-only-not-real-funds" : "verified-provider-fact",
                runtime.now()), -1);
    }
    private void reconcilePayment(PaymentOrder payment) {
        var order = runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, payment.orderId()));
        if (order.stateEnum() == TradeOrderState.CLOSING) {
            closeVerified(payment);
            return;
        }
        try {
            applyPayment(port.query(payment.merchantId(), payment.payeeRef(), out(payment.id())));
        } catch (BusinessException failure) {
            if (!failure.code().equals("WECHAT_HTTP_404"))
                throw failure;
        }
    }

    public Map<String, Integer> sweep() {
        return compensationSweep.get();
    }
}
