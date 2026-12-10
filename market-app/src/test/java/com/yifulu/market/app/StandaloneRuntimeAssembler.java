package com.yifulu.market.app;

import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.identity.DefaultActorAuthorization;
import com.yifulu.market.cases.shared.DefaultCaseRuntime;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.shared.DefaultEventJournal;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import java.nio.file.Path;
import java.time.Clock;
import java.util.Map;

/** 仅限测试夹具使用的无 Spring 轻量装配器（供 MySQL IT 与并发测试配合 {@code MockMvcApiDriver} 驱动原生控制器）。 */
final class StandaloneRuntimeAssembler {
    record Components(
            CaseRuntime runtime,
            ActorAuthorization authorization,
            EventJournal journal,
            CommandKernel kernel,
            CatalogUnitOfWork uow,
            ObjectStorageAccessPort objectStorage,
            WechatPayPort wechatPayPort,
            IdentityCases identity,
            TrustedProxyResolver proxyResolver,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            WechatShippingSyncCases wechatShipping,
            LogisticsQueryCases logistics,
            DiagnosticLogPort log) {}

    private StandaloneRuntimeAssembler() {
    }

    static Components assemble(
            Map<String, String> env,
            WechatShippingPort shippingPortOverride,
            DiagnosticLogPort logOverride,
            CatalogUnitOfWork uowOverride,
            ObjectStorageAccessPort objectStorageOverride) {
        MarketRuntimeConfig.validateCoreEnvironment(env);
        boolean live = MarketRuntimeConfig.isLive(env);
        boolean wechatSimulator = MarketRuntimeConfig.wechatPaySimulatorEnabled(env, live);
        String secret = MarketRuntimeConfig.requirePickupSecret(env);
        CatalogUnitOfWork uow = resolveUnitOfWork(uowOverride);
        try {
            var clock = Clock.systemUTC();
            DiagnosticLogPort log = logOverride != null
                    ? logOverride
                    : new StructuredJsonLogger(clock, System.err::println);
            var proxyResolver = TrustedProxyResolver.fromEnvironment(env);
            var codec = new StrictJacksonJsonCodec();
            var security = new SecurityAdapter(secret);
            boolean allowPlaintextRead = MarketRuntimeConfig.parseAllowPlaintextRead(env, live);
            Path dataDir = MarketRuntimeConfig.dataDir(env);
            MarketRuntimeConfig.verifyPiiPlaintextGate(uow, allowPlaintextRead, log);

            var settings = MarketRuntimeConfig.buildSettings(env, live);
            InfraStoreProvider infraStores = resolveInfraStores(uow);
            AuditLogStore auditLogs = infraStores.auditLogStore();
            InboxStore inboxStore = infraStores.inboxStore();
            EvidenceStore evidenceStore = infraStores.evidenceStore();
            ReviewRecordStore reviewRecords = infraStores.reviewRecordStore();
            UserSessionStore userSessions = infraStores.userSessionStore();
            UserRoleStore userRoles = infraStores.userRoleStore();
            var access = new AccessPolicy(clock, userRoles);
            CaseRuntime runtime = new DefaultCaseRuntime(
                    uow, codec, security, clock, settings, access, log,
                    auditLogs, inboxStore, evidenceStore, reviewRecords, userSessions, userRoles);
            ActorAuthorization actorAuth = new DefaultActorAuthorization(access);
            EventJournal journal = new DefaultEventJournal(runtime, reviewRecords);
            CommandKernel kernel = new DefaultCommandKernel(runtime, actorAuth, auditLogs);

            var authorization = new AuthorizationCases(kernel, actorAuth, journal, runtime);
            var identity = new IdentityCases(
                    kernel,
                    actorAuth,
                    journal,
                    runtime,
                    new WechatIdentityAdapter(env.get("WECHAT_APP_ID"), env.get("WECHAT_APP_SECRET"), codec),
                    authorization,
                    userSessions);
            MarketRuntimeConfig.bootstrapIdentityAndRoles(env, identity);

            WechatPayPort gateway = wechatSimulator
                    ? new WechatPaySimulator(dataDir.resolve("wechat-pay-simulator.json"), codec, clock)
                    : WechatV3Gateway.fromEnvironment(env, codec, clock);
            ObjectStorageAccessPort objectStorage = MarketRuntimeConfig.resolveObjectStorage(
                    env, dataDir, objectStorageOverride);
            WechatShippingPort shippingPort = shippingPortOverride != null
                    ? shippingPortOverride
                    : WechatShippingAdapter.fromEnvironment(env, live, codec, clock);
            var wechatShipping = new WechatShippingSyncCases(kernel, actorAuth, journal, runtime, shippingPort);
            var logistics = new LogisticsQueryCases(
                    kernel,
                    actorAuth,
                    runtime,
                    LogisticsAdapterFactory.trackingFromEnvironment(env, live, codec, clock, null),
                    LogisticsAdapterFactory.waybillFromEnvironment(env, live, codec, null));
            var payments = new PaymentCases(
                    kernel, actorAuth, journal, runtime, gateway, TransactionalPaymentReservationRepository::new);
            var afterSales = new AfterSalesCases(
                    kernel, actorAuth, journal, runtime, TransactionalPaymentReservationRepository::new);
            var jobs = new ReliabilityJobs(journal, runtime, payments, inboxStore);
            jobs.attachWechatShipping(wechatShipping);
            var wechat = wechatSimulator || Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false"))
                    ? new WechatPaymentCases(kernel, actorAuth, journal, runtime, payments, afterSales, gateway,
                            auditLogs)
                    : null;

            return new Components(
                    runtime, actorAuth, journal, kernel, uow, objectStorage, gateway, identity,
                    proxyResolver, jobs, wechat, wechatShipping, logistics, log);
        } catch (RuntimeException | Error ex) {
            try {
                uow.close();
            } catch (Exception closeEx) {
                ex.addSuppressed(closeEx);
            }
            throw ex;
        }
    }

    private static CatalogUnitOfWork resolveUnitOfWork(CatalogUnitOfWork uowOverride) {
        if (uowOverride != null) {
            return uowOverride;
        }
        throw new IllegalArgumentException(
                "STORE_BACKEND=mysql-v2 requires a relational CatalogUnitOfWork (boot via MarketApplication / RelationalEngineFactory)");
    }

    private static InfraStoreProvider resolveInfraStores(CatalogUnitOfWork uow) {
        if (uow instanceof InfraStoreProvider provider) {
            return provider;
        }
        throw new IllegalArgumentException(
                "CatalogUnitOfWork must implement InfraStoreProvider to wire typed A1 infrastructure stores");
    }
}
