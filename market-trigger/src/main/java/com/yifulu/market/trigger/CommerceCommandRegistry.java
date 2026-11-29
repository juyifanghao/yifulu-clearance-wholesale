package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.*;
import java.util.List;

public final class CommerceCommandRegistry {
    private CommerceCommandRegistry() {
    }

    static List<CommandSpec<?>> commands(
            TradeResponseMapper trade,
            CartCases cart,
            QuotationCases quotations,
            AppointmentCases appointments,
            CheckoutCases checkout) {
        return List.of(
                CommandSpec.of("cart.change", ScalarRequests.CartChange.class, "CartChange", cart::cart,
                        "authenticated; own resource", CommandResponses.Cart.class, CommandResponseMapper::from),
                CommandSpec.of("cart.batchChange", ScalarRequests.CartBatchChange.class, "CartBatchChange",
                        cart::batchCart,
                        "authenticated; own resource", CommandResponses.Cart.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.request", ScalarRequests.QuoteRequest.class, "QuoteRequest",
                        quotations::requestQuote,
                        "authenticated; own resource", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.issue", ScalarRequests.QuoteIssue.class, "QuoteIssue", quotations::issueQuote,
                        "merchant.quote.reply", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.accept", ScalarRequests.QuoteId.class, "QuoteId", quotations::acceptQuote,
                        "authenticated; own resource", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.withdraw", ScalarRequests.QuoteId.class, "QuoteId", quotations::withdrawQuote,
                        "owner or merchant.quote.reply", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("appointment.request", ScalarRequests.AppointmentCreate.class, "AppointmentCreate",
                        appointments::appointment,
                        "authenticated; own resource", CommandResponses.Appointment.class, CommandResponseMapper::from),
                CommandSpec.of("appointment.reply", ScalarRequests.AppointmentReply.class, "AppointmentReply",
                        appointments::appointmentReply,
                        "merchant.quote.reply or merchant.clearance.edit", CommandResponses.Appointment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("appointment.cancel", ScalarRequests.AppointmentId.class, "AppointmentId",
                        appointments::cancelAppointment,
                        "owner or merchant.quote.reply or merchant.clearance.edit", CommandResponses.Appointment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("checkout.preview", CommandRequests.PreviewRequestDTO.class,
                        Commands.Preview.class, "Preview", CommandRequestMapper::from, checkout::preview,
                        "authenticated; own resource", CheckoutPreviewResponseDTO.class, trade::from),
                CommandSpec.of("order.place", ScalarRequests.PlaceOrder.class, "PlaceOrder", checkout::place,
                        "authenticated; own resource", TradeOrderResponseDTO.class, trade::from));
    }
}
