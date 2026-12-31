package com.yifulu.market.infrastructure.adapter.port.wechat;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.domain.payment.adapter.port.WechatPaySimulatorPort;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import static com.yifulu.market.types.BusinessException.require;
/**
 * 仅演示的微信支付模拟渠道：不发起任何外部网络请求，不产生真实扣款/退款，永远不能作为真实资金到账证据。
 * 只由 MarketExternalPortsConfig 在 LIVE_MODE=false、WECHAT_PAY_SIMULATOR_ENABLED=true 且无任何真实商户凭据时装配。
 * 仅维护“模拟渠道侧”账单状态（DATA_DIR/wechat-pay-simulator.json），不直接读写本地业务数据库；
 * 本地订单入账/关单/退款仍必须经 WechatPaymentCases 的查单与事实校验链路提交。
 * 拒绝一切外部 /api/wechat/notify 回调，防止未验签报文伪造入账。
 */
public final class WechatPaySimulator implements WechatPaySimulatorPort {
    public static final String PREFIX = "SIMULATED_";
    public record Trade(String outTradeNo, String merchantId, String payeeRef, long amountCents, String payerOpenId,
            String state,
            String transactionId, Instant paidAt, Instant expiresAt, int failedAttempts) {}
    public record Refund(String outRefundNo, String outTradeNo, String refundId, long refundCents, String status,
            Instant refundedAt) {
        public Refund(String outRefundNo, String outTradeNo, String refundId, long refundCents, String status) {
            this(outRefundNo, outTradeNo, refundId, refundCents, status, null);
        }
    }
    public record State(List<Trade> trades, List<Refund> refunds) {}
    private final Path file;
    private final Codec codec;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Trade> trades = new LinkedHashMap<>();
    private final Map<String, Refund> refunds = new LinkedHashMap<>();
    public WechatPaySimulator(Path file, Codec codec, Clock clock) {
        this.file = file.toAbsolutePath();
        this.codec = codec;
        this.clock = clock;
        try {
            if (Files.exists(this.file)) {
                var state = codec.decode(Files.readString(this.file, StandardCharsets.UTF_8), State.class);
                if (state.trades() != null)
                    for (var t : state.trades())
                        trades.put(t.outTradeNo(), t);
                if (state.refunds() != null)
                    for (var r : state.refunds())
                        refunds.put(r.outRefundNo(), r);
            }
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("Cannot read WeChat Pay simulator state", e);
        }
    }
    private void persist() {
        try {
            Files.createDirectories(file.getParent());
            Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
            byte[] bytes = codec.encode(new State(List.copyOf(trades.values()), List.copyOf(refunds.values())))
                    .getBytes(StandardCharsets.UTF_8);
            try (var out = FileChannel.open(tmp, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING,
                    StandardOpenOption.WRITE)) {
                var buf = ByteBuffer.wrap(bytes);
                while (buf.hasRemaining())
                    out.write(buf);
                out.force(true);
            }
            try {
                Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (java.io.IOException e) {
            throw new BusinessException(PaymentErrorCode.WECHAT_RESULT_UNKNOWN);
        }
    }
    private String token(String kind) {
        var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        var b = new StringBuilder(PREFIX).append(kind);
        for (int i = 0; i < 20; i++)
            b.append(chars.charAt(random.nextInt(chars.length())));
        return b.toString();
    }
    private static String normalizeOutcome(String outcome) {
        if (outcome == null)
            throw new BusinessException(CommonErrorCode.INVALID_SIMULATED_OUTCOME);
        return switch (outcome) {
            case "SUCCESS" -> "SUCCESS";
            case "CLOSED" -> "CLOSED";
            case "FAIL", "FAILURE", "PAYERROR" -> "PAYERROR";
            default -> throw new BusinessException(CommonErrorCode.INVALID_SIMULATED_OUTCOME);
        };
    }
    private Trade trade(String merchant, String payee, String no) {
        var t = trades.get(no);
        if (t == null)
            throw new BusinessException(GatewayErrorCode.WECHAT_HTTP_404);
        require(t.merchantId().equals(merchant) && t.payeeRef().equals(payee),
                GatewayErrorCode.WECHAT_ACCOUNT_MISMATCH);
        return t;
    }
    private Trade with(Trade t, String state, String tx, Instant paidAt, int failed) {
        return new Trade(t.outTradeNo(), t.merchantId(), t.payeeRef(), t.amountCents(), t.payerOpenId(), state, tx,
                paidAt, t.expiresAt(), failed);
    }
    /** 演示环境中获批卖家的收款引用可走模拟渠道；不代表该卖家已具备真实微信商户资质。 */
    public boolean configured(String merchant, String payee) {
        return merchant != null && !merchant.isBlank() && payee != null && !payee.isBlank();
    }
    private void ensurePendingTrade(String merchantId, String payeeRef, String outTradeNo, long amountCents,
            String openId, Instant expiresAt) {
        require(configured(merchantId, payeeRef), PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        require(amountCents > 0, CommonErrorCode.INVALID_AMOUNT);
        require(expiresAt != null && expiresAt.isAfter(clock.instant()), TradeErrorCode.ORDER_NOT_PAYABLE);
        require(outTradeNo != null && outTradeNo.matches("[A-Za-z0-9_-]{1,64}"),
                GatewayErrorCode.INVALID_PROVIDER_ORDER_NO);
        String normalizedOpenId = openId == null ? "" : openId;
        var old = trades.get(outTradeNo);
        if (old == null) {
            trades.put(outTradeNo,
                    new Trade(outTradeNo, merchantId, payeeRef, amountCents, normalizedOpenId,
                            "NOTPAY", null, null, expiresAt, 0));
            persist();
        } else {
            require(old.merchantId().equals(merchantId)
                    && old.payeeRef().equals(payeeRef)
                    && old.amountCents() == amountCents, GatewayErrorCode.WECHAT_OUT_TRADE_NO_USED);
            require(Set.of("NOTPAY", "PAYERROR").contains(old.state()),
                    old.state().equals("SUCCESS")
                            ? (ErrorCode) PaymentErrorCode.WECHAT_ORDER_PAID
                            : GatewayErrorCode.WECHAT_ORDER_CLOSED);
            String resolvedOpenId = !old.payerOpenId().isBlank() ? old.payerOpenId() : normalizedOpenId;
            if (!old.state().equals("NOTPAY") || !old.payerOpenId().equals(resolvedOpenId)) {
                trades.put(outTradeNo,
                        new Trade(old.outTradeNo(), old.merchantId(), old.payeeRef(), old.amountCents(),
                                resolvedOpenId, "NOTPAY", null, null, old.expiresAt(), old.failedAttempts()));
                persist();
            }
        }
    }
    public synchronized Prepay prepay(PayRequest prepayRequest) {
        ensurePendingTrade(prepayRequest.merchantId(), prepayRequest.payeeRef(), prepayRequest.outTradeNo(),
                prepayRequest.amountCents(), prepayRequest.openId(), prepayRequest.expiresAt());
        String nonce = UUID.randomUUID().toString().replace("-", "");
        // signType/paySign 故意不是合法微信签名：即便被误传给 wx.requestPayment 也不可能发起真实扣款。
        return new Prepay(Long.toString(clock.instant().getEpochSecond()), nonce,
                "prepay_id=" + PREFIX + prepayRequest.outTradeNo(), "SIMULATED", "SIMULATED-NOT-A-WECHAT-SIGNATURE");
    }
    @Override
    public synchronized NativePrepay prepayNative(NativePayRequest prepayRequest) {
        ensurePendingTrade(prepayRequest.merchantId(), prepayRequest.payeeRef(), prepayRequest.outTradeNo(),
                prepayRequest.amountCents(), "", prepayRequest.expiresAt());
        return new NativePrepay("weixin://wxpay/bizpayurl?pr=SIM_" + prepayRequest.outTradeNo(),
                prepayRequest.outTradeNo());
    }
    public synchronized void simulatePayment(String merchant, String payee, String no, String outcome) {
        String target = normalizeOutcome(outcome);
        var existing = trades.get(no);
        require(existing != null, GatewayErrorCode.WECHAT_SIMULATOR_PREPAY_REQUIRED);
        var simulatedTrade = trade(merchant, payee, no);
        if (simulatedTrade.state().equals("SUCCESS")) {
            require(target.equals("SUCCESS"), PaymentErrorCode.WECHAT_ORDER_PAID);
            return;
        }
        if (simulatedTrade.state().equals("CLOSED")) {
            require(target.equals("CLOSED"), GatewayErrorCode.WECHAT_SIMULATOR_TRADE_CLOSED);
            return;
        }
        require(Set.of("NOTPAY", "PAYERROR").contains(simulatedTrade.state()),
                GatewayErrorCode.WECHAT_SIMULATOR_TRADE_CLOSED);
        if (target.equals("CLOSED")) {
            trades.put(no, with(simulatedTrade, "CLOSED", null, null, simulatedTrade.failedAttempts()));
            persist();
            return;
        }
        require(clock.instant().isBefore(simulatedTrade.expiresAt()), TradeErrorCode.ORDER_NOT_PAYABLE);
        if (target.equals("SUCCESS")) {
            String payerOpenId = simulatedTrade.payerOpenId().isBlank()
                    ? "SIMULATED_NATIVE_PAYER_" + no
                    : simulatedTrade.payerOpenId();
            trades.put(no, new Trade(simulatedTrade.outTradeNo(), simulatedTrade.merchantId(),
                    simulatedTrade.payeeRef(), simulatedTrade.amountCents(), payerOpenId,
                    "SUCCESS", token("TX_"), clock.instant(),
                    simulatedTrade.expiresAt(), simulatedTrade.failedAttempts()));
        } else {
            trades.put(no, with(simulatedTrade, "PAYERROR", null, null, simulatedTrade.failedAttempts() + 1));
        }
        persist();
    }
    public synchronized void sealUncreatedClosed(String merchant, String payee, String no, long amountCents) {
        require(configured(merchant, payee), PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        require(no != null && no.matches("[A-Za-z0-9_-]{1,64}"), GatewayErrorCode.INVALID_PROVIDER_ORDER_NO);
        if (!trades.containsKey(no)) {
            trades.put(no, new Trade(no, merchant, payee, amountCents, "", "CLOSED", null, null, clock.instant(), 0));
            persist();
        }
    }
    public synchronized PaymentFact query(String merchant, String payee, String no) {
        var t = trade(merchant, payee, no);
        boolean paid = t.state().equals("SUCCESS");
        return new PaymentFact(t.merchantId(), t.payeeRef(), t.outTradeNo(), t.transactionId(),
                paid ? t.payerOpenId() : null, t.amountCents(), "CNY", t.state(), t.paidAt());
    }
    public synchronized void close(String merchant, String payee, String no) {
        var t = trade(merchant, payee, no);
        require(!t.state().equals("SUCCESS"), PaymentErrorCode.WECHAT_ORDER_PAID);
        if (!t.state().equals("CLOSED")) {
            trades.put(no, with(t, "CLOSED", null, null, t.failedAttempts()));
            persist();
        }
    }
    /** 模拟退款立即返回 SUCCESS；同一 out_refund_no 幂等返回原结果，超额或参数不符拒绝。 */
    public synchronized RefundFact refund(RefundRequest refundRequest) {
        var originalTrade = trade(refundRequest.merchantId(), refundRequest.payeeRef(), refundRequest.outTradeNo());
        require(originalTrade.state().equals("SUCCESS"), GatewayErrorCode.WECHAT_TRADE_NOT_PAID);
        require(Objects.equals(originalTrade.transactionId(), refundRequest.transactionId())
                && originalTrade.amountCents() == refundRequest.totalCents(),
                GatewayErrorCode.WECHAT_REFUND_PARAM_MISMATCH);
        var old = refunds.get(refundRequest.outRefundNo());
        if (old != null) {
            require(old.outTradeNo().equals(refundRequest.outTradeNo())
                    && old.refundCents() == refundRequest.refundCents(),
                    GatewayErrorCode.WECHAT_REFUND_PARAM_MISMATCH);
            return fact(originalTrade, old);
        }
        require(refundRequest.outRefundNo() != null && refundRequest.outRefundNo().matches("[A-Za-z0-9_-]{1,64}"),
                GatewayErrorCode.INVALID_PROVIDER_ORDER_NO);
        long used = refunds.values().stream().filter(x -> x.outTradeNo().equals(refundRequest.outTradeNo()))
                .mapToLong(Refund::refundCents).sum();
        require(refundRequest.refundCents() > 0 && used + refundRequest.refundCents() <= originalTrade.amountCents(),
                GatewayErrorCode.WECHAT_REFUND_AMOUNT_EXCEEDED);
        var created = new Refund(refundRequest.outRefundNo(), refundRequest.outTradeNo(), token("REFUND_"),
                refundRequest.refundCents(), "SUCCESS",
                clock.instant());
        refunds.put(created.outRefundNo(), created);
        persist();
        return fact(originalTrade, created);
    }
    public synchronized RefundFact queryRefund(String merchant, String payee, String no) {
        var r = refunds.get(no);
        if (r == null)
            throw new BusinessException(GatewayErrorCode.WECHAT_HTTP_404);
        return fact(trade(merchant, payee, r.outTradeNo()), r);
    }
    private RefundFact fact(Trade t, Refund r) {
        return new RefundFact(t.merchantId(), t.payeeRef(), t.outTradeNo(), r.outRefundNo(), t.transactionId(),
                r.refundId(), t.amountCents(), r.refundCents(), "CNY", r.status(), r.refundedAt());
    }
    public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
        throw new BusinessException(GatewayErrorCode.WECHAT_SIMULATOR_NOTIFICATION_REJECTED);
    }
}
