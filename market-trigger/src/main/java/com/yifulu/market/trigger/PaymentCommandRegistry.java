package com.yifulu.market.trigger;

import com.yifulu.market.cases.*;
import java.util.List;

public final class PaymentCommandRegistry {
    private PaymentCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(
            PaymentCases payments,
            AfterSalesCases afterSales) {
        return List.of(
                new CommandSpec<>("order.cancel", Commands.OrderId.class, payments::cancel),
                new CommandSpec<>("payment.create", Commands.PaymentCreate.class, payments::create),
                new CommandSpec<>("payment.voucher", Commands.VoucherSubmit.class, payments::voucher),
                new CommandSpec<>("payment.verifyBank", Commands.BankVerify.class, payments::verifyBank),
                new CommandSpec<>("payment.claimBank", Commands.BankClaim.class, payments::claimBank),
                new CommandSpec<>("payment.testConfirm", Commands.TestPayment.class, payments::testConfirm),
                new CommandSpec<>("payment.closeUnpaid", Commands.CloseUnpaid.class, payments::confirmUnpaid),
                new CommandSpec<>("payment.reverseLate", Commands.LatePaymentRefund.class,
                        afterSales::resolveLatePayment));
    }
}
