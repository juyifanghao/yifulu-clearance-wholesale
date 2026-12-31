package com.yifulu.market.cases.payment;
import com.yifulu.market.api.dto.payment.NativePrepayResponseDTO;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.catalog.MarketCacheNames;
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
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.AuditAction;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicInteger;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPaySimulatorPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.service.WechatPaymentFactPolicy;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.time.Duration;
import java.time.Instant;
import java.util.function.BiConsumer;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Supplier;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Service;

/** 先持久化支付/退款意图，再在事务外调用渠道；验签结果以原渠道号提交本地事务。 */
@Service
public class WechatPaymentCases {
    public static final String LEASE_WECHAT_SWEEP = WechatCompensationJob.LEASE_WECHAT_SWEEP;
    private static final Duration INFLIGHT_REFUND_GUARD = Duration.ofSeconds(60);
    private static final String INFLIGHT_REFUND_LEASE_PREFIX = "wxRefundInflight:";

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final PaymentCases payments;
    private final AfterSalesCases after;
    private final WechatPayPort port;
    private final AuditLogStore auditLogs;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Supplier<Map<String, Integer>> compensationSweep;
    private volatile CacheManager cacheManager;
    private static final Actor SYSTEM = new Actor("system:wechat");
    private static final long INFLIGHT_PREPAY_GUARD_SECONDS = 120L;

