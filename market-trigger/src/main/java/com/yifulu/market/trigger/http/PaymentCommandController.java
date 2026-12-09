package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.ClosedOrderResponseDTO;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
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
            @RequestBody ScalarRequests.OrderId request) {
        return trade.from(payments.cancel(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.create")
    @PostMapping("/payment.create")
    public CommandResponses.PaymentOrder createPayment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.PaymentCreate request) {
        return CommandResponseMapper.from(payments.create(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.voucher")
    @PostMapping("/payment.voucher")
    public CommandResponses.PaymentVoucher submitVoucher(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.VoucherSubmit request) {
        return CommandResponseMapper.from(payments.voucher(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.verifyBank")
    @PostMapping("/payment.verifyBank")
    public CommandResponses.PaymentVoucher verifyBank(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.BankVerify request) {
        return CommandResponseMapper.from(payments.verifyBank(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.claimBank")
    @PostMapping("/payment.claimBank")
    public CommandResponses.PaymentOrder claimBank(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.BankClaim request) {
        return CommandResponseMapper.from(payments.claimBank(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.testConfirm")
    @PostMapping("/payment.testConfirm")
    public CommandResponses.PaymentOrder testConfirm(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.TestPayment request) {
        return CommandResponseMapper.from(payments.testConfirm(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.closeUnpaid")
    @PostMapping("/payment.closeUnpaid")
    public ClosedOrderResponseDTO closeUnpaid(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.CloseUnpaid request) {
        return trade.closedOrder(authorization, runtime, actor, payments.confirmUnpaid(actor, idempotencyKey, request));
    }

    @CommandEndpoint("payment.reverseLate")
    @PostMapping("/payment.reverseLate")
    public CommandResponses.RefundOrder reverseLatePayment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.LatePaymentRefund request) {
        return CommandResponseMapper.from(afterSales.resolveLatePayment(actor, idempotencyKey, request));
    }
}
