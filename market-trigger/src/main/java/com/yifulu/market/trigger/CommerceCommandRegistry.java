package com.yifulu.market.trigger;

import com.yifulu.market.cases.*;
import java.util.List;

public final class CommerceCommandRegistry {
    private CommerceCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(
            CartCases cart,
            QuotationCases quotations,
            AppointmentCases appointments,
            CheckoutCases checkout) {
        return List.of(
                new CommandSpec<>("cart.change", Commands.CartChange.class, cart::cart),
                new CommandSpec<>("cart.batchChange", Commands.CartBatchChange.class, cart::batchCart),
                new CommandSpec<>("quotation.request", Commands.QuoteRequest.class, quotations::requestQuote),
                new CommandSpec<>("quotation.issue", Commands.QuoteIssue.class, quotations::issueQuote),
                new CommandSpec<>("quotation.accept", Commands.QuoteId.class, quotations::acceptQuote),
                new CommandSpec<>("quotation.withdraw", Commands.QuoteId.class, quotations::withdrawQuote),
                new CommandSpec<>("appointment.request", Commands.AppointmentCreate.class, appointments::appointment),
                new CommandSpec<>("appointment.reply", Commands.AppointmentReply.class, appointments::appointmentReply),
                new CommandSpec<>("appointment.cancel", Commands.AppointmentId.class, appointments::cancelAppointment),
                new CommandSpec<>("checkout.preview", Commands.Preview.class, checkout::preview),
                new CommandSpec<>("order.place", Commands.PlaceOrder.class, checkout::place));
    }
}