    public WechatPaymentCases(CaseSupport caseSupport, PaymentCases payments, AfterSalesCases after,
            WechatPayPort port) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, payments, after, port,
                Objects.requireNonNull(caseSupport, "caseSupport").auditLogStore());
    }

    public WechatPaymentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            AfterSalesCases after,
            WechatPayPort port) {
        this(commandKernel, authorization, eventJournal, runtime, payments, after, port,
                Objects.requireNonNull(runtime, "runtime").auditLogStore());
    }

    @Autowired
    public WechatPaymentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            AfterSalesCases after,
            WechatPayPort port,
            AuditLogStore auditLogs) {
        this(
                commandKernel,
                authorization,
                eventJournal,
                runtime,
                payments,
                after,
                port,
                auditLogs,
                null);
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
        this(commandKernel, authorization, eventJournal, runtime, payments, after, port,
                Objects.requireNonNull(runtime, "runtime").auditLogStore(), compensationSweepFactory);
    }

    WechatPaymentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            AfterSalesCases after,
            WechatPayPort port,
            AuditLogStore auditLogs,
            BiFunction<Consumer<PaymentOrder>, BiConsumer<RefundOrder, PaymentOrder>, Supplier<Map<String, Integer>>> compensationSweepFactory) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.payments = payments;
        this.after = after;
        this.port = port;
        this.auditLogs = Objects.requireNonNull(auditLogs, "auditLogs");
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
        this.compensationSweep = compensationSweepFactory == null
                ? WechatCompensationJob.forBatches(
                        runtime, port, this::reconcilePaymentBatch, this::reconcileRefundBatch)::sweep
                : compensationSweepFactory.apply(this::reconcilePayment, this::reconcileRefund);
    }
    public boolean enabled() {
        return port != null && port.enabled();
    }
    /** 仅演示：渠道为模拟器（LIVE_MODE=false 且显式开启）。模拟事实永远不是真实资金凭证。 */
    public boolean simulator() {
        return port instanceof WechatPaySimulatorPort;
    }
    private String channelOutNo(String localId) {
        return runtime.security().hash(localId).substring(0, 32);
    }
    private String payerOpenId(UserAccount user) {
        if (user.openId() != null && !user.openId().isBlank())
            return user.openId();
        return simulator() ? "SIMULATED_OPENID_" + user.id() : user.openId();
    }
    private PaymentOrder authorized(Actor requestingActor, String id) {
        return runtime.uow().readOnly(tx -> {
            authorization.user(tx, requestingActor);
            PaymentOrder paymentOrder = tx.get(PaymentOrder.class, id);
            require(paymentOrder.ownerId().equals(requestingActor.userId())
                    || authorization.hasPlatformPermission(tx, requestingActor,
                            PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                    CommonErrorCode.NOT_FOUND);
            require(paymentOrder.isWechat(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            return paymentOrder;
        });
    }
    public WechatPayPort.Prepay prepare(Actor buyer, String paymentId) {
        PaymentOrder paymentPeek = authorized(buyer, paymentId);
        WechatPayPort.PayRequest request = runtime.uow().transact(tx -> {
            UserAccount actorUser = authorization.lockActiveUser(tx, buyer);
            TradeOrder order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
            PaymentOrder paymentOrder = tx.getForUpdate(PaymentOrder.class, paymentPeek.id());
            authorization.owner(buyer, order);
            require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT && paymentOrder.isPending(),
                    TradeErrorCode.ORDER_NOT_PAYABLE);
            require(runtime.now().isBefore(order.expiresAt())
                    && (simulator() || order.expiresAt().isAfter(runtime.now().plusSeconds(60))),
                    TradeErrorCode.ORDER_EXPIRED);
            UserAccount user = paymentOrder.ownerId().equals(actorUser.id())
                    ? actorUser
                    : tx.get(UserAccount.class, paymentOrder.ownerId());
            String openId = payerOpenId(user);
            require(openId != null && !openId.isBlank(), PaymentErrorCode.WECHAT_LOGIN_REQUIRED);
            PaymentOrder marked = paymentOrder.markPrepayRequested(runtime.now(), openId);
            if (marked != paymentOrder)
                tx.save(marked, paymentOrder.version());
            String channelOutNo = channelOutNo(paymentOrder.id());
            return new WechatPayPort.PayRequest(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                    channelOutNo, paymentOrder.amountCents(), openId,
                    "聚方好货清仓/批发交易", order.expiresAt());
        });
        return port.prepay(request);
    }
    /** PC 端微信 Native 扫码预下单：允许无微信 openId 的账密买家下单并在事务外申请二维码 code_url。 */
    public NativePrepayResponseDTO prepareNative(Actor buyer, String paymentId) {
        require(enabled(), PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        PaymentOrder paymentPeek = authorized(buyer, paymentId);
        WechatPayPort.NativePayRequest request = runtime.uow().transact(tx -> {
            authorization.lockActiveUser(tx, buyer);
            TradeOrder order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
            PaymentOrder paymentOrder = tx.getForUpdate(PaymentOrder.class, paymentPeek.id());
            authorization.owner(buyer, order);
            require(paymentOrder.ownerId().equals(buyer.userId()), CommonErrorCode.NOT_FOUND);
            require(paymentOrder.isWechat(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            require(port.configured(paymentOrder.merchantId(), paymentOrder.payeeRef()),
                    PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
            require(!port.payeeSuspended(paymentOrder.merchantId(), paymentOrder.payeeRef()),
                    PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
            require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT && paymentOrder.isPending(),
                    TradeErrorCode.ORDER_NOT_PAYABLE);
            require(runtime.now().isBefore(order.expiresAt())
                    && (simulator() || order.expiresAt().isAfter(runtime.now().plusSeconds(60))),
                    TradeErrorCode.ORDER_EXPIRED);
            PaymentOrder marked = paymentOrder.markPrepayRequested(runtime.now());
            if (marked != paymentOrder)
                tx.save(marked, paymentOrder.version());
            String channelOutNo = channelOutNo(paymentOrder.id());
            return new WechatPayPort.NativePayRequest(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                    channelOutNo, paymentOrder.amountCents(),
                    "聚方好货清仓/批发交易", order.expiresAt());
        });
        WechatPayPort.NativePrepay prepay = port.prepayNative(request);
        return new NativePrepayResponseDTO(prepay.codeUrl(), request.outTradeNo(), simulator(), request.expiresAt());
    }
    /** 仅演示：订单买家本人触发模拟渠道结果（SUCCESS|CLOSED|FAIL|PAYERROR），并经真实查单/事实校验链路同步本地状态，绝不直接改写 TradeOrder。 */
    public PaymentOrder simulate(Actor buyer, String paymentId, String outcome) {
        require(port instanceof WechatPaySimulatorPort, CommonErrorCode.NOT_FOUND);
        SimulatedPaymentOutcome parsedOutcome = SimulatedPaymentOutcome.parse(outcome);
        record Target(PaymentOrder payment, TradeOrder order) {}
        var target = runtime.uow().readOnly(tx -> {
            authorization.user(tx, buyer);
            var payment = tx.get(PaymentOrder.class, paymentId);
            require(payment.ownerId().equals(buyer.userId()), CommonErrorCode.NOT_FOUND);
            require(payment.isWechat(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            var order = tx.get(TradeOrder.class, payment.orderId());
            authorization.owner(buyer, order);
            if (payment.isPaid()) {
                require(parsedOutcome == SimulatedPaymentOutcome.SUCCESS, PaymentErrorCode.WECHAT_ORDER_PAID);
                return new Target(payment, order);
            }
            if (parsedOutcome == SimulatedPaymentOutcome.CLOSED) {
                if (payment.isClosed() && order.stateEnum() == TradeOrderState.CANCELLED)
                    return new Target(payment, order);
                require((order.stateEnum() == TradeOrderState.PENDING_PAYMENT
                        || order.stateEnum() == TradeOrderState.CLOSING)
                        && payment.isPending(), TradeErrorCode.ORDER_NOT_PAYABLE);
                return new Target(payment, order);
            }
            require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT && payment.isPending(),
                    TradeErrorCode.ORDER_NOT_PAYABLE);
            require(runtime.now().isBefore(order.expiresAt()), TradeErrorCode.ORDER_EXPIRED);
            return new Target(payment, order);
        });
        PaymentOrder paymentOrder = target.payment();
        if (paymentOrder.isClosed() && target.order().stateEnum().isCancelled())
            return paymentOrder;
        String channelOutNo = channelOutNo(paymentOrder.id());
        ((WechatPaySimulatorPort) port).simulatePayment(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                channelOutNo, parsedOutcome.name());
        if (parsedOutcome == SimulatedPaymentOutcome.CLOSED && target.order().stateEnum() == TradeOrderState.CLOSING) {
            closeVerified(paymentOrder);
            return runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, paymentOrder.id()));
        }
        return query(buyer, paymentOrder.id());
    }

    private enum SimulatedPaymentOutcome {
        SUCCESS, CLOSED, FAIL, FAILURE, PAYERROR;

        private static SimulatedPaymentOutcome parse(String raw) {
            if (raw != null) {
                for (SimulatedPaymentOutcome candidate : values()) {
                    if (candidate.name().equals(raw)) {
                        return candidate;
                    }
                }
            }
            throw new BusinessException(CommonErrorCode.INVALID_SIMULATED_OUTCOME);
        }
    }
    public PaymentOrder query(Actor requestingActor, String id) {
        PaymentOrder paymentOrder = authorized(requestingActor, id);
        if (!paymentOrder.isPending()) {
            return paymentOrder;
        }
        String channelOutNo = channelOutNo(paymentOrder.id());
        WechatPayPort.PaymentFact fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo);
        return applyPayment(fact);
    }
    public PaymentOrder applyPayment(WechatPayPort.PaymentFact fact) {
        PaymentOrder committed = runtime.uow().transact(tx -> {
            String id = tx.findPaymentOrderIdByWxOutTradeNo(fact.outTradeNo())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            PaymentOrder paymentPeek = tx.get(PaymentOrder.class, id);
            validate(tx, paymentPeek, fact);
            if (fact.tradeState().equals("SUCCESS")) {
                require(fact.paidAt() != null && !fact.paidAt().isAfter(runtime.now().plusSeconds(300)),
                        PaymentErrorCode.WECHAT_PAYMENT_TIME_INVALID);
                tx.getForUpdate(UserAccount.class, paymentPeek.ownerId());
                tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
                PaymentOrder paymentOrder = tx.getForUpdate(PaymentOrder.class, id);
                validate(tx, paymentOrder, fact);
                if (paymentOrder.payerOpenId().isBlank() && fact.payerOpenId() != null
                        && !fact.payerOpenId().isBlank()) {
                    PaymentOrder withOpenId = paymentOrder.withPayerOpenId(fact.payerOpenId());
                    tx.save(withOpenId, paymentOrder.version());
                    paymentOrder = withOpenId;
                }
                boolean wasPending = !paymentOrder.isPaid();
                PaymentOrder confirmedPayment = payments.applyFact(tx, SYSTEM, paymentOrder, fact.totalCents(),
                        fact.payeeRef(),
                        fact.transactionId(),
                        fact.paidAt());
                if (wasPending)
                    audit(tx, AuditAction.WECHAT_PAYMENT_VERIFIED, confirmedPayment);
                return confirmedPayment;
            }
            return paymentPeek;
        });
        if ("SUCCESS".equals(fact.tradeState())) {
            MarketCacheNames.evictCatalogProjections(cacheManager);
        }
        return committed;
    }

    @Autowired(required = false)
    public void setCacheManager(CacheManager cacheManager) {
        this.cacheManager = cacheManager;
    }
    private void validate(ReadRepository tx, PaymentOrder payment, WechatPayPort.PaymentFact fact) {
        WechatPaymentFactPolicy.requireMatchingOrder(payment, fact, channelOutNo(payment.id()));
        if ("SUCCESS".equals(fact.tradeState())) {
            require(fact.payerOpenId() != null && !fact.payerOpenId().isBlank(),
                    PaymentErrorCode.PAYMENT_PAYER_MISMATCH);
            String actualOpenId = fact.payerOpenId().strip();
            if (!payment.payerOpenId().isBlank()) {
                require(payment.payerOpenId().equals(actualOpenId), PaymentErrorCode.PAYMENT_PAYER_MISMATCH);
            } else if (payment.prepayRequestedAt() == null) {
                UserAccount payer = tx.get(UserAccount.class, payment.ownerId());
                if (!payer.login().startsWith("deleted_") || !payer.openId().isEmpty()) {
                    String expected = payerOpenId(payer);
                    require(expected != null && !expected.isBlank() && expected.equals(actualOpenId),
                            PaymentErrorCode.PAYMENT_PAYER_MISMATCH);
                }
            }
        }
    }
    public void notification(String accountKey, Map<String, String> headers, String body) {
        WechatPayPort.Notification notification = port.notification(accountKey, headers, body);
        if (notification.payment() != null)
            applyPayment(notification.payment());
        else if (notification.refund() != null)
            applyRefund(notification.refund());
    }
    /** 关闭和再次查单必须都成功；任何未知结果都保留 CLOSING 与原库存占用。 */
    public TradeOrder close(Actor requestingActor, String id) {
        PaymentOrder paymentOrder = authorized(requestingActor, id);
        return closeVerified(paymentOrder);
    }
    private record InitialCloseQueryResult(WechatPayPort.PaymentFact fact, TradeOrder terminalOrder) {}

    private TradeOrder closeVerified(PaymentOrder paymentOrder) {
        TradeOrder order = runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        return closeVerified(paymentOrder, order);
    }

    private TradeOrder closeVerified(PaymentOrder paymentOrder, TradeOrder order) {
        require(order.stateEnum() == TradeOrderState.CLOSING, TradeErrorCode.ORDER_NOT_CLOSING);
        String channelOutNo = channelOutNo(paymentOrder.id());
        InitialCloseQueryResult initial = queryFactForClose(paymentOrder, channelOutNo);
        if (initial.terminalOrder() != null) {
            return initial.terminalOrder();
        }
        WechatPayPort.PaymentFact fact = initial.fact();
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        }
        WechatPayPort.PaymentFact initialFact = fact;
        runtime.uow().readOnly(tx -> {
            validate(tx, tx.get(PaymentOrder.class, paymentOrder.id()), initialFact);
            return null;
        });
        if (!fact.tradeState().equals("CLOSED")) {
            require(Set.of("NOTPAY", "PAYERROR").contains(fact.tradeState()), PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
            port.close(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo);
            fact = port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo);
        }
        if (fact.tradeState().equals("SUCCESS")) {
            applyPayment(fact);
            return runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId()));
        }
        require(fact.tradeState().equals("CLOSED"), PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
        return commitWechatOrderClosed(paymentOrder, fact);
    }

    private InitialCloseQueryResult queryFactForClose(PaymentOrder paymentOrder, String channelOutNo) {
        try {
            return new InitialCloseQueryResult(
                    port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo), null);
        } catch (BusinessException paymentQueryFailure) {
            if (simulator() && paymentQueryFailure.code().equals("WECHAT_HTTP_404")) {
                ((WechatPaySimulatorPort) port).sealUncreatedClosed(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                        channelOutNo, paymentOrder.amountCents());
                return new InitialCloseQueryResult(
                        port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo), null);
            }
            if (!simulator() && paymentQueryFailure.code().equals("WECHAT_HTTP_404")) {
                return handleLiveUncreatedQuery404(paymentOrder, channelOutNo);
            }
            throw paymentQueryFailure;
        }
    }

    private InitialCloseQueryResult handleLiveUncreatedQuery404(PaymentOrder paymentOrder, String channelOutNo) {
        PaymentOrder currentSnap = runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, paymentOrder.id()));
        if (currentSnap.isPaid()) {
            return new InitialCloseQueryResult(null,
                    runtime.uow().readOnly(tx -> tx.get(TradeOrder.class, paymentOrder.orderId())));
        }
        if (currentSnap.prepayRequestedAt() != null
                && runtime.now().isBefore(currentSnap.prepayRequestedAt().plusSeconds(INFLIGHT_PREPAY_GUARD_SECONDS))) {
            throw new BusinessException(PaymentErrorCode.PAYMENT_RESULT_UNKNOWN);
        }
        try {
            port.close(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo);
        } catch (BusinessException closeEx) {
            if (!closeEx.code().equals("WECHAT_HTTP_404"))
                throw closeEx;
        }
        try {
            return new InitialCloseQueryResult(
                    port.query(paymentOrder.merchantId(), paymentOrder.payeeRef(), channelOutNo), null);
        } catch (BusinessException queryAgainEx) {
            if (!queryAgainEx.code().equals("WECHAT_HTTP_404"))
                throw queryAgainEx;
            return new InitialCloseQueryResult(null, closeUncreatedVerified(paymentOrder));
        }
    }

    private TradeOrder commitWechatOrderClosed(PaymentOrder paymentOrder, WechatPayPort.PaymentFact closedFact) {
        TradeOrder committed = runtime.uow().transact(tx -> {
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
        MarketCacheNames.evictCatalogProjections(cacheManager);
        return committed;
    }
    private TradeOrder closeUncreatedVerified(PaymentOrder paymentOrder) {
        TradeOrder committed = runtime.uow().transact(tx -> {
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
        MarketCacheNames.evictCatalogProjections(cacheManager);
        return committed;
    }
    public RefundOrder executeRefund(Actor refundApprover, String refundId) {
        // 1. 事务内校验独立财务审批权限，并将待审退款单授权转为 EXECUTING
        RefundOrder refund = runtime.uow().transact(tx -> {
            authorization.lockActiveUser(tx, refundApprover);
            authorization.platform(tx, refundApprover, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
            RefundOrder refundOrder = tx.getForUpdate(RefundOrder.class, refundId);
            after.requireIndependentApprover(tx, refundApprover, refundOrder);
            require(!refundOrder.isCancelled(), PaymentErrorCode.REFUND_CANCEL_STATE_CONFLICT);
            PaymentOrder paymentOrder = tx.get(PaymentOrder.class, refundOrder.paymentId());
            require(paymentOrder.isWechat() && paymentOrder.isPaid(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
            if (refundOrder.isSucceeded())
                return refundOrder;
            require(!refundOrder.isAbnormal(), PaymentErrorCode.WECHAT_REFUND_ABNORMAL);
            if (refundOrder.isRequested()) {
                RefundOrder authorized = refundOrder.authorize(refundApprover.userId(), runtime.now());
                tx.save(authorized, refundOrder.version());
                auditLogs
                        .append(new AuditEntry(runtime.id("audit"), 0, refundApprover.userId(), authorized.merchantId(),
                                AuditAction.WECHAT_REFUND_AUTHORIZED.code(), Aggregate.typeCode(RefundOrder.class),
                                authorized.id(), "finance-maker-checker-approved", runtime.now()));
                eventJournal.emit(tx, refundApprover, OutboxEventType.WECHAT_REFUND_AUTHORIZED, authorized);
                return authorized;
            }
            return refundOrder;
        });
        // 2. 事务外按最新状态直接返回、查单对账或向微信提交原路退款
        if (refund.isSucceeded())
            return refund;
        if (refund.isUnknown()) {
            PaymentOrder payment = runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, refund.paymentId()));
            reconcileRefund(refund, payment);
            return runtime.uow().readOnly(tx -> tx.get(RefundOrder.class, refund.id()));
        }
        return sendRefund(refund);
    }

    /** 字段名、顺序与 null 语义参与历史命令幂等指纹，严禁擅自增删或重排；见 W310aPaymentInvoiceSyncCharacterizationTest。 */
    public record AbnormalRefundResolvePayload(
            String refundId,
            String offlineReference,
            long amountCents,
            String refundedAt) {}

    @RetryOnDeadlock
    @IdempotentCommand(command = "WechatAbnormalRefundResolvedOffline")
    public RefundOrder resolveAbnormalRefund(Actor financeOperator, String idempotencyKey, String refundId,
            String offlineReference,
            long amountCents, Instant refundedAt) {
        var payload = new AbnormalRefundResolvePayload(
                refundId, offlineReference, amountCents, refundedAt == null ? null : refundedAt.toString());
        return commandKernel.write(financeOperator, CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE, idempotencyKey, payload,
                RefundOrder.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    authorization.lockActiveUser(tx, financeOperator);
                    String targetRefundId = Checks.text(refundId, "REFUND_ID", 100);
                    String normalizedRef = Checks.text(offlineReference, "OFFLINE_REFUND_REF", 160);
                    RefundOrder refundPeek = tx.get(RefundOrder.class, targetRefundId);
                    tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
                    PaymentOrder paymentOrder = tx.getForUpdate(PaymentOrder.class, refundPeek.paymentId());
                    RefundOrder refundOrder = tx.getForUpdate(RefundOrder.class, targetRefundId);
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
                    require(canResolveOffline(refundOrder), PaymentErrorCode.REFUND_NOT_ABNORMAL);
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
                    RefundOrder resolved = after.applyRefundFact(tx, financeOperator, refundOrder, amountCents,
                            normalizedRef,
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
    private record PreparedRefundSubmission(
            WechatPayPort.RefundRequest request,
            String leaseName,
            String holderToken) {}

    private RefundOrder sendRefund(RefundOrder refundOrder) {
        String inflightLeaseId = INFLIGHT_REFUND_LEASE_PREFIX + refundOrder.id();
        String inflightToken = leaseCoordinator.nextHolderToken();
        PreparedRefundSubmission prepared;
        try {
            prepared = runtime.uow().transact(tx -> {
                RefundOrder current = tx.getForUpdate(RefundOrder.class, refundOrder.id());
                if (current.isSucceeded())
                    return null;
                require(!current.isAbnormal(), PaymentErrorCode.WECHAT_REFUND_ABNORMAL);
                require(current.stateEnum().isInFlight(), PaymentErrorCode.REFUND_APPROVAL_REQUIRED);
                PaymentOrder paymentOrder = tx.get(PaymentOrder.class, current.paymentId());
                require(paymentOrder.isWechat() && paymentOrder.isPaid(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
                if (!leaseCoordinator.tryAcquireInTransaction(
                        tx, inflightLeaseId, inflightToken, INFLIGHT_REFUND_GUARD)) {
                    return null;
                }
                String channelOutRefundNo = channelOutNo(current.id());
                var request = new WechatPayPort.RefundRequest(paymentOrder.merchantId(), paymentOrder.payeeRef(),
                        channelOutNo(paymentOrder.id()), channelOutRefundNo,
                        paymentOrder.amountCents(), current.amountCents(), paymentOrder.providerTradeNo());
                return new PreparedRefundSubmission(request, inflightLeaseId, inflightToken);
            });
        } catch (BusinessException leaseConflict) {
            if (JobLeaseCoordinator.isLeaseContention(leaseConflict)) {
                return runtime.uow().readOnly(tx -> tx.get(RefundOrder.class, refundOrder.id()));
            }
            throw leaseConflict;
        }
        if (prepared == null)
            return runtime.uow().readOnly(tx -> tx.get(RefundOrder.class, refundOrder.id()));
        // 同一 out_refund_no 的重复请求为同一退款意图；超时后仍不更换单号。
        try {
            return applyRefund(port.refund(prepared.request()));
        } catch (BusinessException refundSubmissionFailure) {
            RefundOrder latestAfterFailure = runtime.uow().transact(tx -> {
                RefundOrder current = tx.getForUpdate(RefundOrder.class, refundOrder.id());
                if (!current.isSucceeded() && !current.isUnknown() && !current.isAbnormal()) {
                    RefundOrder unknownRefund = current.unknown();
                    tx.save(unknownRefund, current.version());
                    eventJournal.emit(tx, SYSTEM, OutboxEventType.REFUND_RESULT_UNKNOWN, unknownRefund);
                    return unknownRefund;
                }
                return current;
            });
            if (latestAfterFailure.isSucceeded()) {
                return latestAfterFailure;
            }
            throw refundSubmissionFailure;
        } finally {
            leaseCoordinator.releaseIfOwned(prepared.leaseName(), prepared.holderToken());
        }
    }
    private RefundOrder applyRefund(WechatPayPort.RefundFact refundFact) {
        RefundOrder committed = runtime.uow().transact(tx -> {
            String id = tx.findRefundOrderIdByWxOutRefundNo(refundFact.outRefundNo())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            RefundOrder refundPeek = tx.get(RefundOrder.class, id);
            tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
            PaymentOrder paymentOrder = tx.getForUpdate(PaymentOrder.class, refundPeek.paymentId());
            RefundOrder refundOrder = tx.getForUpdate(RefundOrder.class, id);
            // 1. 校验渠道退款回执与本地支付/退款单金额及流水号一致
            require(paymentOrder.isWechat() && paymentOrder.merchantId().equals(refundFact.merchantId())
                    && paymentOrder.payeeRef().equals(refundFact.payeeRef())
                    && channelOutNo(paymentOrder.id()).equals(refundFact.outTradeNo())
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
                RefundOrder confirmedRefund = after.applyRefundFact(tx, SYSTEM, refundOrder, refundFact.refundCents(),
                        refundFact.refundId(), null, refundedAt, PaymentChannel.WECHAT.name());
                if (wasPending)
                    audit(tx, AuditAction.WECHAT_REFUND_VERIFIED, confirmedRefund);
                return confirmedRefund;
            }
            if (!Set.of("PROCESSING", "ABNORMAL", "CLOSED").contains(refundFact.status()))
                throw new BusinessException(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN);
            if (!refundFact.status().equals("PROCESSING") && !refundOrder.isTerminal()
                    && (!refundOrder.isAbnormal()
                            || !refundOrder.providerStatus().equals(refundFact.status()))) {
                RefundOrder abnormalRefund = refundOrder.abnormal(refundFact.status());
                tx.save(abnormalRefund, refundOrder.version());
                audit(tx, AuditAction.WECHAT_REFUND_ABNORMAL, abnormalRefund);
                eventJournal.emit(tx, SYSTEM, OutboxEventType.WECHAT_REFUND_ABNORMAL, abnormalRefund);
                runtime.log().warn("wechat.refund.abnormal", Map.of(
                        "refundId", abnormalRefund.id(),
                        "orderId", abnormalRefund.orderId(),
                        "paymentId", abnormalRefund.paymentId(),
                        "providerStatus", refundFact.status()));
                return abnormalRefund;
            }
            return refundOrder;
        });
        if ("SUCCESS".equals(refundFact.status())) {
            MarketCacheNames.evictCatalogProjections(cacheManager);
        }
        return committed;
    }
    private void reconcileRefund(RefundOrder refund, PaymentOrder payment) {
        String channelOutRefundNo = channelOutNo(refund.id());
        try {
            applyRefund(port.queryRefund(payment.merchantId(), payment.payeeRef(), channelOutRefundNo));
        } catch (BusinessException queryFailure) {
            if (!queryFailure.code().equals("WECHAT_HTTP_404"))
                throw queryFailure;
            sendRefund(refund);
        }
    }
    private void audit(Repository tx, AuditAction action, Aggregate aggregate) {
        auditLogs.append(new AuditEntry(runtime.id("audit"), 0, SYSTEM.userId(), aggregate.merchantId(), action.code(),
                Aggregate.typeCode(aggregate.getClass()),
                aggregate.id(),
                simulator() ? "simulated-provider-fact-demo-only-not-real-funds" : "verified-provider-fact",
                runtime.now()));
    }
    private record QueryOutcome<T>(T fact, RuntimeException error) {}

    private void reconcilePaymentBatch(
            List<WechatCompensationJob.PaymentTarget> targets,
            Supplier<ExecutorService> queryPoolSupplier,
            AtomicInteger checked,
            AtomicInteger failures) {
        var queryTargets = targets.stream()
                .filter(target -> target.order() == null || target.order().stateEnum() != TradeOrderState.CLOSING)
                .toList();
        Map<String, QueryOutcome<WechatPayPort.PaymentFact>> queryOutcomes = prefetchPaymentQueries(queryTargets,
                queryPoolSupplier);
        for (WechatCompensationJob.PaymentTarget target : targets) {
            JobProgress.advanced();
            var payment = target.payment();
            var order = target.order();
            try {
                if (order != null && order.stateEnum() == TradeOrderState.CLOSING) {
                    reconcileClosingPayment(payment, order);
                } else {
                    QueryOutcome<WechatPayPort.PaymentFact> outcome = queryOutcomes.get(payment.id());
                    if (outcome == null) {
                        outcome = queryPaymentSafely(payment);
                    }
                    if (outcome.error() != null) {
                        if (!(outcome.error() instanceof BusinessException be
                                && "WECHAT_HTTP_404".equals(be.code()))) {
                            throw outcome.error();
                        }
                    } else if (outcome.fact() != null) {
                        applyPayment(outcome.fact());
                    }
                }
                checked.incrementAndGet();
            } catch (LeaseLostException lost) {
                throw lost;
            } catch (RuntimeException error) {
                runtime.log().error(
                        "job.wechat_reconcile.payment_failed",
                        Map.of(
                                "paymentId", payment.id(),
                                "orderId", payment.orderId(),
                                "merchantId", payment.merchantId()),
                        error);
                failures.incrementAndGet();
            }
        }
    }

    private void reconcileRefundBatch(
            List<WechatCompensationJob.RefundTarget> targets,
            Supplier<ExecutorService> queryPoolSupplier,
            AtomicInteger checked,
            AtomicInteger failures) {
        Map<String, QueryOutcome<WechatPayPort.RefundFact>> queryOutcomes = prefetchRefundQueries(targets,
                queryPoolSupplier);
        for (WechatCompensationJob.RefundTarget target : targets) {
            JobProgress.advanced();
            var refund = target.refund();
            var payment = target.payment();
            try {
                QueryOutcome<WechatPayPort.RefundFact> outcome = queryOutcomes.get(refund.id());
                if (outcome == null) {
                    outcome = queryRefundSafely(refund, payment);
                }
                if (outcome.error() != null) {
                    if (outcome.error() instanceof BusinessException be
                            && "WECHAT_HTTP_404".equals(be.code())) {
                        sendRefund(refund);
                    } else {
                        throw outcome.error();
                    }
                } else if (outcome.fact() != null) {
                    applyRefund(outcome.fact());
                }
                checked.incrementAndGet();
            } catch (LeaseLostException lost) {
                throw lost;
            } catch (RuntimeException error) {
                runtime.log().error(
                        "job.wechat_reconcile.refund_failed",
                        Map.of(
                                "refundId", refund.id(),
                                "orderId", refund.orderId(),
                                "paymentId", refund.paymentId(),
                                "merchantId", refund.merchantId()),
                        error);
                failures.incrementAndGet();
            }
        }
    }

    private Map<String, QueryOutcome<WechatPayPort.PaymentFact>> prefetchPaymentQueries(
            List<WechatCompensationJob.PaymentTarget> queryTargets,
            Supplier<ExecutorService> queryPoolSupplier) {
        if (queryTargets.isEmpty()) {
            return Map.of();
        }
        var results = new LinkedHashMap<String, QueryOutcome<WechatPayPort.PaymentFact>>(queryTargets.size());
        if (queryTargets.size() == 1) {
            var payment = queryTargets.get(0).payment();
            results.put(payment.id(), queryPaymentSafely(payment));
            return results;
        }
        ExecutorService pool = queryPoolSupplier.get();
        var futures = new LinkedHashMap<String, CompletableFuture<QueryOutcome<WechatPayPort.PaymentFact>>>(
                queryTargets.size());
        for (var target : queryTargets) {
            var payment = target.payment();
            futures.put(payment.id(), CompletableFuture.supplyAsync(() -> queryPaymentSafely(payment), pool));
        }
        try {
            for (var entry : futures.entrySet()) {
                results.put(entry.getKey(), joinOutcome(entry.getValue()));
                JobProgress.advanced();
            }
            return results;
        } finally {
            for (var future : futures.values()) {
                if (!future.isDone()) {
                    future.cancel(true);
                }
            }
        }
    }

    private Map<String, QueryOutcome<WechatPayPort.RefundFact>> prefetchRefundQueries(
            List<WechatCompensationJob.RefundTarget> targets,
            Supplier<ExecutorService> queryPoolSupplier) {
        if (targets.isEmpty()) {
            return Map.of();
        }
        var results = new LinkedHashMap<String, QueryOutcome<WechatPayPort.RefundFact>>(targets.size());
        if (targets.size() == 1) {
            var target = targets.get(0);
            results.put(target.refund().id(), queryRefundSafely(target.refund(), target.payment()));
            return results;
        }
        ExecutorService pool = queryPoolSupplier.get();
        var futures = new LinkedHashMap<String, CompletableFuture<QueryOutcome<WechatPayPort.RefundFact>>>(
                targets.size());
        for (var target : targets) {
            futures.put(
                    target.refund().id(),
                    CompletableFuture.supplyAsync(
                            () -> queryRefundSafely(target.refund(), target.payment()), pool));
        }
        try {
            for (var entry : futures.entrySet()) {
                results.put(entry.getKey(), joinOutcome(entry.getValue()));
                JobProgress.advanced();
            }
            return results;
        } finally {
            for (var future : futures.values()) {
                if (!future.isDone()) {
                    future.cancel(true);
                }
            }
        }
    }

    private QueryOutcome<WechatPayPort.PaymentFact> queryPaymentSafely(PaymentOrder payment) {
        try {
            return new QueryOutcome<>(
                    port.query(payment.merchantId(), payment.payeeRef(), channelOutNo(payment.id())), null);
        } catch (RuntimeException failure) {
            return new QueryOutcome<>(null, failure);
        }
    }

    private QueryOutcome<WechatPayPort.RefundFact> queryRefundSafely(RefundOrder refund, PaymentOrder payment) {
        try {
            return new QueryOutcome<>(
                    port.queryRefund(payment.merchantId(), payment.payeeRef(), channelOutNo(refund.id())), null);
        } catch (RuntimeException failure) {
            return new QueryOutcome<>(null, failure);
        }
    }

    private static <T> QueryOutcome<T> joinOutcome(CompletableFuture<QueryOutcome<T>> future) {
        try {
            return future.join();
        } catch (CompletionException ce) {
            if (ce.getCause() instanceof RuntimeException runtimeEx) {
                return new QueryOutcome<>(null, runtimeEx);
            }
            return new QueryOutcome<>(null, ce);
        }
    }

    private void reconcileClosingPayment(PaymentOrder payment, TradeOrder order) {
        try {
            closeVerified(payment, order);
        } catch (BusinessException closeRace) {
            boolean converged = runtime.uow().readOnly(
                    tx -> !tx.get(PaymentOrder.class, payment.id()).isPending());
            if (!converged) {
                throw closeRace;
            }
        }
    }

    private void reconcilePayment(PaymentOrder payment) {
        record PaymentReconcileTarget(PaymentOrder payment, TradeOrder order) {}
        PaymentReconcileTarget current = runtime.uow().readOnly(tx -> new PaymentReconcileTarget(
                tx.get(PaymentOrder.class, payment.id()),
                tx.get(TradeOrder.class, payment.orderId())));
        if (!current.payment().isPending()) {
            return;
        }
        if (current.order().stateEnum() == TradeOrderState.CLOSING) {
            reconcileClosingPayment(current.payment(), current.order());
            return;
        }
        if (current.order().stateEnum() == TradeOrderState.PENDING_PAYMENT
                && current.payment().prepayRequestedAt() == null) {
            return;
        }
        String channelOutNo = channelOutNo(payment.id());
        try {
            applyPayment(port.query(payment.merchantId(), payment.payeeRef(), channelOutNo));
        } catch (BusinessException failure) {
            if (!failure.code().equals("WECHAT_HTTP_404"))
                throw failure;
        }
    }

    public Map<String, Integer> sweep() {
        return compensationSweep.get();
    }

    private volatile Duration unknownOfflineResolveAfter = RefundOrder.DEFAULT_UNKNOWN_OFFLINE_RESOLVE_AFTER;

    public WechatPaymentCases withUnknownOfflineResolveAfter(Duration window) {
        Objects.requireNonNull(window, "window");
        if (window.isNegative() || window.isZero()) {
            throw new IllegalArgumentException("unknownOfflineResolveAfter must be positive");
        }
        this.unknownOfflineResolveAfter = window;
        return this;
    }

    private boolean canResolveOffline(RefundOrder refundOrder) {
        return refundOrder.isEligibleForOfflineResolution(runtime.now(), unknownOfflineResolveAfter);
    }
}
