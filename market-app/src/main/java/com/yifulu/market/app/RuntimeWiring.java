package com.yifulu.market.app;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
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
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.MerchantOnboardingCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.PlatformMaintenanceCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.QuotationCases;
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
        this(env, mysqlPool, shippingPortOverride, logOverride, null, null);
    }
    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool, WechatShippingPort shippingPortOverride,
            DiagnosticLogPort logOverride, CatalogUnitOfWork uowOverride, BlobPort blobStoreOverride) {
        boolean live = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        String backend = env.getOrDefault("STORE_BACKEND", "file");
        boolean wechatSimulator = wechatPaySimulatorEnabled(env, live);
        if (live && !backend.equals("mysql") && !backend.equals("mysql-v2"))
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
        Path dataDir = Path.of(env.getOrDefault("DATA_DIR", "./runtime-data"));
        uow = resolveUnitOfWork(backend, env, mysqlPool, dataDir, codec, envelopeCipher, uowOverride);
        this.activePiiKeyId = uowOverride != null ? uow.activeEncryptionKeyId() : envelopeCipher.activeKeyId();
        try {
            verifyPiiPlaintextGate(envelopeCipher);
            if (uow instanceof JdbcUnitOfWork jdbc)
                jdbc.prepareCatalog();
            var settings = buildSettings(env, live);
            support = new CaseSupport(uow, codec, security, clock, settings, this.log);
            var authorization = new AuthorizationCases(support, support, support, support);
            identity = createAndBootstrapIdentity(env, codec, authorization);
            com.yifulu.market.domain.payment.adapter.port.WechatPayPort gateway = wechatSimulator
                    ? new WechatPaySimulator(dataDir.resolve("wechat-pay-simulator.json"), codec, clock)
                    : WechatV3Gateway.fromEnvironment(env, codec, clock);
            blobStore = resolveBlobStore(env, dataDir, blobStoreOverride);
            wechatShipping = new WechatShippingSyncCases(
                    support,
                    support,
                    support,
                    support,
                    shippingPortOverride != null
                            ? shippingPortOverride
                            : WechatShippingAdapter.fromEnvironment(env, live, codec, clock));
            logistics = new LogisticsQueryCases(
                    support,
                    support,
                    support,
                    LogisticsAdapterFactory.trackingFromEnvironment(env, live, codec, clock, null),
                    LogisticsAdapterFactory.waybillFromEnvironment(env, live, codec, null));
            var payments = new PaymentCases(support, support, support, support, gateway,
                    TransactionalPaymentReservationRepository::new);
            var afterSales = new AfterSalesCases(support, support, support, support,
                    TransactionalPaymentReservationRepository::new);
            jobs = new ReliabilityJobs(support, support, payments);
            jobs.attachWechatShipping(wechatShipping);
            wechat = wechatSimulator || Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false"))
                    ? new WechatPaymentCases(support, support, support, support, payments, afterSales, gateway)
                    : null;
            router = buildApiRouter(authorization, payments, afterSales);
        } catch (RuntimeException | Error ex) {
            try {
                uow.close();
            } catch (Exception closeEx) {
                ex.addSuppressed(closeEx);
            }
            throw ex;
        }
    }

    private void verifyPiiPlaintextGate(AggregateEnvelopeCipher envelopeCipher) {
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
    }

    private static Settings buildSettings(Map<String, String> env, boolean live) {
        var categories = new HashSet<>(
                Arrays.asList(env.getOrDefault("ALLOWED_CATEGORIES", "GENERAL,EQUIPMENT,PACKAGING").split(",")));
        var enabledScenes = Settings.parseScenes(env.getOrDefault("ENABLED_SCENES", "CLEARANCE,WHOLESALE"));
        var allowedSellerTypes = Settings.parseSellerTypes(
                env.getOrDefault("ALLOWED_SELLER_TYPES", "SELF_OPERATED,FACTORY,MERCHANT"));
        boolean pcStorefrontEnabled = Boolean.parseBoolean(env.getOrDefault("PC_STOREFRONT_ENABLED", "true"));
        return new Settings(live, categories,
                Boolean.parseBoolean(env.getOrDefault("BANK_TRANSFER_ENABLED", "false")),
                Boolean.parseBoolean(env.getOrDefault("TEST_PAYMENTS_ENABLED", live ? "false" : "true")),
                env.get("FUNDS_APPROVAL_REF"), env.get("CATEGORY_APPROVAL_REF"),
                Duration.ofMinutes(Long.parseLong(env.getOrDefault("RESERVATION_MINUTES", "30"))),
                Duration.ofMinutes(5), Duration.ofDays(7),
                Duration.ofMinutes(Long.parseLong(env.getOrDefault("BANK_RESERVATION_TTL_MINUTES", "4320"))),
                Duration.ofMinutes(Long.parseLong(env.getOrDefault("BANK_VOUCHER_UPLOAD_TTL_MINUTES", "1440"))),
                enabledScenes, allowedSellerTypes, pcStorefrontEnabled,
                env.get("BANK_ACCOUNT_NAME"), env.get("BANK_OPEN_BRANCH"), env.get("BANK_ACCOUNT_NO"));
    }

    private IdentityCases createAndBootstrapIdentity(
            Map<String, String> env, RecordJsonCodec codec, AuthorizationCases authorization) {
        var identityCases = new IdentityCases(
                support,
                support,
                support,
                support,
                new WechatIdentityAdapter(env.get("WECHAT_APP_ID"), env.get("WECHAT_APP_SECRET"), codec),
                authorization);
        String bootstrapLogin = env.get("BOOTSTRAP_ADMIN_LOGIN");
        if (bootstrapLogin != null && !bootstrapLogin.isBlank()) {
            identityCases.bootstrap(bootstrapLogin, required(env, "BOOTSTRAP_ADMIN_PASSWORD"));
        }
        authorization.migrateLegacyRoles();
        return identityCases;
    }

    private static BlobPort resolveBlobStore(Map<String, String> env, Path dataDir, BlobPort blobStoreOverride) {
        if (blobStoreOverride != null) {
            return blobStoreOverride;
        }
        long minDiskBytes = Long.parseLong(
                env.getOrDefault("DISK_MIN_FREE_BYTES", String.valueOf(LocalBlobStore.DEFAULT_MIN_FREE_BYTES)));
        return new LocalBlobStore(dataDir.resolve("private-evidence"), minDiskBytes);
    }

    private ApiRouter buildApiRouter(
            AuthorizationCases authorization, PaymentCases payments, AfterSalesCases afterSales) {
        var merchant = new MerchantOnboardingCases(support, support, support, support, authorization);
        merchant.backfillLegacyPayeeClaims();
        var listing = new ListingLifecycleCases(support, support, support, support);
        var inventory = new InventoryCases(support, support, support, support);
        var cart = new CartCases(support, support, support, support);
        var quotations = new QuotationCases(support, support, support, support);
        var appointments = new AppointmentCases(support, support, support, support);
        var checkout = new CheckoutCases(support, support, support, support, TransactionalCheckoutStockRepository::new);
        var suppliers = new SupplierCases(support, support, support, support);
        var fulfillment = new FulfillmentCases(
                support, support, support, support, TransactionalShipmentRecordingRepository::new);
        var evidence = new EvidenceCases(support, support, support, blobStore);
        var reconciliation = new ReconciliationCases(support, support, support, support);
        var maintenance = new PlatformMaintenanceCases(support, support);
        var invoices = new InvoiceCases(support, support, support, support);
        var queries = new QueryFacade(support, support, uow);
        var commandCatalog = CommandCatalog.standard(
                support, support, merchant, listing, inventory, cart, quotations, appointments,
                checkout, payments, fulfillment, afterSales, evidence, reconciliation, identity, authorization,
                suppliers, invoices, wechatShipping);
        var apiRouter = new ApiRouter(
                support, support, maintenance, reconciliation, identity, fulfillment,
                suppliers, evidence, queries, jobs, commandCatalog);
        apiRouter.enableHealthProbe(new ApiRouter.HealthProbe() {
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
        if (wechat != null) {
            apiRouter.enableWechat(wechat);
        }
        apiRouter.enableWechatShipping(wechatShipping);
        apiRouter.enableLogistics(logistics);
        return apiRouter;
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
    private static CatalogUnitOfWork resolveUnitOfWork(String backend, Map<String, String> env, DataSource mysqlPool,
            Path dataDir, RecordJsonCodec codec, AggregateEnvelopeCipher envelopeCipher,
            CatalogUnitOfWork uowOverride) {
        if (uowOverride != null) {
            return uowOverride;
        }
        if (backend.equals("mysql")) {
            return mysqlPool != null
                    ? new JdbcUnitOfWork(mysqlPool, codec, envelopeCipher)
                    : new JdbcUnitOfWork(required(env, "JDBC_URL"), required(env, "DB_USER"),
                            required(env, "DB_PASSWORD"), codec, envelopeCipher);
        }
        if (backend.equals("file")) {
            return new FileUnitOfWork(dataDir.resolve("local-database.json"), codec, envelopeCipher);
        }
        throw new IllegalArgumentException("Unknown STORE_BACKEND");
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
