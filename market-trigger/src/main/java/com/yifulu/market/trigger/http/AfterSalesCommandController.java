package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 售后工单与退款全生命周期命令控制器（10 条显式端点）。 */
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
    public CommandResponses.AfterSalesCase openAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AfterSalesOpen request) {
        return CommandResponseMapper.from(afterSales.open(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.review")
    @PostMapping("/aftersales.review")
    public CommandResponses.AfterSalesCase reviewAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AfterSalesReview request) {
        return CommandResponseMapper.from(afterSales.review(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.attributeRefundSource")
    @PostMapping("/aftersales.attributeRefundSource")
    public CommandResponses.AfterSalesCase attributeRefundSource(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AttributeRefundSource request) {
        return CommandResponseMapper.from(afterSales.attributeRefundSource(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.dispute")
    @PostMapping("/aftersales.dispute")
    public CommandResponses.AfterSalesCase disputeAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AfterSalesDispute request) {
        return CommandResponseMapper.from(afterSales.dispute(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.withdraw")
    @PostMapping("/aftersales.withdraw")
    public CommandResponses.AfterSalesCase withdrawAfterSales(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AfterSalesId request) {
        return CommandResponseMapper.from(afterSales.withdraw(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.return")
    @PostMapping("/aftersales.return")
    public CommandResponses.AfterSalesCase returnGoods(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.ReturnGoods request) {
        return CommandResponseMapper.from(afterSales.returnGoods(actor, idempotencyKey, request));
    }

    @CommandEndpoint("aftersales.inspect")
    @PostMapping("/aftersales.inspect")
    public CommandResponses.AfterSalesCase inspectReturn(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.ReturnInspect request) {
        return CommandResponseMapper.from(afterSales.inspect(actor, idempotencyKey, request));
    }

    @CommandEndpoint("refund.request")
    @PostMapping("/refund.request")
    public CommandResponses.RefundOrder requestRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AfterSalesId request) {
        return CommandResponseMapper.from(afterSales.requestRefund(actor, idempotencyKey, request));
    }

    @CommandEndpoint("refund.confirm")
    @PostMapping("/refund.confirm")
    public CommandResponses.RefundOrder confirmRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.RefundConfirm request) {
        return CommandResponseMapper.from(afterSales.confirmRefund(actor, idempotencyKey, request));
    }

    @CommandEndpoint("refund.cancel")
    @PostMapping("/refund.cancel")
    public CommandResponses.RefundOrder cancelRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.RefundCancel request) {
        return CommandResponseMapper.from(afterSales.cancelRefund(actor, idempotencyKey, request));
    }
}
