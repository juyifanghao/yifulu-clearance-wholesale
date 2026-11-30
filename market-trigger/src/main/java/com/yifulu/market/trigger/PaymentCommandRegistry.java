package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.*;
import java.util.List;

public final class PaymentCommandRegistry {
    private PaymentCommandRegistry() {
    }

    static List<CommandSpec<?>> commands(
            CaseSupport support, TradeResponseMapper trade,
            PaymentCases payments,
            AfterSalesCases afterSales) {
        return List.of(
                CommandSpec.of("order.cancel", ScalarRequests.OrderId.class, "OrderId", payments::cancel,
                        "authenticated; own resource", TradeOrderResponseDTO.class, trade::from),
                CommandSpec.of("payment.create", ScalarRequests.PaymentCreate.class, "PaymentCreate", payments::create,
                        "authenticated; own resource", CommandResponses.PaymentOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of("payment.voucher", ScalarRequests.VoucherSubmit.class, "VoucherSubmit",
                        payments::voucher,
                        "authenticated; own resource", CommandResponses.PaymentVoucher.class,
                        CommandResponseMapper::from),
                CommandSpec.of("payment.verifyBank", ScalarRequests.BankVerify.class, "BankVerify",
                        payments::verifyBank,
                        "platform.payment.verify; maker/checker and channel guards",
                        CommandResponses.PaymentVoucher.class, CommandResponseMapper::from),
                CommandSpec.of("payment.claimBank", ScalarRequests.BankClaim.class, "BankClaim", payments::claimBank,
                        "platform.payment.verify; maker/checker and channel guards",
                        CommandResponses.PaymentOrder.class, CommandResponseMapper::from),
                CommandSpec.of("payment.testConfirm", ScalarRequests.TestPayment.class, "TestPayment",
                        payments::testConfirm,
                        "platform.payment.verify; isolated TEST channel", CommandResponses.PaymentOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of("payment.closeUnpaid", ScalarRequests.CloseUnpaid.class, "CloseUnpaid",
                        "platform.payment.verify; maker/checker and channel guards",
                        List.of(TradeOrderResponseDTO.class, FinanceOrderResponseDTO.class),
                        (actor, key, command) -> trade.closedOrder(support, actor,
                                payments.confirmUnpaid(actor, key, command))),
                CommandSpec.of("payment.reverseLate", ScalarRequests.LatePaymentRefund.class, "LatePaymentRefund",
                        afterSales::resolveLatePayment,
                        "platform.payment.verify; maker/checker and channel guards", CommandResponses.RefundOrder.class,
                        CommandResponseMapper::from));
    }
}
