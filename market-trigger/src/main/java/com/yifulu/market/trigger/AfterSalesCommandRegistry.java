package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.AfterSalesCases;
import java.util.List;

public final class AfterSalesCommandRegistry {
    private AfterSalesCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(AfterSalesCases afterSales) {
        return List.of(
                CommandSpec.of(CommandId.AFTERSALES_OPEN, ScalarRequests.AfterSalesOpen.class, "AfterSalesOpen",
                        afterSales::open,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.AFTERSALES_REVIEW, ScalarRequests.AfterSalesReview.class, "AfterSalesReview",
                        afterSales::review,
                        "merchant.aftersales.review; disputed cases require independent platform.aftersales.decide",
                        CommandResponses.AfterSalesCase.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.AFTERSALES_ATTRIBUTE_REFUND_SOURCE, ScalarRequests.AttributeRefundSource.class,
                        "AttributeRefundSource", afterSales::attributeRefundSource, "platform.aftersales.decide",
                        CommandResponses.AfterSalesCase.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.AFTERSALES_DISPUTE, ScalarRequests.AfterSalesDispute.class,
                        "AfterSalesDispute",
                        afterSales::dispute,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.AFTERSALES_WITHDRAW, ScalarRequests.AfterSalesId.class, "AfterSalesId",
                        afterSales::withdraw,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.AFTERSALES_RETURN, ScalarRequests.ReturnGoods.class, "ReturnGoods",
                        afterSales::returnGoods,
                        "authenticated; own resource", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.AFTERSALES_INSPECT, ScalarRequests.ReturnInspect.class, "ReturnInspect",
                        afterSales::inspect,
                        "merchant.aftersales.review; independent of buyer", CommandResponses.AfterSalesCase.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.REFUND_REQUEST, ScalarRequests.AfterSalesId.class, "AfterSalesId",
                        afterSales::requestRefund,
                        "merchant.refund.request or independent platform.payment.verify",
                        CommandResponses.RefundOrder.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.REFUND_CONFIRM, ScalarRequests.RefundConfirm.class, "RefundConfirm",
                        afterSales::confirmRefund,
                        "platform.payment.verify; maker/checker and channel guards", CommandResponses.RefundOrder.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.REFUND_CANCEL, ScalarRequests.RefundCancel.class, "RefundCancel",
                        afterSales::cancelRefund,
                        "platform.payment.verify; independent of owner and merchant",
                        CommandResponses.RefundOrder.class,
                        CommandResponseMapper::from));
    }
}
