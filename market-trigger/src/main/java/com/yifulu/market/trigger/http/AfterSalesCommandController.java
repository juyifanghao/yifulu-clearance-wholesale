package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.aftersales.AfterSalesCaseResponseDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesCounterConfirmRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.AttributeRefundSourceRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.payment.RefundCancelRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.RefundOrderResponseDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 售后工单与退款全生命周期命令控制器（11 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class AfterSalesCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final AfterSalesCases afterSales;

    public AfterSalesCommandController(AfterSalesCases afterSales) {
        this.afterSales = Objects.requireNonNull(afterSales, "afterSales");
    }

    @CommandEndpoint("aftersales.open")
    @PostMapping("/aftersales.open")
    public AfterSalesCaseResponseDTO openAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AfterSalesOpenRequestDTO request) {
        return CommandResponseMapper.from(afterSales.open(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.review")
    @PostMapping("/aftersales.review")
    public AfterSalesCaseResponseDTO reviewAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AfterSalesReviewRequestDTO request) {
        return CommandResponseMapper.from(afterSales.review(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.confirmCounter")
    @PostMapping("/aftersales.confirmCounter")
    public AfterSalesCaseResponseDTO confirmCounterOffer(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AfterSalesCounterConfirmRequestDTO request) {
        return CommandResponseMapper.from(afterSales.confirmCounter(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.attributeRefundSource")
    @PostMapping("/aftersales.attributeRefundSource")
    public AfterSalesCaseResponseDTO attributeRefundSource(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AttributeRefundSourceRequestDTO request) {
        return CommandResponseMapper.from(afterSales.attributeRefundSource(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.dispute")
    @PostMapping("/aftersales.dispute")
    public AfterSalesCaseResponseDTO disputeAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AfterSalesDisputeRequestDTO request) {
        return CommandResponseMapper.from(afterSales.dispute(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.withdraw")
    @PostMapping("/aftersales.withdraw")
    public AfterSalesCaseResponseDTO withdrawAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AfterSalesIdRequestDTO request) {
        return CommandResponseMapper.from(afterSales.withdraw(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.return")
    @PostMapping("/aftersales.return")
    public AfterSalesCaseResponseDTO returnGoods(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ReturnGoodsRequestDTO request) {
        return CommandResponseMapper.from(afterSales.returnGoods(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.inspect")
    @PostMapping("/aftersales.inspect")
    public AfterSalesCaseResponseDTO inspectReturn(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ReturnInspectRequestDTO request) {
        return CommandResponseMapper.from(afterSales.inspect(actor, idempotencyKey, request));
    }

    @CommandEndpoint("refund.request")
    @PostMapping("/refund.request")
    public RefundOrderResponseDTO requestRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AfterSalesIdRequestDTO request) {
        return CommandResponseMapper.from(afterSales.requestRefund(actor, idempotencyKey, request));
    }

    @CommandEndpoint("refund.confirm")
    @PostMapping("/refund.confirm")
    public RefundOrderResponseDTO confirmRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RefundConfirmRequestDTO request) {
        return CommandResponseMapper.from(afterSales.confirmRefund(actor, idempotencyKey, request));
    }

    @CommandEndpoint("refund.cancel")
    @PostMapping("/refund.cancel")
    public RefundOrderResponseDTO cancelRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RefundCancelRequestDTO request) {
        return CommandResponseMapper.from(afterSales.cancelRefund(actor, idempotencyKey, request));
    }
}
