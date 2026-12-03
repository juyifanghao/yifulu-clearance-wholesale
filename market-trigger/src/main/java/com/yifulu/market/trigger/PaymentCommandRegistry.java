package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.FinanceOrderResponseDTO;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import java.util.List;

public final class PaymentCommandRegistry {
    private PaymentCommandRegistry() {
    }

    static List<CommandSpec<?>> commands(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            TradeResponseMapper trade,
            PaymentCases payments,
            AfterSalesCases afterSales) {
        return List.of(
                CommandSpec.of(CommandId.ORDER_CANCEL, ScalarRequests.OrderId.class, "OrderId", payments::cancel,
                        "authenticated; own resource", TradeOrderResponseDTO.class, trade::from),
                CommandSpec.of(CommandId.PAYMENT_CREATE, ScalarRequests.PaymentCreate.class, "PaymentCreate",
                        payments::create,
                        "authenticated; own resource", CommandResponses.PaymentOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.PAYMENT_VOUCHER, ScalarRequests.VoucherSubmit.class, "VoucherSubmit",
                        payments::voucher,
                        "authenticated; own resource", CommandResponses.PaymentVoucher.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.PAYMENT_VERIFY_BANK, ScalarRequests.BankVerify.class, "BankVerify",
                        payments::verifyBank,
                        "platform.payment.verify; maker/checker and channel guards",
                        CommandResponses.PaymentVoucher.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.PAYMENT_CLAIM_BANK, ScalarRequests.BankClaim.class, "BankClaim",
                        payments::claimBank,
                        "platform.payment.verify; maker/checker and channel guards",
                        CommandResponses.PaymentOrder.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.PAYMENT_TEST_CONFIRM, ScalarRequests.TestPayment.class, "TestPayment",
                        payments::testConfirm,
                        "platform.payment.verify; isolated TEST channel", CommandResponses.PaymentOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.PAYMENT_CLOSE_UNPAID, ScalarRequests.CloseUnpaid.class, "CloseUnpaid",
                        "platform.payment.verify; maker/checker and channel guards",
                        List.of(TradeOrderResponseDTO.class, FinanceOrderResponseDTO.class),
                        (actor, key, command) -> trade.closedOrder(authorization, runtime, actor,
                                payments.confirmUnpaid(actor, key, command))),
                CommandSpec.of(CommandId.PAYMENT_REVERSE_LATE, ScalarRequests.LatePaymentRefund.class,
                        "LatePaymentRefund",
                        afterSales::resolveLatePayment,
                        "platform.payment.verify; maker/checker and channel guards", CommandResponses.RefundOrder.class,
                        CommandResponseMapper::from));
    }
}
