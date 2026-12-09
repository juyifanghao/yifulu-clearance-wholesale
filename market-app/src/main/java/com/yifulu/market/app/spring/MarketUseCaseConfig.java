package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.AppointmentCases;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.CartCases;
import com.yifulu.market.cases.CaseRuntime;
import com.yifulu.market.cases.CheckoutCases;
import com.yifulu.market.cases.CommandKernel;
import com.yifulu.market.cases.EventJournal;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.InventoryCases;
import com.yifulu.market.cases.InvoiceCases;
import com.yifulu.market.cases.ListingLifecycleCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.MerchantOnboardingCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.PlatformMaintenanceCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.QuotationCases;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.CommandCatalog;
import java.time.Clock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 全部业务用例、只读查询门面、后台任务、命令注册表与路由内核的原生 Spring DI 装配配置。 */
@Configuration
public class MarketUseCaseConfig {

    @Bean
    AuthorizationCases authorizationCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new AuthorizationCases(kernel, authorization, journal, runtime);
    }

    @Bean
    IdentityCases identityCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            EventJournal journal,
            CaseRuntime runtime,
            WechatIdentityPort wechatIdentityPort,
            AuthorizationCases authorizationCases,
            UserSessionStore userSessionStore,
            MarketEnvironment marketEnv) {
        var identity = new IdentityCases(
                kernel, authorization, journal, runtime, wechatIdentityPort, authorizationCases, userSessionStore);
        MarketRuntimeConfig.bootstrapIdentityAndRoles(marketEnv.env(), identity, authorizationCases);
        return identity;
    }

    @Bean
    MerchantOnboardingCases merchantOnboardingCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            EventJournal journal,
            CaseRuntime runtime,
            AuthorizationCases authorizationCases) {
        var merchant = new MerchantOnboardingCases(kernel, authorization, journal, runtime, authorizationCases);
        merchant.backfillLegacyPayeeClaims();
        return merchant;
    }

    @Bean
    ListingLifecycleCases listingLifecycleCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new ListingLifecycleCases(kernel, authorization, journal, runtime);
    }

    @Bean
    InventoryCases inventoryCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new InventoryCases(kernel, authorization, journal, runtime);
    }

    @Bean
    CartCases cartCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new CartCases(kernel, authorization, journal, runtime);
    }

    @Bean
    QuotationCases quotationCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new QuotationCases(kernel, authorization, journal, runtime);
    }

    @Bean
    AppointmentCases appointmentCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new AppointmentCases(kernel, authorization, journal, runtime);
    }

    @Bean
    CheckoutCases checkoutCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new CheckoutCases(
                kernel, authorization, journal, runtime, TransactionalCheckoutStockRepository::new);
    }

    @Bean
    PaymentCases paymentCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            EventJournal journal,
            CaseRuntime runtime,
            WechatPayPort wechatPayPort) {
        return new PaymentCases(
                kernel, authorization, journal, runtime, wechatPayPort,
                TransactionalPaymentReservationRepository::new);
    }

    @Bean
    FulfillmentCases fulfillmentCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new FulfillmentCases(
                kernel, authorization, journal, runtime, TransactionalShipmentRecordingRepository::new);
    }

    @Bean
    AfterSalesCases afterSalesCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new AfterSalesCases(
                kernel, authorization, journal, runtime, TransactionalPaymentReservationRepository::new);
    }

    @Bean
    EvidenceCases evidenceCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            BlobPort blobPort,
            EvidenceStore evidenceStore) {
        return new EvidenceCases(kernel, authorization, runtime, blobPort, evidenceStore);
    }

    @Bean
    ReconciliationCases reconciliationCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new ReconciliationCases(kernel, authorization, journal, runtime);
    }

    @Bean
    SupplierCases supplierCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            EventJournal journal,
            CaseRuntime runtime,
            AuditLogStore auditLogStore) {
        return new SupplierCases(kernel, authorization, journal, runtime, auditLogStore);
    }

    @Bean
    InvoiceCases invoiceCases(
            CommandKernel kernel, ActorAuthorization authorization, EventJournal journal, CaseRuntime runtime) {
        return new InvoiceCases(kernel, authorization, journal, runtime);
    }

    @Bean
    WechatShippingSyncCases wechatShippingSyncCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            EventJournal journal,
            CaseRuntime runtime,
            WechatShippingPort wechatShippingPort) {
        return new WechatShippingSyncCases(kernel, authorization, journal, runtime, wechatShippingPort);
    }

    @Bean
    LogisticsQueryCases logisticsQueryCases(
            CommandKernel kernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            LogisticsTrackingPort logisticsTrackingPort,
            WaybillPort waybillPort) {
        return new LogisticsQueryCases(kernel, authorization, runtime, logisticsTrackingPort, waybillPort);
    }

    @Bean
    WechatPaymentCases wechatPaymentCases(
            MarketEnvironment marketEnv,
            CommandKernel kernel,
            ActorAuthorization authorization,
            EventJournal journal,
            CaseRuntime runtime,
            PaymentCases paymentCases,
            AfterSalesCases afterSalesCases,
            WechatPayPort wechatPayPort,
            AuditLogStore auditLogStore) {
        if (marketEnv.wechatPaySimulator() || marketEnv.wechatPayEnabled()) {
            return new WechatPaymentCases(
                    kernel, authorization, journal, runtime, paymentCases, afterSalesCases, wechatPayPort,
                    auditLogStore);
        }
        return null;
    }

    @Bean
    PlatformMaintenanceCases platformMaintenanceCases(
            ActorAuthorization authorization, CaseRuntime runtime, AuditLogStore auditLogStore) {
        return new PlatformMaintenanceCases(authorization, runtime, auditLogStore);
    }

    @Bean
    QueryFacade queryFacade(
            ActorAuthorization authorization,
            CaseRuntime runtime,
            CatalogUnitOfWork uow,
            AuditLogStore auditLogStore,
            InboxStore inboxStore,
            ReviewRecordStore reviewRecordStore) {
        return new QueryFacade(authorization, runtime, uow, auditLogStore, inboxStore, reviewRecordStore);
    }

    @Bean
    ReliabilityJobs reliabilityJobs(
            EventJournal journal,
            CaseRuntime runtime,
            PaymentCases paymentCases,
            InboxStore inboxStore,
            WechatShippingSyncCases wechatShippingSyncCases) {
        var jobs = new ReliabilityJobs(journal, runtime, paymentCases, inboxStore);
        jobs.attachWechatShipping(wechatShippingSyncCases);
        return jobs;
    }

    @Bean
    CommandCatalog commandCatalog(
            ActorAuthorization actorAuthorization,
            CaseRuntime caseRuntime,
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
        return CommandCatalog.standard(
                actorAuthorization, caseRuntime, merchant, listings, inventory, cart, quotations, appointments,
                checkout, payments, fulfillment, afterSales, evidence, reconciliation, identity, authorization,
                suppliers, invoices, wechatShipping);
    }

    @Bean
    ApiRateLimiters apiRateLimiters(Clock clock) {
        return new ApiRateLimiters(clock);
    }

    @Bean
    ApiRouter apiRouter(
            ActorAuthorization actorAuthorization,
            CaseRuntime caseRuntime,
            PlatformMaintenanceCases maintenance,
            ReconciliationCases reconciliation,
            IdentityCases identity,
            FulfillmentCases fulfillment,
            SupplierCases suppliers,
            EvidenceCases evidence,
            QueryFacade queries,
            ReliabilityJobs jobs,
            CommandCatalog commandCatalog,
            ApiRateLimiters rateLimiters,
            ObjectProvider<WechatPaymentCases> wechatPaymentProvider,
            WechatShippingSyncCases wechatShipping,
            LogisticsQueryCases logistics) {
        var apiRouter = new ApiRouter(
                actorAuthorization, caseRuntime, maintenance, reconciliation, identity,
                fulfillment, suppliers, evidence, queries, jobs, commandCatalog, rateLimiters);
        var wechat = wechatPaymentProvider.getIfAvailable();
        if (wechat != null) {
            apiRouter.enableWechat(wechat);
        }
        apiRouter.enableWechatShipping(wechatShipping);
        apiRouter.enableLogistics(logistics);
        return apiRouter;
    }
}
