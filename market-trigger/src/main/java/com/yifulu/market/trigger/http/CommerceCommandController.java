package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartResponseDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentIdRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentResponseDTO;
import com.yifulu.market.api.dto.trade.OrderConfirmFreightRequestDTO;
import com.yifulu.market.api.dto.trade.OrderExtendDeadlineRequestDTO;
import com.yifulu.market.api.dto.trade.OrderQuoteFreightRequestDTO;
import com.yifulu.market.api.dto.trade.OrderUpdateAddressRequestDTO;
import com.yifulu.market.api.dto.trade.PlaceOrderRequestDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.api.dto.trade.QuotationResponseDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.api.dto.trade.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.cases.commerce.AppointmentCases;
import com.yifulu.market.cases.cart.CartCases;
import com.yifulu.market.cases.commerce.CheckoutCases;
import com.yifulu.market.cases.commerce.QuotationCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandRequestMapper;
import com.yifulu.market.trigger.CommandResponseMapper;
import com.yifulu.market.trigger.TradeResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 进货车、议价报价、预约看货、结算预览与下单命令控制器（11 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class CommerceCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final TradeResponseMapper trade;
    private final CartCases cart;
    private final QuotationCases quotations;
    private final AppointmentCases appointments;
    private final CheckoutCases checkout;

    public CommerceCommandController(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            CartCases cart,
            QuotationCases quotations,
            AppointmentCases appointments,
            CheckoutCases checkout) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.trade = new TradeResponseMapper(this.runtime.codec());
        this.cart = Objects.requireNonNull(cart, "cart");
        this.quotations = Objects.requireNonNull(quotations, "quotations");
        this.appointments = Objects.requireNonNull(appointments, "appointments");
        this.checkout = Objects.requireNonNull(checkout, "checkout");
    }

    @CommandEndpoint("cart.change")
    @PostMapping("/cart.change")
    public CartResponseDTO changeCart(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody CartChangeRequestDTO request) {
        return CommandResponseMapper.from(cart.cart(actor, idempotencyKey, request));
    }

    @CommandEndpoint("cart.batchChange")
    @PostMapping("/cart.batchChange")
    public CartResponseDTO batchChangeCart(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody CartBatchChangeRequestDTO request) {
        return CommandResponseMapper.from(cart.batchCart(actor, idempotencyKey, request));
    }

    @CommandEndpoint("quotation.request")
    @PostMapping("/quotation.request")
    public QuotationResponseDTO requestQuotation(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody QuoteRequestDTO request) {
        return CommandResponseMapper.from(quotations.requestQuote(actor, idempotencyKey, request));
    }

    @CommandEndpoint("quotation.issue")
    @PostMapping("/quotation.issue")
    public QuotationResponseDTO issueQuotation(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody QuoteIssueRequestDTO request) {
        return CommandResponseMapper.from(quotations.issueQuote(actor, idempotencyKey, request));
    }

    @CommandEndpoint("quotation.accept")
    @PostMapping("/quotation.accept")
    public QuotationResponseDTO acceptQuotation(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody QuoteIdRequestDTO request) {
        return CommandResponseMapper.from(quotations.acceptQuote(actor, idempotencyKey, request));
    }

    @CommandEndpoint("quotation.withdraw")
    @PostMapping("/quotation.withdraw")
    public QuotationResponseDTO withdrawQuotation(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody QuoteIdRequestDTO request) {
        return CommandResponseMapper.from(quotations.withdrawQuote(actor, idempotencyKey, request));
    }

    @CommandEndpoint("appointment.request")
    @PostMapping("/appointment.request")
    public AppointmentResponseDTO requestAppointment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AppointmentCreateRequestDTO request) {
        return CommandResponseMapper.from(appointments.appointment(actor, idempotencyKey, request));
    }

    @CommandEndpoint("appointment.reply")
    @PostMapping("/appointment.reply")
    public AppointmentResponseDTO replyAppointment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AppointmentReplyRequestDTO request) {
        return CommandResponseMapper.from(appointments.appointmentReply(actor, idempotencyKey, request));
    }

    @CommandEndpoint("appointment.cancel")
    @PostMapping("/appointment.cancel")
    public AppointmentResponseDTO cancelAppointment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AppointmentIdRequestDTO request) {
        return CommandResponseMapper.from(appointments.cancelAppointment(actor, idempotencyKey, request));
    }

    @CommandEndpoint("checkout.preview")
    @PostMapping("/checkout.preview")
    public CheckoutPreviewResponseDTO previewCheckout(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody PreviewRequestDTO request) {
        return trade.from(checkout.preview(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("order.place")
    @PostMapping("/order.place")
    public TradeOrderResponseDTO placeOrder(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody PlaceOrderRequestDTO request) {
        return trade.from(checkout.place(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("order.quoteFreight")
    @PostMapping("/order.quoteFreight")
    public TradeOrderResponseDTO quoteFreight(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody OrderQuoteFreightRequestDTO request) {
        return trade.fromForActor(authorization, runtime, actor, checkout.quoteFreight(actor, idempotencyKey, request));
    }

    @CommandEndpoint("order.confirmFreight")
    @PostMapping("/order.confirmFreight")
    public TradeOrderResponseDTO confirmFreight(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody OrderConfirmFreightRequestDTO request) {
        return trade.from(checkout.confirmFreight(actor, idempotencyKey, request));
    }

    @CommandEndpoint("order.updateShippingAddress")
    @PostMapping("/order.updateShippingAddress")
    public TradeOrderResponseDTO updateShippingAddress(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody OrderUpdateAddressRequestDTO request) {
        return trade.fromForActor(
                authorization, runtime, actor, checkout.updateShippingAddress(actor, idempotencyKey, request));
    }

    @CommandEndpoint("order.extendPaymentDeadline")
    @PostMapping("/order.extendPaymentDeadline")
    public TradeOrderResponseDTO extendPaymentDeadline(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody OrderExtendDeadlineRequestDTO request) {
        return trade.fromForActor(
                authorization, runtime, actor, checkout.extendPaymentDeadline(actor, idempotencyKey, request));
    }
}
