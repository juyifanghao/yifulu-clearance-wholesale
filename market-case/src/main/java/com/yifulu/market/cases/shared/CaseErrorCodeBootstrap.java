package com.yifulu.market.cases.shared;

import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 触发跨层与各业务子域受控 ErrorCode 枚举的确定性注册（不依赖基础设施层实现类）。 */
public final class CaseErrorCodeBootstrap {
    static {
        ErrorCodeRegistry.register(CommonErrorCode.values());
        ErrorCodeRegistry.register(SharedDomainErrorCode.values());
        ErrorCodeRegistry.register(IdentityErrorCode.values());
        ErrorCodeRegistry.register(MerchantErrorCode.values());
        ErrorCodeRegistry.register(CatalogErrorCode.values());
        ErrorCodeRegistry.register(WholesaleErrorCode.values());
        ErrorCodeRegistry.register(InventoryErrorCode.values());
        ErrorCodeRegistry.register(CartErrorCode.values());
        ErrorCodeRegistry.register(QuotationErrorCode.values());
        ErrorCodeRegistry.register(TradeErrorCode.values());
        ErrorCodeRegistry.register(PaymentErrorCode.values());
        ErrorCodeRegistry.register(FulfillmentErrorCode.values());
        ErrorCodeRegistry.register(AfterSalesErrorCode.values());
        ErrorCodeRegistry.register(InvoiceErrorCode.values());
        ErrorCodeRegistry.register(OperationsErrorCode.values());
    }

    private CaseErrorCodeBootstrap() {
    }

    public static void ensureRegistered() {
        // Class initialization registers all core/domain ErrorCode enums idempotently.
    }
}
