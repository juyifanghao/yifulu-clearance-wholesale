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
                CommandSpec.of("cart.change", Commands.CartChange.class, cart::cart,
                        "authenticated; own resource", CommandResponses.Cart.class, CommandResponseMapper::from),
                CommandSpec.of("cart.batchChange", Commands.CartBatchChange.class, cart::batchCart,
                        "authenticated; own resource", CommandResponses.Cart.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.request", Commands.QuoteRequest.class, quotations::requestQuote,
                        "authenticated; own resource", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.issue", Commands.QuoteIssue.class, quotations::issueQuote,
                        "merchant.quote.reply", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.accept", Commands.QuoteId.class, quotations::acceptQuote,
                        "authenticated; own resource", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("quotation.withdraw", Commands.QuoteId.class, quotations::withdrawQuote,
                        "owner or merchant.quote.reply", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of("appointment.request", Commands.AppointmentCreate.class, appointments::appointment,
                        "authenticated; own resource", CommandResponses.Appointment.class, CommandResponseMapper::from),
                CommandSpec.of("appointment.reply", Commands.AppointmentReply.class, appointments::appointmentReply,
                        "merchant.quote.reply or merchant.clearance.edit", CommandResponses.Appointment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("appointment.cancel", Commands.AppointmentId.class, appointments::cancelAppointment,
                        "owner or merchant.quote.reply or merchant.clearance.edit", CommandResponses.Appointment.class,
                        CommandResponseMapper::from),
                CommandSpec.mapped("checkout.preview", CommandRequests.PreviewRequestDTO.class,
                        Commands.Preview.class, CommandRequestMapper::from, checkout::preview,
                        "authenticated; own resource", CheckoutPreviewResponseDTO.class, trade::from),
                CommandSpec.of("order.place", Commands.PlaceOrder.class, checkout::place,
                        "authenticated; own resource", TradeOrderResponseDTO.class, trade::from));
    }
}
