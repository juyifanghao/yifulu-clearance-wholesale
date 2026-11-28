package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 先持久化支付/退款意图，再在事务外调用渠道；验签结果以原渠道号提交本地事务。 */
public final class WechatPaymentCases {
    private final CaseSupport caseSupport;
    private final PaymentCases payments;
    private final AfterSalesCases after;
    private final WechatPayPort port;
    private static final Actor SYSTEM = new Actor("system:wechat");
    private static final long INFLIGHT_PREPAY_GUARD_SECONDS = 120L;
    public WechatPaymentCases(CaseSupport caseSupport, PaymentCases payments, AfterSalesCases after,
            WechatPayPort port) {
        this.caseSupport = caseSupport;
        this.payments = payments;
        this.after = after;
        this.port = port;
    }
    public boolean enabled() {
        return port != null;
    }
    /** 仅演示：渠道为模拟器（LIVE_MODE=false 且显式开启）。模拟事实永远不是真实资金凭证。 */
    public boolean simulator() {
        return port instanceof WechatPaySimulatorPort;
    }
    private String out(String id) {
        return caseSupport.security.hash(id).substring(0, 32);
    }
    private String payerOpenId(UserAccount user) {
        if (user.openId() != null && !user.openId().isBlank())
            return user.openId();
        return simulator() ? "SIMULATED_OPENID_" + user.id() : user.openId();
    }
    private PaymentOrder authorized(Actor requestingActor, String id) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, requestingActor);
            var paymentOrder = tx.get(PaymentOrder.class, id);
            require(paymentOrder.ownerId().equals(requestingActor.userId())
                    || caseSupport.hasPlatformPermission(tx, requestingActor, "platform.payment.verify"),
                    "NOT_FOUND");
            require(paymentOrder.channel().equals("WECHAT"), "NOT_WECHAT_PAYMENT");
            return paymentOrder;
        });
    }
    public WechatPayPort.Prepay prepare(Actor buyer, String paymentId) {
        var pPeek = authorized(buyer, paymentId);
        var request = caseSupport.uow.transact(tx -> {
            var actorUser = caseSupport.lockActiveUser(tx, buyer);
            var order = tx.getForUpdate(TradeOrder.class, pPeek.orderId());
            var paymentOrder = tx.getForUpdate(PaymentOrder.class, pPeek.id());
            caseSupport.owner(buyer, order);
            require(order.state().equals("PENDING_PAYMENT") && paymentOrder.state().equals("PENDING")
                    && caseSupport.now().isBefore(order.expiresAt())
                    && (simulator() || order.expiresAt().isAfter(caseSupport.now().plusSeconds(60))),
                    "ORDER_NOT_PAYABLE");
            var user = paymentOrder.ownerId().equals(actorUser.id())
                    ? actorUser
                    : tx.get(UserAccount.class, paymentOrder.ownerId());
            String openId = payerOpenId(user);
            require(openId != null && !openId.isBlank(), "WECHAT_LOGIN_REQUIRED");
            var marked = paymentOrder.markPrepayRequested(caseSupport.now(), openId);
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
        require(port instanceof WechatPaySimulatorPort, "NOT_FOUND");
        require(outcome != null && Set.of("SUCCESS", "CLOSED", "FAIL", "FAILURE", "PAYERROR").contains(outcome),
                "INVALID_SIMULATED_OUTCOME");
        record Target(PaymentOrder payment, TradeOrder order) {}
        var target = caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, buyer);
            var payment = tx.get(PaymentOrder.class, paymentId);
            require(payment.ownerId().equals(buyer.userId()), "NOT_FOUND");
            require(payment.channel().equals("WECHAT"), "NOT_WECHAT_PAYMENT");
            var order = tx.get(TradeOrder.class, payment.orderId());
            caseSupport.owner(buyer, order);
            if (payment.state().equals("SUCCEEDED")) {
                require(outcome.equals("SUCCESS"), "WECHAT_ORDER_PAID");
                return new Target(payment, order);
            }
            if (outcome.equals("CLOSED")) {
                if (payment.state().equals("CLOSED") && order.state().equals("CANCELLED"))
                    return new Target(payment, order);
                require((order.state().equals("PENDING_PAYMENT") || order.state().equals("CLOSING"))
                        && payment.state().equals("PENDING"), "ORDER_NOT_PAYABLE");
                return new Target(payment, order);
            }
            require(order.state().equals("PENDING_PAYMENT") && payment.state().equals("PENDING")
                    && caseSupport.now().isBefore(order.expiresAt()), "ORDER_NOT_PAYABLE");
            return new Target(payment, order);
        });
        var paymentOrder = target.payment();
        if (paymentOrder.state().equals("CLOSED") && target.order().state().equals("CANCELLED"))
            return paymentOrder;
        ((WechatPaySimulatorPort) port).simulatePayment(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                out(paymentOrder.id()), outcome);
        if (outcome.equals("CLOSED") && target.order().state().equals("CLOSING")) {
            closeVerified(paymentOrder);
            return caseSupport.uow.readOnly(tx -> tx.get(PaymentOrder.class, paymentOrder.id()));
        }
        return query(buyer, paymentOrder.id());
    }
    public PaymentOrder query(Actor requestingActor, String id) {
        var paymentOrder = authorized(requestingActor, id);
        var fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
        return applyPayment(fact);
    }
    public PaymentOrder applyPayment(WechatPayPort.PaymentFact fact) {
        return caseSupport.uow.transact(tx -> {
            String id = tx.claimOwner("wxPayment", fact.outTradeNo())
                    .orElseThrow(() -> new BusinessException("NOT_FOUND"));
            var peek = tx.get(PaymentOrder.class, id);
            validate(tx, peek, fact);
            if (fact.tradeState().equals("SUCCESS")) {
                require(fact.paidAt() != null && !fact.paidAt().isAfter(caseSupport.now().plusSeconds(300)),
                        "WECHAT_PAYMENT_TIME_INVALID");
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
                boolean wasPending = !paymentOrder.state().equals("SUCCEEDED");
                var next = payments.applyFact(tx, SYSTEM, paymentOrder, fact.totalCents(), fact.payeeRef(),
                        fact.transactionId(),
                        fact.paidAt());
                if (wasPending)
                    audit(tx, "WechatPaymentVerified", next);
                return next;
            }
            return peek;
        });
    }
    private void validate(ReadRepository tx, PaymentOrder paymentOrder, WechatPayPort.PaymentFact paymentFact) {
        require(paymentOrder.channel().equals("WECHAT") && paymentOrder.merchantId().equals(paymentFact.merchantId())
                && paymentOrder.payeeRef().equals(paymentFact.payeeRef())
                && out(paymentOrder.id()).equals(paymentFact.outTradeNo())
                && paymentFact.tradeState() != null && !paymentFact.tradeState().isBlank(), "PAYMENT_FACT_MISMATCH");
        if ("SUCCESS".equals(paymentFact.tradeState())) {
            require(paymentOrder.amountCents() == paymentFact.totalCents() && "CNY".equals(paymentFact.currency()),
                    "PAYMENT_FACT_MISMATCH");
            var user = tx.get(UserAccount.class, paymentOrder.ownerId());
            if (user.login().startsWith("deleted_") && user.openId().isEmpty()) {
                require(paymentFact.payerOpenId() != null && !paymentFact.payerOpenId().isBlank(),
                        "PAYMENT_PAYER_MISMATCH");
            } else {
                require(Objects.equals(payerOpenId(user), paymentFact.payerOpenId()), "PAYMENT_PAYER_MISMATCH");
            }
        } else {
            if (paymentFact.totalCents() > 0)
                require(paymentOrder.amountCents() == paymentFact.totalCents(), "PAYMENT_FACT_MISMATCH");
            if (paymentFact.currency() != null && !paymentFact.currency().isBlank())
                require("CNY".equals(paymentFact.currency()), "PAYMENT_FACT_MISMATCH");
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
        var order = caseSupport.uow.readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        require(order.state().equals("CLOSING"), "ORDER_NOT_CLOSING");
        WechatPayPort.PaymentFact fact;
        try {
            fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
        } catch (BusinessException e) {
            if (simulator() && e.code().equals("WECHAT_HTTP_404")) {
                ((WechatPaySimulatorPort) port).sealUncreatedClosed(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                        out(paymentOrder.id()),
                        paymentOrder.amountCents());
                fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
            } else if (!simulator() && e.code().equals("WECHAT_HTTP_404")) {
                var currentSnap = caseSupport.uow.readOnly(tx -> tx.get(PaymentOrder.class, paymentOrder.id()));
                if (currentSnap.state().equals("SUCCEEDED"))
                    return caseSupport.uow.readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
                if (currentSnap.prepayRequestedAt() != null
                        && caseSupport.now()
                                .isBefore(currentSnap.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS)))
                    throw new BusinessException("PAYMENT_RESULT_UNKNOWN");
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
                throw e;
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return caseSupport.uow.readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        }
        var initialFact = fact;
        caseSupport.uow.readOnly(tx -> {
            validate(tx, tx.get(PaymentOrder.class, paymentOrder.id()), initialFact);
            return null;
        });
        if (!fact.tradeState().equals("CLOSED")) {
            require(Set.of("NOTPAY", "PAYERROR").contains(fact.tradeState()), "PAYMENT_RESULT_UNKNOWN");
            port.close(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
            fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), out(paymentOrder.id()));
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return caseSupport.uow.readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        }
        require(fact.tradeState().equals("CLOSED"), "PAYMENT_RESULT_UNKNOWN");
        var closedFact = fact;
        return caseSupport.uow.transact(tx -> {
            var currentOrder = tx.getForUpdate(TradeOrder.class, paymentOrder.orderId());
            var current = tx.getForUpdate(PaymentOrder.class, paymentOrder.id());
            validate(tx, current, closedFact);
            if (currentOrder.state().equals("CANCELLED"))
                return currentOrder;
            require(current.state().equals("PENDING"), "PAYMENT_STATE_CONFLICT");
            tx.save(current.close(), current.version());
            var next = payments.cancelAndRelease(tx, SYSTEM, currentOrder);
            audit(tx, "WechatOrderClosed", next);
            return next;
        });
    }
    private TradeOrder closeUncreatedVerified(PaymentOrder paymentOrder) {
        return caseSupport.uow.transact(tx -> {
            var currentOrder = tx.getForUpdate(TradeOrder.class, paymentOrder.orderId());
            var current = tx.getForUpdate(PaymentOrder.class, paymentOrder.id());
            if (currentOrder.state().equals("CANCELLED"))
                return currentOrder;
            require(currentOrder.state().equals("CLOSING"), "ORDER_NOT_CLOSING");
            require(current.state().equals("PENDING"), "PAYMENT_STATE_CONFLICT");
            require(current.prepayRequestedAt() == null
                    || !caseSupport.now()
                            .isBefore(current.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS)),
                    "PAYMENT_RESULT_UNKNOWN");
            tx.save(current.close(), current.version());
            var next = payments.cancelAndRelease(tx, SYSTEM, currentOrder);
            audit(tx, "WechatOrderClosed", next);
            return next;
        });
    }
    public RefundOrder executeRefund(Actor refundApprover, String refundId) {
        var refund = caseSupport.uow.transact(tx -> {
            caseSupport.platform(tx, refundApprover, "platform.payment.verify");
            var refundOrder = tx.getForUpdate(RefundOrder.class, refundId);
            require(!refundOrder.ownerId().equals(refundApprover.userId())
                    && !caseSupport.isMerchantMember(tx, refundApprover, refundOrder.merchantId()),
                    "MAKER_CHECKER_REQUIRED");
            if (refundOrder.state().equals("REQUESTED") || refundOrder.authorizedBy() == null) {
                after.requireIndependentApprover(tx, refundApprover, refundOrder);
            }
            var paymentOrder = tx.get(PaymentOrder.class, refundOrder.paymentId());
            require(paymentOrder.channel().equals("WECHAT") && paymentOrder.state().equals("SUCCEEDED"),
                    "NOT_WECHAT_PAYMENT");
            if (refundOrder.state().equals("SUCCEEDED"))
                return refundOrder;
            require(!refundOrder.state().equals("ABNORMAL"), "WECHAT_REFUND_ABNORMAL");
            if (refundOrder.state().equals("REQUESTED")) {
                var authorized = refundOrder.authorize(refundApprover.userId(), caseSupport.now());
                tx.save(authorized, refundOrder.version());
                tx.claim("wxRefund", out(authorized.id()), authorized.id());
                tx.save(new AuditEntry(caseSupport.id("audit"), 0, refundApprover.userId(), authorized.merchantId(),
                        "WechatRefundAuthorized", Aggregate.typeCode(RefundOrder.class), authorized.id(),
                        "finance-maker-checker-approved", caseSupport.now()), -1);
                caseSupport.emit(tx, refundApprover, "WechatRefundAuthorized", authorized);
                return authorized;
            }
            return refundOrder;
        });
        if (refund.state().equals("SUCCEEDED"))
            return refund;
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
        return caseSupport.write(financeOperator, "WechatAbnormalRefundResolvedOffline", idempotencyKey, payload,
                RefundOrder.class,
                tx -> caseSupport.platform(tx, financeOperator, "platform.payment.verify"), tx -> {
                    caseSupport.lockActiveUser(tx, financeOperator);
                    String targetRefundId = Checks.text(refundId, "REFUND_ID", 100);
                    String normalizedRef = Checks.text(offlineReference, "OFFLINE_REFUND_REF", 160);
                    var rPeek = tx.get(RefundOrder.class, targetRefundId);
                    tx.getForUpdate(TradeOrder.class, rPeek.orderId());
                    var paymentOrder = tx.getForUpdate(PaymentOrder.class, rPeek.paymentId());
                    var refundOrder = tx.getForUpdate(RefundOrder.class, targetRefundId);
                    require(paymentOrder.channel().equals("WECHAT") && paymentOrder.state().equals("SUCCEEDED"),
                            "NOT_WECHAT_PAYMENT");
                    after.requireIndependentApprover(tx, financeOperator, refundOrder);
                    require(refundOrder.state().equals("ABNORMAL"), "REFUND_NOT_ABNORMAL");
                    if (caseSupport.settings.liveMode())
                        require(refundedAt != null, "INVALID_REFUND_TIME");
                    if (refundedAt != null) {
                        require(!refundedAt.isAfter(caseSupport.now().plusSeconds(300)), "INVALID_REFUND_TIME");
                        require(paymentOrder.paidAt() == null || !refundedAt.isBefore(paymentOrder.paidAt()),
                                "INVALID_REFUND_TIME");
                    }
                    Instant effectiveRefundedAt = refundedAt != null ? refundedAt : caseSupport.now();
                    var resolved = after.applyRefundFact(tx, financeOperator, refundOrder, amountCents, normalizedRef,
                            effectiveRefundedAt);
                    caseSupport.emit(tx, financeOperator, "WechatAbnormalRefundResolvedOffline", resolved);
                    return resolved;
                });
    }
    private RefundOrder sendRefund(RefundOrder refundOrder) {
        var request = caseSupport.uow.transact(tx -> {
            var current = tx.getForUpdate(RefundOrder.class, refundOrder.id());
            if (current.state().equals("SUCCEEDED"))
                return null;
            require(!current.state().equals("ABNORMAL"), "WECHAT_REFUND_ABNORMAL");
            require(current.state().equals("EXECUTING") || current.state().equals("UNKNOWN"),
                    "REFUND_APPROVAL_REQUIRED");
            var paymentOrder = tx.get(PaymentOrder.class, current.paymentId());
            require(paymentOrder.channel().equals("WECHAT") && paymentOrder.state().equals("SUCCEEDED"),
                    "NOT_WECHAT_PAYMENT");
            tx.claim("wxRefund", out(current.id()), current.id());
            return new WechatPayPort.RefundRequest(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                    out(paymentOrder.id()), out(current.id()),
                    paymentOrder.amountCents(), current.amountCents(), paymentOrder.providerTradeNo());
        });
        if (request == null)
            return caseSupport.uow.readOnly(tx -> tx.get(RefundOrder.class, refundOrder.id()));
        // 同一 out_refund_no 的重复请求为同一退款意图；超时后仍不更换单号。
        try {
            return applyRefund(port.refund(request));
        } catch (BusinessException e) {
            caseSupport.uow.transact(tx -> {
                var current = tx.getForUpdate(RefundOrder.class, refundOrder.id());
                if (!current.state().equals("SUCCEEDED") && !current.state().equals("UNKNOWN")
                        && !current.state().equals("ABNORMAL")) {
                    var unk = current.unknown();
                    tx.save(unk, current.version());
                    caseSupport.emit(tx, SYSTEM, "RefundResultUnknown", unk);
                }
                return null;
            });
            throw e;
        }
    }
    private RefundOrder applyRefund(WechatPayPort.RefundFact refundFact) {
        return caseSupport.uow.transact(tx -> {
            String id = tx.claimOwner("wxRefund", refundFact.outRefundNo())
                    .orElseThrow(() -> new BusinessException("NOT_FOUND"));
            var rPeek = tx.get(RefundOrder.class, id);
            tx.getForUpdate(TradeOrder.class, rPeek.orderId());
            var paymentOrder = tx.getForUpdate(PaymentOrder.class, rPeek.paymentId());
            var refundOrder = tx.getForUpdate(RefundOrder.class, id);
            require(paymentOrder.channel().equals("WECHAT") && paymentOrder.merchantId().equals(refundFact.merchantId())
                    && paymentOrder.payeeRef().equals(refundFact.payeeRef())
                    && out(paymentOrder.id()).equals(refundFact.outTradeNo())
                    && paymentOrder.providerTradeNo().equals(refundFact.transactionId())
                    && refundFact.totalCents() == paymentOrder.amountCents()
                    && refundFact.refundCents() == refundOrder.amountCents() && refundFact.currency().equals("CNY"),
                    "REFUND_FACT_MISMATCH");
            if (refundFact.status().equals("SUCCESS")) {
                boolean wasPending = !refundOrder.state().equals("SUCCEEDED");
                Instant refundedAt = refundFact.refundedAt() != null ? refundFact.refundedAt() : caseSupport.now();
                var next = after.applyRefundFact(tx, SYSTEM, refundOrder, refundFact.refundCents(),
                        refundFact.refundId(), refundedAt);
                if (wasPending)
                    audit(tx, "WechatRefundVerified", next);
                return next;
            }
            if (!Set.of("PROCESSING", "ABNORMAL", "CLOSED").contains(refundFact.status()))
                throw new BusinessException("WECHAT_REFUND_STATE_UNKNOWN");
            if (!refundFact.status().equals("PROCESSING") && !refundOrder.state().equals("SUCCEEDED")
                    && !refundOrder.state().equals("ABNORMAL")) {
                var next = refundOrder.abnormal();
                tx.save(next, refundOrder.version());
                audit(tx, "WechatRefundAbnormal", next);
                caseSupport.emit(tx, SYSTEM, "WechatRefundAbnormal", next);
                caseSupport.log.warn("wechat.refund.abnormal", Map.of(
                        "refundId", next.id(),
                        "orderId", next.orderId(),
                        "paymentId", next.paymentId(),
                        "providerStatus", refundFact.status()));
                return next;
            }
            return refundOrder;
        });
    }
    private void audit(Repository tx, String action, Aggregate aggregate) {
        tx.save(new AuditEntry(caseSupport.id("audit"), 0, SYSTEM.userId(), aggregate.merchantId(), action,
                Aggregate.typeCode(aggregate.getClass()),
                aggregate.id(),
                simulator() ? "simulated-provider-fact-demo-only-not-real-funds" : "verified-provider-fact",
                caseSupport.now()), -1);
    }
    private String paymentCursor = null, executingRefundCursor = null, unknownRefundCursor = null;
    /** 持久化意图扫描，可被多实例重复执行；外部原单号幂等、本地事务/CAS去重。只扫描已获财务授权(EXECUTING/UNKNOWN)的微信退款，绝不绕过审批触发 REQUESTED 退款。 */
    public synchronized Map<String, Integer> sweep() {
        int checked = 0, failures = 0;
        var ps = caseSupport.uow.readOnly(
                tx -> tx.query(PaymentOrder.class, new Repository.Query(null, null, "PENDING", paymentCursor, 20)));
        paymentCursor = ps.size() == 20 ? ps.get(ps.size() - 1).id() : null;
        for (var paymentOrder : ps)
            if (paymentOrder.channel().equals("WECHAT")
                    && port.configured(paymentOrder.merchantId(), paymentOrder.payeeRef())) {
                try {
                    var order = caseSupport.uow.readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
                    if (order.state().equals("CLOSING"))
                        closeVerified(paymentOrder);
                    else {
                        try {
                            applyPayment(port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                                    out(paymentOrder.id())));
                        } catch (BusinessException e) {
                            if (!e.code().equals("WECHAT_HTTP_404"))
                                throw e;
                        }
                    }
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
            }
        var executingRefunds = caseSupport.uow.readOnly(tx -> tx.query(RefundOrder.class,
                new Repository.Query(null, null, "EXECUTING", executingRefundCursor, 20)));
        executingRefundCursor = executingRefunds.size() == 20
                ? executingRefunds.get(executingRefunds.size() - 1).id()
                : null;
        for (var refundOrder : executingRefunds) {
            var paymentOrder = caseSupport.uow.readOnly(tx -> tx.get(PaymentOrder.class, refundOrder.paymentId()));
            if (paymentOrder.channel().equals("WECHAT")
                    && port.configured(paymentOrder.merchantId(), paymentOrder.payeeRef()))
                try {
                    try {
                        applyRefund(port.queryRefund(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                                out(refundOrder.id())));
                    } catch (BusinessException e) {
                        if (e.code().equals("WECHAT_HTTP_404"))
                            sendRefund(refundOrder);
                        else
                            throw e;
                    }
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
        }
        var unknownRefunds = caseSupport.uow.readOnly(tx -> tx.query(RefundOrder.class,
                new Repository.Query(null, null, "UNKNOWN", unknownRefundCursor, 20)));
        unknownRefundCursor = unknownRefunds.size() == 20
                ? unknownRefunds.get(unknownRefunds.size() - 1).id()
                : null;
        for (var refundOrder : unknownRefunds) {
            var paymentOrder = caseSupport.uow.readOnly(tx -> tx.get(PaymentOrder.class, refundOrder.paymentId()));
            if (paymentOrder.channel().equals("WECHAT")
                    && port.configured(paymentOrder.merchantId(), paymentOrder.payeeRef()))
                try {
                    try {
                        applyRefund(port.queryRefund(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                                out(refundOrder.id())));
                    } catch (BusinessException e) {
                        if (e.code().equals("WECHAT_HTTP_404"))
                            sendRefund(refundOrder);
                        else
                            throw e;
                    }
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
        }
        int abnormalRefunds = caseSupport.uow.readOnly(tx -> tx
                .query(RefundOrder.class, new Repository.Query(null, null, "ABNORMAL", null, 20))
                .stream()
                .filter(ab -> tx.find(PaymentOrder.class, ab.paymentId())
                        .map(paymentOrder -> paymentOrder.channel().equals("WECHAT"))
                        .orElse(false))
                .mapToInt(ab -> 1)
                .sum());
        if (abnormalRefunds > 0)
            caseSupport.log.warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
        return Map.of("checked", checked, "failures", failures, "abnormalRefunds", abnormalRefunds);
    }
}
