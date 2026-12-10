package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.BankVerifyRequestDTO;
import com.yifulu.market.api.dto.payment.CloseUnpaidRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentOrderResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentVoucherResponseDTO;
import com.yifulu.market.api.dto.payment.RefundOrderResponseDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.api.dto.trade.ClosedOrderResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandResponseMapper;
import com.yifulu.market.trigger.TradeResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 订单取消、支付下单、银行转账凭证审核认领、测试确认、关单与迟到款原路退回命令控制器（8 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class PaymentCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final TradeResponseMapper trade;
    private final PaymentCases payments;
    private final AfterSalesCases afterSales;

    public PaymentCommandController(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            PaymentCases payments,
            AfterSalesCases afterSales) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.trade = new TradeResponseMapper(this.runtime.codec());
        this.payments = Objects.requireNonNull(payments, "payments");
        this.afterSales = Objects.requireNonNull(afterSales, "afterSales");
    }

    @CommandEndpoint("order.cancel")
    @PostMapping("/order.cancel")
    public TradeOrderResponseDTO cancelOrder(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody OrderIdRequestDTO request) {
        return trade.from(payments.cancel(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.create")
    @PostMapping("/payment.create")
    public PaymentOrderResponseDTO createPayment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody PaymentCreateRequestDTO request) {
        return CommandResponseMapper.from(payments.create(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.voucher")
    @PostMapping("/payment.voucher")
    public PaymentVoucherResponseDTO submitVoucher(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody VoucherSubmitRequestDTO request) {
        return CommandResponseMapper.from(payments.voucher(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.verifyBank")
    @PostMapping("/payment.verifyBank")
    public PaymentVoucherResponseDTO verifyBank(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BankVerifyRequestDTO request) {
        return CommandResponseMapper.from(payments.verifyBank(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.claimBank")
    @PostMapping("/payment.claimBank")
    public PaymentOrderResponseDTO claimBank(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BankClaimRequestDTO request) {
        return CommandResponseMapper.from(payments.claimBank(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.testConfirm")
    @PostMapping("/payment.testConfirm")
    public PaymentOrderResponseDTO testConfirm(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody TestPaymentRequestDTO request) {
        return CommandResponseMapper.from(payments.testConfirm(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.closeUnpaid")
    @PostMapping("/payment.closeUnpaid")
    public ClosedOrderResponseDTO closeUnpaid(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody CloseUnpaidRequestDTO request) {
        return trade.closedOrder(authorization, runtime, actor, payments.confirmUnpaid(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.reverseLate")
    @PostMapping("/payment.reverseLate")
    public RefundOrderResponseDTO reverseLatePayment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody LatePaymentRefundRequestDTO request) {
        return CommandResponseMapper.from(afterSales.resolveLatePayment(actor, idempotencyKey, request));
    }
}
