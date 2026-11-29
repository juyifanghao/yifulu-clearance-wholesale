package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.Commands;
import java.util.List;

public final class AfterSalesCommandRegistry {
    private AfterSalesCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(AfterSalesCases afterSales) {
        return List.of(
                CommandSpec.of("aftersales.open", Commands.AfterSalesOpen.class, afterSales::open,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of("aftersales.review", Commands.AfterSalesReview.class, afterSales::review,
                        "merchant.aftersales.review; disputed cases require independent platform.aftersales.decide",
                        CommandResponses.AfterSalesCase.class, CommandResponseMapper::from),
                CommandSpec.of("aftersales.dispute", Commands.AfterSalesDispute.class, afterSales::dispute,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of("aftersales.withdraw", Commands.AfterSalesId.class, afterSales::withdraw,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of("aftersales.return", Commands.ReturnGoods.class, afterSales::returnGoods,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of("aftersales.inspect", Commands.ReturnInspect.class, afterSales::inspect,
                        "merchant.aftersales.review; independent of buyer", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of("refund.request", Commands.AfterSalesId.class, afterSales::requestRefund,
                        "merchant.refund.request or independent platform.payment.verify",
                        CommandResponses.RefundOrder.class, CommandResponseMapper::from),
                CommandSpec.of("refund.confirm", Commands.RefundConfirm.class, afterSales::confirmRefund,
                        "platform.payment.verify; maker/checker and channel guards", CommandResponses.RefundOrder.class,
                        CommandResponseMapper::from));
    }
}
