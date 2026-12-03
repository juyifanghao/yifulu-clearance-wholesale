package com.yifulu.market.app;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.AppointmentCases;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.CartCases;
import com.yifulu.market.cases.CaseRuntime;
import com.yifulu.market.cases.CaseSupport;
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
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.infrastructure.persistence.FileUnitOfWork;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.CommandCatalog;
import com.yifulu.market.trigger.TrustedProxyResolver;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.util.function.BooleanSupplier;
import javax.sql.DataSource;
public final class RuntimeWiring implements AutoCloseable {
    private static final long HEALTH_PROBE_CACHE_NANOS = 1_000_000_000L;

    public final CaseSupport support;
    public final IdentityCases identity;
    public final ApiRouter router;
    public final TrustedProxyResolver proxyResolver;
    public final ReliabilityJobs jobs;
    public final WechatPaymentCases wechat;
    public final WechatShippingSyncCases wechatShipping;
    public final LogisticsQueryCases logistics;
    public final DiagnosticLogPort log;
    private final CatalogUnitOfWork uow;
    private final String activePiiKeyId;
    private final BlobPort blobStore;
    private final Object healthCacheLock = new Object();
    private volatile long healthCachedAtNanos = 0L;
    private volatile boolean cachedStorageHealthy = true;
    private volatile boolean cachedDiskHealthy = true;
    private volatile boolean closed = false;
    private volatile BooleanSupplier schedulerHealthSupplier = () -> true;
    public RuntimeWiring(Map<String, String> env) {
        this(env, null, null, null);
    }
    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool) {
        this(env, mysqlPool, null, null);
    }
    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool, WechatShippingPort shippingPortOverride) {
        this(env, mysqlPool, shippingPortOverride, null);
    }
    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool, WechatShippingPort shippingPortOverride,
            DiagnosticLogPort logOverride) {
        boolean live = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        String backend = env.getOrDefault("STORE_BACKEND", "file");
        boolean wechatSimulator = wechatPaySimulatorEnabled(env, live);
        if (live && !backend.equals("mysql"))
            throw new IllegalArgumentException("Production requires MySQL, not local snapshot storage");
        String secret = env.get("PICKUP_SECRET");
        if (secret == null || secret.length() < 32)
            throw new IllegalArgumentException("Set PICKUP_SECRET (32+ random characters)");
        var clock = Clock.systemUTC();
        this.log = logOverride != null ? logOverride : new StructuredJsonLogger(clock, System.err::println);
        this.proxyResolver = TrustedProxyResolver.fromEnvironment(env);
        var codec = new RecordJsonCodec();
        var security = new SecurityAdapter(secret);
        var envelopeCipher = AggregateEnvelopeCipher.fromEnvironment(env, live, secret, codec);
        this.activePiiKeyId = envelopeCipher.activeKeyId();
        Path dataDir = Path.of(env.getOrDefault("DATA_DIR", "./runtime-data"));
        if (backend.equals("mysql")) {
            uow = mysqlPool != null
                    ? new JdbcUnitOfWork(mysqlPool, codec, envelopeCipher)
                    : new JdbcUnitOfWork(required(env, "JDBC_URL"), required(env, "DB_USER"),
                            required(env, "DB_PASSWORD"), codec, envelopeCipher);
        } else if (backend.equals("file")) {
            uow = new FileUnitOfWork(dataDir.resolve("local-database.json"), codec, envelopeCipher);
        } else
            throw new IllegalArgumentException("Unknown STORE_BACKEND");
        try {
            if (!envelopeCipher.allowPlaintextRead()) {
                var piiStatus = uow.piiEncryptionStatus();
                if (piiStatus.unencryptedCount() > 0) {
                    this.log.warn("security.pii.plaintext_cutover_blocked", Map.of(
                            "unencryptedCount", piiStatus.unencryptedCount(),
                            "staleKeyCount", piiStatus.staleKeyCount(),
                            "activeKeyId", piiStatus.activeKeyId()));
                    throw new IllegalStateException(AggregateEnvelopeCipher.PLAINTEXT_FORBIDDEN_CODE);
                }
            }
            if (uow instanceof JdbcUnitOfWork jdbc)
                jdbc.prepareCatalog();
            var categories = new HashSet<>(
                    Arrays.asList(env.getOrDefault("ALLOWED_CATEGORIES", "GENERAL,EQUIPMENT,PACKAGING").split(",")));
            var enabledScenes = Settings.parseScenes(env.getOrDefault("ENABLED_SCENES", "CLEARANCE,WHOLESALE"));
            var allowedSellerTypes = Settings.parseSellerTypes(
                    env.getOrDefault("ALLOWED_SELLER_TYPES", "SELF_OPERATED,FACTORY,MERCHANT"));
            boolean pcStorefrontEnabled = Boolean.parseBoolean(env.getOrDefault("PC_STOREFRONT_ENABLED", "true"));
            var settings = new Settings(live, categories,
                    Boolean.parseBoolean(env.getOrDefault("BANK_TRANSFER_ENABLED", "false")),
                    Boolean.parseBoolean(env.getOrDefault("TEST_PAYMENTS_ENABLED", live ? "false" : "true")),
                    env.get("FUNDS_APPROVAL_REF"), env.get("CATEGORY_APPROVAL_REF"),
                    Duration.ofMinutes(Long.parseLong(env.getOrDefault("RESERVATION_MINUTES", "30"))),
                    Duration.ofMinutes(5), Duration.ofDays(7),
                    Duration.ofMinutes(Long.parseLong(env.getOrDefault("BANK_RESERVATION_TTL_MINUTES", "4320"))),
                    Duration.ofMinutes(Long.parseLong(env.getOrDefault("BANK_VOUCHER_UPLOAD_TTL_MINUTES", "1440"))),
                    enabledScenes, allowedSellerTypes, pcStorefrontEnabled,
                    env.get("BANK_ACCOUNT_NAME"), env.get("BANK_OPEN_BRANCH"), env.get("BANK_ACCOUNT_NO"));
            support = new CaseSupport(uow, codec, security, clock, settings, this.log);
            CommandKernel commandKernel = support;
            ActorAuthorization actorAuth = support;
            EventJournal eventJournal = support;
            CaseRuntime caseRuntime = support;
            ReadOnlyCaseRuntime readRuntime = support;
            var authorization = new AuthorizationCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            identity = new IdentityCases(
                    commandKernel,
                    actorAuth,
                    eventJournal,
                    caseRuntime,
                    new WechatIdentityAdapter(env.get("WECHAT_APP_ID"), env.get("WECHAT_APP_SECRET"), codec),
                    authorization);
            String bootstrapLogin = env.get("BOOTSTRAP_ADMIN_LOGIN");
            if (bootstrapLogin != null && !bootstrapLogin.isBlank())
                identity.bootstrap(bootstrapLogin, required(env, "BOOTSTRAP_ADMIN_PASSWORD"));
            authorization.migrateLegacyRoles();
            com.yifulu.market.domain.payment.adapter.port.WechatPayPort gateway = wechatSimulator
                    ? new WechatPaySimulator(dataDir.resolve("wechat-pay-simulator.json"), codec, clock)
                    : WechatV3Gateway.fromEnvironment(env, codec, clock);
            long minDiskBytes = Long.parseLong(
                    env.getOrDefault("DISK_MIN_FREE_BYTES", String.valueOf(LocalBlobStore.DEFAULT_MIN_FREE_BYTES)));
            blobStore = new LocalBlobStore(dataDir.resolve("private-evidence"), minDiskBytes);
            var merchant = new MerchantOnboardingCases(commandKernel, actorAuth, eventJournal, caseRuntime,
                    authorization);
            merchant.backfillLegacyPayeeClaims();
            var listing = new ListingLifecycleCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var inventory = new InventoryCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var cart = new CartCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var quotations = new QuotationCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var appointments = new AppointmentCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var checkout = new CheckoutCases(commandKernel, actorAuth, eventJournal, caseRuntime,
                    TransactionalCheckoutStockRepository::new);
            var payments = new PaymentCases(commandKernel, actorAuth, eventJournal, caseRuntime, gateway,
                    TransactionalPaymentReservationRepository::new);
            var suppliers = new SupplierCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var fulfillment = new FulfillmentCases(commandKernel, actorAuth, eventJournal, caseRuntime,
                    TransactionalShipmentRecordingRepository::new);
            var afterSales = new AfterSalesCases(commandKernel, actorAuth, eventJournal, caseRuntime,
                    TransactionalPaymentReservationRepository::new);
            var evidence = new EvidenceCases(commandKernel, actorAuth, caseRuntime, blobStore);
            var reconciliation = new ReconciliationCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var maintenance = new PlatformMaintenanceCases(actorAuth, caseRuntime);
            var invoices = new InvoiceCases(commandKernel, actorAuth, eventJournal, caseRuntime);
            var queries = new QueryFacade(actorAuth, readRuntime, uow);
            wechatShipping = new WechatShippingSyncCases(
                    commandKernel,
                    actorAuth,
                    eventJournal,
                    caseRuntime,
                    shippingPortOverride != null
                            ? shippingPortOverride
                            : WechatShippingAdapter.fromEnvironment(env, live, codec, clock));
            logistics = new LogisticsQueryCases(
                    commandKernel,
                    actorAuth,
                    caseRuntime,
                    LogisticsAdapterFactory.trackingFromEnvironment(env, live, codec, clock, null),
                    LogisticsAdapterFactory.waybillFromEnvironment(env, live, codec, null));
            jobs = new ReliabilityJobs(eventJournal, caseRuntime, payments);
            jobs.attachWechatShipping(wechatShipping);
            wechat = wechatSimulator || Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false"))
                    ? new WechatPaymentCases(commandKernel, actorAuth, eventJournal, caseRuntime, payments, afterSales,
                            gateway)
                    : null;
            var commandCatalog = CommandCatalog.standard(actorAuth, readRuntime, merchant, listing, inventory, cart,
                    quotations,
                    appointments,
                    checkout, payments, fulfillment, afterSales, evidence, reconciliation, identity, authorization,
                    suppliers,
                    invoices, wechatShipping);
            router = new ApiRouter(actorAuth, readRuntime, maintenance, reconciliation, identity, fulfillment,
                    suppliers, evidence, queries, jobs,
                    commandCatalog);
            router.enableHealthProbe(new ApiRouter.HealthProbe() {
                @Override
                public boolean storageHealthy() {
                    return RuntimeWiring.this.storageHealthy();
                }
                @Override
                public boolean diskHealthy() {
                    return RuntimeWiring.this.diskHealthy();
                }
                @Override
                public boolean schedulerHealthy() {
                    return RuntimeWiring.this.schedulerHealthy();
                }
            });
            if (wechat != null)
                router.enableWechat(wechat);
            router.enableWechatShipping(wechatShipping);
            router.enableLogistics(logistics);
        } catch (RuntimeException | Error ex) {
            try {
                uow.close();
            } catch (Exception closeEx) {
                ex.addSuppressed(closeEx);
            }
            throw ex;
        }
    }
    public boolean storageHealthy() {
        if (closed)
            return false;
        refreshHealthProbesIfStale();
        return cachedStorageHealthy;
    }
    public boolean diskHealthy() {
        if (closed)
            return false;
        refreshHealthProbesIfStale();
        return cachedDiskHealthy;
    }
    private void refreshHealthProbesIfStale() {
        long now = System.nanoTime();
        long last = healthCachedAtNanos;
        if (last != 0L && now - last < HEALTH_PROBE_CACHE_NANOS)
            return;
        synchronized (healthCacheLock) {
            now = System.nanoTime();
            if (healthCachedAtNanos != 0L && now - healthCachedAtNanos < HEALTH_PROBE_CACHE_NANOS)
                return;
            cachedStorageHealthy = !closed && uow.healthy();
            cachedDiskHealthy = !closed && blobStore.healthy();
            healthCachedAtNanos = System.nanoTime();
        }
    }
    public boolean schedulerHealthy() {
        return schedulerHealthSupplier.getAsBoolean();
    }
    public void attachSchedulerHeartbeat(BooleanSupplier supplier) {
        this.schedulerHealthSupplier = supplier == null ? () -> true : supplier;
    }
    public int reencryptSensitiveAggregates(int batchLimit) {
        int updated = uow.reencryptSensitiveAggregates(batchLimit);
        log.info("security.pii.reencrypted",
                Map.of("batchLimit", batchLimit, "reencrypted", updated, "activeKeyId", activePiiKeyId));
        return updated;
    }
    public UnitOfWork.PiiEncryptionStatus piiEncryptionStatus() {
        return uow.piiEncryptionStatus();
    }
    private static String required(Map<String, String> env, String key) {
        String v = env.get(key);
        if (v == null || v.isBlank())
            throw new IllegalArgumentException("Missing " + key);
        return v;
    }
    /** 演示模拟支付：只允许 LIVE_MODE=false 且未配置任何真实微信商户凭据；任一冲突直接拒绝启动。 */
    static boolean wechatPaySimulatorEnabled(Map<String, String> env, boolean live) {
        if (!Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_SIMULATOR_ENABLED", "false")))
            return false;
        if (live)
            throw new IllegalArgumentException(
                    "WECHAT_PAY_SIMULATOR_ENABLED is a demo-only tool and cannot start with LIVE_MODE=true");
        if (Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false")))
            throw new IllegalArgumentException(
                    "WECHAT_PAY_SIMULATOR_ENABLED cannot be combined with real WeChat merchant credentials (WECHAT_PAY_ENABLED)");
        for (String key : List.of("WECHAT_PAY_ACCOUNTS_FILE", "WECHAT_MCH_ID", "WECHAT_MERCHANT_SERIAL",
                "WECHAT_PRIVATE_KEY_FILE", "WECHAT_API_V3_KEY", "WX_MERCHANT_API_V3_KEY", "FUNDS_APPROVAL_REF")) {
            String v = env.get(key);
            if (v != null && !v.isBlank())
                throw new IllegalArgumentException(
                        "WECHAT_PAY_SIMULATOR_ENABLED cannot be combined with real WeChat merchant credentials (" + key
                                + ")");
        }
        return true;
    }
    @Override
    public void close() {
        closed = true;
        synchronized (healthCacheLock) {
            cachedStorageHealthy = false;
            healthCachedAtNanos = 0L;
        }
        uow.close();
    }
}
