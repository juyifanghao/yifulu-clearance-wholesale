package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.CommandRequests;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import com.yifulu.market.cases.AppointmentCases;
import com.yifulu.market.cases.CartCases;
import com.yifulu.market.cases.CheckoutCases;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.QuotationCases;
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
                CommandSpec.of(CommandId.CART_CHANGE, ScalarRequests.CartChange.class, "CartChange", cart::cart,
                        "authenticated; own resource", CommandResponses.Cart.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.CART_BATCH_CHANGE, ScalarRequests.CartBatchChange.class, "CartBatchChange",
                        cart::batchCart,
                        "authenticated; own resource", CommandResponses.Cart.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.QUOTATION_REQUEST, ScalarRequests.QuoteRequest.class, "QuoteRequest",
                        quotations::requestQuote,
                        "authenticated; own resource", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.QUOTATION_ISSUE, ScalarRequests.QuoteIssue.class, "QuoteIssue",
                        quotations::issueQuote,
                        "merchant.quote.reply", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.QUOTATION_ACCEPT, ScalarRequests.QuoteId.class, "QuoteId",
                        quotations::acceptQuote,
                        "authenticated; own resource", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.QUOTATION_WITHDRAW, ScalarRequests.QuoteId.class, "QuoteId",
                        quotations::withdrawQuote,
                        "owner or merchant.quote.reply", CommandResponses.Quotation.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.APPOINTMENT_REQUEST, ScalarRequests.AppointmentCreate.class,
                        "AppointmentCreate",
                        appointments::appointment,
                        "authenticated; own resource", CommandResponses.Appointment.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.APPOINTMENT_REPLY, ScalarRequests.AppointmentReply.class, "AppointmentReply",
                        appointments::appointmentReply,
                        "merchant.quote.reply or merchant.clearance.edit", CommandResponses.Appointment.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.APPOINTMENT_CANCEL, ScalarRequests.AppointmentId.class, "AppointmentId",
                        appointments::cancelAppointment,
                        "owner or merchant.quote.reply or merchant.clearance.edit", CommandResponses.Appointment.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.CHECKOUT_PREVIEW, CommandRequests.PreviewRequestDTO.class,
                        Commands.Preview.class, "Preview", CommandRequestMapper::from, checkout::preview,
                        "authenticated; own resource", CheckoutPreviewResponseDTO.class, trade::from),
                CommandSpec.of(CommandId.ORDER_PLACE, ScalarRequests.PlaceOrder.class, "PlaceOrder", checkout::place,
                        "authenticated; own resource", TradeOrderResponseDTO.class, trade::from));
    }
}
