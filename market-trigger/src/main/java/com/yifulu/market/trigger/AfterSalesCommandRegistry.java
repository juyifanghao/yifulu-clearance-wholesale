package com.yifulu.market.trigger;

import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.Commands;
import java.util.List;

public final class AfterSalesCommandRegistry {
    private AfterSalesCommandRegistry() {}

    public static List<CommandSpec<?>> commands(AfterSalesCases afterSales) {
        return List.of(
                new CommandSpec<>("aftersales.open", Commands.AfterSalesOpen.class, afterSales::open),
                new CommandSpec<>("aftersales.review", Commands.AfterSalesReview.class, afterSales::review),
                new CommandSpec<>("aftersales.dispute", Commands.AfterSalesDispute.class, afterSales::dispute),
                new CommandSpec<>("aftersales.withdraw", Commands.AfterSalesId.class, afterSales::withdraw),
                new CommandSpec<>("aftersales.return", Commands.ReturnGoods.class, afterSales::returnGoods),
                new CommandSpec<>("aftersales.inspect", Commands.ReturnInspect.class, afterSales::inspect),
                new CommandSpec<>("refund.request", Commands.AfterSalesId.class, afterSales::requestRefund),
                new CommandSpec<>("refund.confirm", Commands.RefundConfirm.class, afterSales::confirmRefund)
        );
    }
}

