package com.yifulu.market.trigger;

import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.AppointmentCases;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.CartCases;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CheckoutCases;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.InventoryCases;
import com.yifulu.market.cases.InvoiceCases;
import com.yifulu.market.cases.ListingLifecycleCases;
import com.yifulu.market.cases.MerchantOnboardingCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.QuotationCases;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;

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
        return standard(
                support.authorization(),
                support.runtime(),
                merchant,
                listings,
                inventory,
                cart,
                quotations,
                appointments,
                checkout,
                payments,
                fulfillment,
                afterSales,
                evidence,
                reconciliation,
                identity,
                authorization,
                suppliers,
                invoices,
                wechatShipping);
    }

    public static CommandCatalog standard(
            ActorAuthorization actorAuthorization,
            ReadOnlyCaseRuntime runtime,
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
        Objects.requireNonNull(actorAuthorization, "actorAuthorization");
        Objects.requireNonNull(runtime, "runtime");
        var trade = new TradeResponseMapper(runtime.codec());
        var result = new ArrayList<CommandSpec<?>>();
        result.addAll(MerchantCommandRegistry.commands(merchant));
        result.addAll(SupplierCommandRegistry.commands(suppliers));
        result.addAll(ListingCommandRegistry.commands(listings, inventory));
        result.addAll(CommerceCommandRegistry.commands(trade, cart, quotations, appointments, checkout));
        result.addAll(PaymentCommandRegistry.commands(actorAuthorization, runtime, trade, payments, afterSales));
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
