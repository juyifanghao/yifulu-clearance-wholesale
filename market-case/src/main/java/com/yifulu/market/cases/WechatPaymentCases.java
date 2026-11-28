package com.yifulu.market.cases;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPaySimulatorPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.operations.model.aggregate.Records.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 先持久化支付/退款意图，再在事务外调用渠道；验签结果以原渠道号提交本地事务。 */
public final class WechatPaymentCases {
    private final CaseSupport s;
    private final PaymentCases payments;
    private final AfterSalesCases after;
    private final WechatPayPort port;
    private static final Actor SYSTEM = new Actor("system:wechat");
    private static final long INFLIGHT_PREPAY_GUARD_SECONDS = 120L;
    public WechatPaymentCases(CaseSupport s, PaymentCases payments, AfterSalesCases after, WechatPayPort port) {
        this.s = s;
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
        return s.security.hash(id).substring(0, 32);
    }
    private String payerOpenId(UserAccount user) {
        if (user.openId() != null && !user.openId().isBlank())
            return user.openId();
        return simulator() ? "SIMULATED_OPENID_" + user.id() : user.openId();
    }
    private PaymentOrder authorized(Actor a, String id) {
        return s.uow.readOnly(tx -> {
            s.user(tx, a);
            var p = tx.get(PaymentOrder.class, id);
            require(p.ownerId().equals(a.userId()) || s.hasPlatformPermission(tx, a, "platform.payment.verify"),
                    "NOT_FOUND");
            require(p.channel().equals("WECHAT"), "NOT_WECHAT_PAYMENT");
            return p;
        });
    }
    public WechatPayPort.Prepay prepare(Actor a, String paymentId) {
        var pPeek = authorized(a, paymentId);
        var request = s.uow.transact(tx -> {
            var actorUser = s.lockActiveUser(tx, a);
            var order = tx.getForUpdate(TradeOrder.class, pPeek.orderId());
            var p = tx.getForUpdate(PaymentOrder.class, pPeek.id());
            s.owner(a, order);
            require(order.state().equals("PENDING_PAYMENT") && p.state().equals("PENDING")
                    && s.now().isBefore(order.expiresAt())
                    && (simulator() || order.expiresAt().isAfter(s.now().plusSeconds(60))), "ORDER_NOT_PAYABLE");
            var user = p.ownerId().equals(actorUser.id()) ? actorUser : tx.get(UserAccount.class, p.ownerId());
            String openId = payerOpenId(user);
            require(openId != null && !openId.isBlank(), "WECHAT_LOGIN_REQUIRED");
            var marked = p.markPrepayRequested(s.now(), openId);
            if (marked != p)
                tx.save(marked, p.version());
            return new WechatPayPort.PayRequest(p.merchantId(), p.payeeRef(), out(p.id()), p.amountCents(), openId,
                    "易富路清仓/批发交易", order.expiresAt());
        });
        return port.prepay(request);
    }
    /** 仅演示：订单买家本人触发模拟渠道结果（SUCCESS|CLOSED|FAIL|PAYERROR），并经真实查单/事实校验链路同步本地状态，绝不直接改写 TradeOrder。 */
    public PaymentOrder simulate(Actor a, String paymentId, String outcome) {
        require(port instanceof WechatPaySimulatorPort, "NOT_FOUND");
        require(outcome != null && Set.of("SUCCESS", "CLOSED", "FAIL", "FAILURE", "PAYERROR").contains(outcome),
                "INVALID_SIMULATED_OUTCOME");
        record Target(PaymentOrder payment, TradeOrder order) {}
        var target = s.uow.readOnly(tx -> {
            s.user(tx, a);
            var payment = tx.get(PaymentOrder.class, paymentId);
            require(payment.ownerId().equals(a.userId()), "NOT_FOUND");
            require(payment.channel().equals("WECHAT"), "NOT_WECHAT_PAYMENT");
            var order = tx.get(TradeOrder.class, payment.orderId());
            s.owner(a, order);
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
                    && s.now().isBefore(order.expiresAt()), "ORDER_NOT_PAYABLE");
            return new Target(payment, order);
        });
        var p = target.payment();
        if (p.state().equals("CLOSED") && target.order().state().equals("CANCELLED"))
            return p;
        ((WechatPaySimulatorPort) port).simulatePayment(p.merchantId(), p.payeeRef(), out(p.id()), outcome);
        if (outcome.equals("CLOSED") && target.order().state().equals("CLOSING")) {
            closeVerified(p);
            return s.uow.readOnly(tx -> tx.get(PaymentOrder.class, p.id()));
        }
        return query(a, p.id());
    }
    public PaymentOrder query(Actor a, String id) {
        var p = authorized(a, id);
        var fact = port.query(p.merchantId(), p.payeeRef(), out(p.id()));
        return applyPayment(fact);
    }
    public PaymentOrder applyPayment(WechatPayPort.PaymentFact fact) {
        return s.uow.transact(tx -> {
            String id = tx.claimOwner("wxPayment", fact.outTradeNo())
                    .orElseThrow(() -> new BusinessException("NOT_FOUND"));
            var peek = tx.get(PaymentOrder.class, id);
            validate(tx, peek, fact);
            if (fact.tradeState().equals("SUCCESS")) {
                require(fact.paidAt() != null && !fact.paidAt().isAfter(s.now().plusSeconds(300)),
                        "WECHAT_PAYMENT_TIME_INVALID");
                tx.getForUpdate(UserAccount.class, peek.ownerId());
                tx.getForUpdate(TradeOrder.class, peek.orderId());
                var p = tx.getForUpdate(PaymentOrder.class, id);
                validate(tx, p, fact);
                if (p.payerOpenId().isBlank() && fact.payerOpenId() != null && !fact.payerOpenId().isBlank()) {
                    var withOpenId = p.withPayerOpenId(fact.payerOpenId());
                    tx.save(withOpenId, p.version());
                    p = withOpenId;
                }
                boolean wasPending = !p.state().equals("SUCCEEDED");
                var next = payments.applyFact(tx, SYSTEM, p, fact.totalCents(), fact.payeeRef(), fact.transactionId(),
                        fact.paidAt());
                if (wasPending)
                    audit(tx, "WechatPaymentVerified", next);
                return next;
            }
            return peek;
        });
    }
    private void validate(ReadRepository tx, PaymentOrder p, WechatPayPort.PaymentFact f) {
        require(p.channel().equals("WECHAT") && p.merchantId().equals(f.merchantId())
                && p.payeeRef().equals(f.payeeRef()) && out(p.id()).equals(f.outTradeNo())
                && f.tradeState() != null && !f.tradeState().isBlank(), "PAYMENT_FACT_MISMATCH");
        if ("SUCCESS".equals(f.tradeState())) {
            require(p.amountCents() == f.totalCents() && "CNY".equals(f.currency()), "PAYMENT_FACT_MISMATCH");
            var user = tx.get(UserAccount.class, p.ownerId());
            if (user.login().startsWith("deleted_") && user.openId().isEmpty()) {
                require(f.payerOpenId() != null && !f.payerOpenId().isBlank(), "PAYMENT_PAYER_MISMATCH");
            } else {
                require(Objects.equals(payerOpenId(user), f.payerOpenId()), "PAYMENT_PAYER_MISMATCH");
            }
        } else {
            if (f.totalCents() > 0)
                require(p.amountCents() == f.totalCents(), "PAYMENT_FACT_MISMATCH");
            if (f.currency() != null && !f.currency().isBlank())
                require("CNY".equals(f.currency()), "PAYMENT_FACT_MISMATCH");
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
    public TradeOrder close(Actor a, String id) {
        var p = authorized(a, id);
        return closeVerified(p);
    }
    private TradeOrder closeVerified(PaymentOrder p) {
        var order = s.uow.readOnly(tx -> tx.get(TradeOrder.class, p.orderId()));
        require(order.state().equals("CLOSING"), "ORDER_NOT_CLOSING");
        WechatPayPort.PaymentFact fact;
        try {
            fact = port.query(p.merchantId(), p.payeeRef(), out(p.id()));
        } catch (BusinessException e) {
            if (simulator() && e.code().equals("WECHAT_HTTP_404")) {
                ((WechatPaySimulatorPort) port).sealUncreatedClosed(p.merchantId(), p.payeeRef(), out(p.id()),
                        p.amountCents());
                fact = port.query(p.merchantId(), p.payeeRef(), out(p.id()));
            } else if (!simulator() && e.code().equals("WECHAT_HTTP_404")) {
                var currentSnap = s.uow.readOnly(tx -> tx.get(PaymentOrder.class, p.id()));
                if (currentSnap.state().equals("SUCCEEDED"))
                    return s.uow.readOnly(tx -> tx.get(TradeOrder.class, p.orderId()));
                if (currentSnap.prepayRequestedAt() != null
                        && s.now().isBefore(currentSnap.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS)))
                    throw new BusinessException("PAYMENT_RESULT_UNKNOWN");
                try {
                    port.close(p.merchantId(), p.payeeRef(), out(p.id()));
                } catch (BusinessException closeEx) {
                    if (!closeEx.code().equals("WECHAT_HTTP_404"))
                        throw closeEx;
                }
                try {
                    fact = port.query(p.merchantId(), p.payeeRef(), out(p.id()));
                } catch (BusinessException queryAgainEx) {
                    if (!queryAgainEx.code().equals("WECHAT_HTTP_404"))
                        throw queryAgainEx;
                    return closeUncreatedVerified(p);
                }
            } else
                throw e;
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return s.uow.readOnly(tx -> tx.get(TradeOrder.class, p.orderId()));
        }
        var initialFact = fact;
        s.uow.readOnly(tx -> {
            validate(tx, tx.get(PaymentOrder.class, p.id()), initialFact);
            return null;
        });
        if (!fact.tradeState().equals("CLOSED")) {
            require(Set.of("NOTPAY", "PAYERROR").contains(fact.tradeState()), "PAYMENT_RESULT_UNKNOWN");
            port.close(p.merchantId(), p.payeeRef(), out(p.id()));
            fact = port.query(p.merchantId(), p.payeeRef(), out(p.id()));
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return s.uow.readOnly(tx -> tx.get(TradeOrder.class, p.orderId()));
        }
        require(fact.tradeState().equals("CLOSED"), "PAYMENT_RESULT_UNKNOWN");
        var closedFact = fact;
        return s.uow.transact(tx -> {
            var currentOrder = tx.getForUpdate(TradeOrder.class, p.orderId());
            var current = tx.getForUpdate(PaymentOrder.class, p.id());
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
    private TradeOrder closeUncreatedVerified(PaymentOrder p) {
        return s.uow.transact(tx -> {
            var currentOrder = tx.getForUpdate(TradeOrder.class, p.orderId());
            var current = tx.getForUpdate(PaymentOrder.class, p.id());
            if (currentOrder.state().equals("CANCELLED"))
                return currentOrder;
            require(currentOrder.state().equals("CLOSING"), "ORDER_NOT_CLOSING");
            require(current.state().equals("PENDING"), "PAYMENT_STATE_CONFLICT");
            require(current.prepayRequestedAt() == null
                    || !s.now().isBefore(current.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS)),
                    "PAYMENT_RESULT_UNKNOWN");
            tx.save(current.close(), current.version());
            var next = payments.cancelAndRelease(tx, SYSTEM, currentOrder);
            audit(tx, "WechatOrderClosed", next);
            return next;
        });
    }
    public RefundOrder executeRefund(Actor a, String refundId) {
        var refund = s.uow.transact(tx -> {
            s.platform(tx, a, "platform.payment.verify");
            var r = tx.getForUpdate(RefundOrder.class, refundId);
            require(!r.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, r.merchantId()),
                    "MAKER_CHECKER_REQUIRED");
            if (r.state().equals("REQUESTED") || r.authorizedBy() == null) {
                after.requireIndependentApprover(tx, a, r);
            }
            var p = tx.get(PaymentOrder.class, r.paymentId());
            require(p.channel().equals("WECHAT") && p.state().equals("SUCCEEDED"), "NOT_WECHAT_PAYMENT");
            if (r.state().equals("SUCCEEDED"))
                return r;
            require(!r.state().equals("ABNORMAL"), "WECHAT_REFUND_ABNORMAL");
            if (r.state().equals("REQUESTED")) {
                var authorized = r.authorize(a.userId(), s.now());
                tx.save(authorized, r.version());
                tx.claim("wxRefund", out(authorized.id()), authorized.id());
                tx.save(new AuditEntry(s.id("audit"), 0, a.userId(), authorized.merchantId(),
                        "WechatRefundAuthorized", Aggregate.typeCode(RefundOrder.class), authorized.id(),
                        "finance-maker-checker-approved", s.now()), -1);
                s.emit(tx, a, "WechatRefundAuthorized", authorized);
                return authorized;
            }
            return r;
        });
        if (refund.state().equals("SUCCEEDED"))
            return refund;
        return sendRefund(refund);
    }
    public RefundOrder resolveAbnormalRefund(Actor a, String idempotencyKey, String refundId, String offlineReference,
            long amountCents, Instant refundedAt) {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("refundId", refundId);
        payload.put("offlineReference", offlineReference);
        payload.put("amountCents", amountCents);
        payload.put("refundedAt", refundedAt == null ? null : refundedAt.toString());
        return s.write(a, "WechatAbnormalRefundResolvedOffline", idempotencyKey, payload, RefundOrder.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    s.lockActiveUser(tx, a);
                    String targetRefundId = Checks.text(refundId, "REFUND_ID", 100);
                    String normalizedRef = Checks.text(offlineReference, "OFFLINE_REFUND_REF", 160);
                    var rPeek = tx.get(RefundOrder.class, targetRefundId);
                    tx.getForUpdate(TradeOrder.class, rPeek.orderId());
                    var p = tx.getForUpdate(PaymentOrder.class, rPeek.paymentId());
                    var r = tx.getForUpdate(RefundOrder.class, targetRefundId);
                    require(p.channel().equals("WECHAT") && p.state().equals("SUCCEEDED"), "NOT_WECHAT_PAYMENT");
                    after.requireIndependentApprover(tx, a, r);
                    require(r.state().equals("ABNORMAL"), "REFUND_NOT_ABNORMAL");
                    if (s.settings.liveMode())
                        require(refundedAt != null, "INVALID_REFUND_TIME");
                    if (refundedAt != null) {
                        require(!refundedAt.isAfter(s.now().plusSeconds(300)), "INVALID_REFUND_TIME");
                        require(p.paidAt() == null || !refundedAt.isBefore(p.paidAt()), "INVALID_REFUND_TIME");
                    }
                    Instant effectiveRefundedAt = refundedAt != null ? refundedAt : s.now();
                    var resolved = after.applyRefundFact(tx, a, r, amountCents, normalizedRef, effectiveRefundedAt);
                    s.emit(tx, a, "WechatAbnormalRefundResolvedOffline", resolved);
                    return resolved;
                });
    }
    private RefundOrder sendRefund(RefundOrder r) {
        var request = s.uow.transact(tx -> {
            var current = tx.getForUpdate(RefundOrder.class, r.id());
            if (current.state().equals("SUCCEEDED"))
                return null;
            require(!current.state().equals("ABNORMAL"), "WECHAT_REFUND_ABNORMAL");
            require(current.state().equals("EXECUTING") || current.state().equals("UNKNOWN"),
                    "REFUND_APPROVAL_REQUIRED");
            var p = tx.get(PaymentOrder.class, current.paymentId());
            require(p.channel().equals("WECHAT") && p.state().equals("SUCCEEDED"), "NOT_WECHAT_PAYMENT");
            tx.claim("wxRefund", out(current.id()), current.id());
            return new WechatPayPort.RefundRequest(p.merchantId(), p.payeeRef(), out(p.id()), out(current.id()),
                    p.amountCents(), current.amountCents(), p.providerTradeNo());
        });
        if (request == null)
            return s.uow.readOnly(tx -> tx.get(RefundOrder.class, r.id()));
        // 同一 out_refund_no 的重复请求为同一退款意图；超时后仍不更换单号。
        try {
            return applyRefund(port.refund(request));
        } catch (BusinessException e) {
            s.uow.transact(tx -> {
                var current = tx.getForUpdate(RefundOrder.class, r.id());
                if (!current.state().equals("SUCCEEDED") && !current.state().equals("UNKNOWN")
                        && !current.state().equals("ABNORMAL")) {
                    var unk = current.unknown();
                    tx.save(unk, current.version());
                    s.emit(tx, SYSTEM, "RefundResultUnknown", unk);
                }
                return null;
            });
            throw e;
        }
    }
    private RefundOrder applyRefund(WechatPayPort.RefundFact f) {
        return s.uow.transact(tx -> {
            String id = tx.claimOwner("wxRefund", f.outRefundNo())
                    .orElseThrow(() -> new BusinessException("NOT_FOUND"));
            var rPeek = tx.get(RefundOrder.class, id);
            tx.getForUpdate(TradeOrder.class, rPeek.orderId());
            var p = tx.getForUpdate(PaymentOrder.class, rPeek.paymentId());
            var r = tx.getForUpdate(RefundOrder.class, id);
            require(p.channel().equals("WECHAT") && p.merchantId().equals(f.merchantId())
                    && p.payeeRef().equals(f.payeeRef()) && out(p.id()).equals(f.outTradeNo())
                    && p.providerTradeNo().equals(f.transactionId()) && f.totalCents() == p.amountCents()
                    && f.refundCents() == r.amountCents() && f.currency().equals("CNY"), "REFUND_FACT_MISMATCH");
            if (f.status().equals("SUCCESS")) {
                boolean wasPending = !r.state().equals("SUCCEEDED");
                Instant refundedAt = f.refundedAt() != null ? f.refundedAt() : s.now();
                var next = after.applyRefundFact(tx, SYSTEM, r, f.refundCents(), f.refundId(), refundedAt);
                if (wasPending)
                    audit(tx, "WechatRefundVerified", next);
                return next;
            }
            if (!Set.of("PROCESSING", "ABNORMAL", "CLOSED").contains(f.status()))
                throw new BusinessException("WECHAT_REFUND_STATE_UNKNOWN");
            if (!f.status().equals("PROCESSING") && !r.state().equals("SUCCEEDED")
                    && !r.state().equals("ABNORMAL")) {
                var next = r.abnormal();
                tx.save(next, r.version());
                audit(tx, "WechatRefundAbnormal", next);
                s.emit(tx, SYSTEM, "WechatRefundAbnormal", next);
                s.log.warn("wechat.refund.abnormal", Map.of(
                        "refundId", next.id(),
                        "orderId", next.orderId(),
                        "paymentId", next.paymentId(),
                        "providerStatus", f.status()));
                return next;
            }
            return r;
        });
    }
    private void audit(Repository tx, String action, Aggregate a) {
        tx.save(new AuditEntry(s.id("audit"), 0, SYSTEM.userId(), a.merchantId(), action,
                Aggregate.typeCode(a.getClass()),
                a.id(), simulator() ? "simulated-provider-fact-demo-only-not-real-funds" : "verified-provider-fact",
                s.now()), -1);
    }
    private String paymentCursor = null, executingRefundCursor = null, unknownRefundCursor = null;
    /** 持久化意图扫描，可被多实例重复执行；外部原单号幂等、本地事务/CAS去重。只扫描已获财务授权(EXECUTING/UNKNOWN)的微信退款，绝不绕过审批触发 REQUESTED 退款。 */
    public synchronized Map<String, Integer> sweep() {
        int checked = 0, failures = 0;
        var ps = s.uow.readOnly(
                tx -> tx.query(PaymentOrder.class, new Repository.Query(null, null, "PENDING", paymentCursor, 20)));
        paymentCursor = ps.size() == 20 ? ps.get(ps.size() - 1).id() : null;
        for (var p : ps)
            if (p.channel().equals("WECHAT") && port.configured(p.merchantId(), p.payeeRef())) {
                try {
                    var order = s.uow.readOnly(tx -> tx.get(TradeOrder.class, p.orderId()));
                    if (order.state().equals("CLOSING"))
                        closeVerified(p);
                    else {
                        try {
                            applyPayment(port.query(p.merchantId(), p.payeeRef(), out(p.id())));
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
        var executingRefunds = s.uow.readOnly(tx -> tx.query(RefundOrder.class,
                new Repository.Query(null, null, "EXECUTING", executingRefundCursor, 20)));
        executingRefundCursor = executingRefunds.size() == 20
                ? executingRefunds.get(executingRefunds.size() - 1).id()
                : null;
        for (var r : executingRefunds) {
            var p = s.uow.readOnly(tx -> tx.get(PaymentOrder.class, r.paymentId()));
            if (p.channel().equals("WECHAT") && port.configured(p.merchantId(), p.payeeRef()))
                try {
                    try {
                        applyRefund(port.queryRefund(p.merchantId(), p.payeeRef(), out(r.id())));
                    } catch (BusinessException e) {
                        if (e.code().equals("WECHAT_HTTP_404"))
                            sendRefund(r);
                        else
                            throw e;
                    }
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
        }
        var unknownRefunds = s.uow.readOnly(tx -> tx.query(RefundOrder.class,
                new Repository.Query(null, null, "UNKNOWN", unknownRefundCursor, 20)));
        unknownRefundCursor = unknownRefunds.size() == 20
                ? unknownRefunds.get(unknownRefunds.size() - 1).id()
                : null;
        for (var r : unknownRefunds) {
            var p = s.uow.readOnly(tx -> tx.get(PaymentOrder.class, r.paymentId()));
            if (p.channel().equals("WECHAT") && port.configured(p.merchantId(), p.payeeRef()))
                try {
                    try {
                        applyRefund(port.queryRefund(p.merchantId(), p.payeeRef(), out(r.id())));
                    } catch (BusinessException e) {
                        if (e.code().equals("WECHAT_HTTP_404"))
                            sendRefund(r);
                        else
                            throw e;
                    }
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
        }
        int abnormalRefunds = s.uow.readOnly(tx -> tx
                .query(RefundOrder.class, new Repository.Query(null, null, "ABNORMAL", null, 20))
                .stream()
                .filter(ab -> tx.find(PaymentOrder.class, ab.paymentId())
                        .map(p -> p.channel().equals("WECHAT"))
                        .orElse(false))
                .mapToInt(ab -> 1)
                .sum());
        if (abnormalRefunds > 0)
            s.log.warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
        return Map.of("checked", checked, "failures", failures, "abnormalRefunds", abnormalRefunds);
    }
}
