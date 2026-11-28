package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.*;
import java.util.List;

public final class PaymentCommandRegistry {
    private PaymentCommandRegistry() {
    }

    static List<CommandSpec<?>> commands(
            TradeResponseMapper trade,
            PaymentCases payments,
            AfterSalesCases afterSales) {
        return List.of(
                CommandSpec.of("order.cancel", Commands.OrderId.class, payments::cancel,
                        "authenticated; own resource", TradeOrderResponseDTO.class, trade::from),
                CommandSpec.of("payment.create", Commands.PaymentCreate.class, payments::create,
                        "authenticated; own resource", CommandResponses.PaymentOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of("payment.voucher", Commands.VoucherSubmit.class, payments::voucher,
                        "authenticated; own resource", CommandResponses.PaymentVoucher.class,
                        CommandResponseMapper::from),
                CommandSpec.of("payment.verifyBank", Commands.BankVerify.class, payments::verifyBank,
                        "platform.payment.verify; maker/checker and channel guards",
                        CommandResponses.PaymentVoucher.class, CommandResponseMapper::from),
                CommandSpec.of("payment.claimBank", Commands.BankClaim.class, payments::claimBank,
                        "platform.payment.verify; maker/checker and channel guards",
                        CommandResponses.PaymentOrder.class, CommandResponseMapper::from),
                CommandSpec.of("payment.testConfirm", Commands.TestPayment.class, payments::testConfirm,
                        "platform.payment.verify; isolated TEST channel", CommandResponses.PaymentOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of("payment.closeUnpaid", Commands.CloseUnpaid.class, payments::confirmUnpaid,
                        "platform.payment.verify; maker/checker and channel guards", FinanceOrderResponseDTO.class,
                        trade::forFinance),
                CommandSpec.of("payment.reverseLate", Commands.LatePaymentRefund.class, afterSales::resolveLatePayment,
                        "platform.payment.verify; maker/checker and channel guards", CommandResponses.RefundOrder.class,
                        CommandResponseMapper::from));
    }
}
