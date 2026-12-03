package com.yifulu.market.trigger;

import com.yifulu.market.cases.*;
import java.util.*;

/** 按业务上下文组合命令注册表，避免路由器保存整个用例容器。 */
public final class CommandCatalog {
    private final List<CommandSpec<?>> commands;

    private CommandCatalog(List<CommandSpec<?>> commands) {
        var seen = new HashSet<String>();
        for (CommandSpec<?> spec : commands) {
            if (!seen.add(spec.name())) {
                throw new IllegalStateException("Duplicate CommandSpec registration: " + spec.name());
            }
        }
        this.commands = List.copyOf(commands);
    }

    public static CommandCatalog standard(
            CaseSupport support,
            MerchantOnboardingCases merchant,
            ListingLifecycleCases listings,
            InventoryCases inventory,
            CartCases cart,
            QuotationCases quotations,
            AppointmentCases appointments,
            CheckoutCases checkout,
            PaymentCases payments,
            FulfillmentCases fulfillment,
            AfterSalesCases afterSales,
            EvidenceCases evidence,
            ReconciliationCases reconciliation,
            IdentityCases identity,
            AuthorizationCases authorization,
            SupplierCases suppliers,
            InvoiceCases invoices,
            WechatShippingSyncCases wechatShipping) {
        var trade = new TradeResponseMapper(support.codec);
        var result = new ArrayList<CommandSpec<?>>();
        result.addAll(MerchantCommandRegistry.commands(merchant));
        result.addAll(SupplierCommandRegistry.commands(suppliers));
        result.addAll(ListingCommandRegistry.commands(listings, inventory));
        result.addAll(CommerceCommandRegistry.commands(trade, cart, quotations, appointments, checkout));
        result.addAll(PaymentCommandRegistry.commands(support, trade, payments, afterSales));
        result.addAll(FulfillmentCommandRegistry.commands(fulfillment, wechatShipping));
        result.addAll(AfterSalesCommandRegistry.commands(afterSales));
        result.addAll(GovernanceCommandRegistry.commands(evidence, reconciliation, identity, authorization));
        result.addAll(InvoiceCommandRegistry.commands(invoices));
        return new CommandCatalog(result);
    }

    public List<CommandSpec<?>> commands() {
        return commands;
    }
}
