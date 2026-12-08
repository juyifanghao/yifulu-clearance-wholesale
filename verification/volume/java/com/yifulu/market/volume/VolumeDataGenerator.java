package com.yifulu.market.volume;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.cases.InvoiceCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.LongAdder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 生产规模基线 MySQL 数据生成器。
 *
 * <p>设计原则：
 * <ol>
 *   <li>严格复用生产持久化路径：{@code MarketFlywayMigrator} + {@code RecordJsonCodec}
 *       + {@code AggregateEnvelopeCipher} (AES-256-GCM) + {@code JdbcUnitOfWork} + {@code Repository.save}，
 *       不绕过加密或投影同步手写假 SQL；</li>
 *   <li>库名白名单硬拦截：仅允许写入匹配 {@code ^yifulu_phase0_volume_[a-z0-9_]+_test$} 的隔离测试库；</li>
 *   <li>固定随机种子 + 声明式 {@code profiles.json}，保证重建前后可复现同分布数据；</li>
 *   <li>多线程按批次提交 {@code JdbcUnitOfWork.transact}，在保持 100% 真实写入链路下高效生成 10k/100k 档数据。</li>
 * </ol>
 */
public final class VolumeDataGenerator {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^jdbc:mysql://[^/]+/([^?]+)");
    private static final Pattern SAFE_DB_PATTERN = Pattern.compile("^yifulu_phase0_volume_[a-z0-9_]+_test$");

    private record OrderMeta(
            int index,
            String orderId,
            String buyerId,
            String merchantId,
            String listingId,
            MarketScene scene,
            FulfillmentMode fulfillmentMode,
            String supplierId,
            long totalCents,
            int qty,
            boolean hasPayment,
            boolean paymentPending,
            boolean hasVoucher,
            boolean hasShipment,
            boolean received,
            boolean hasDispatch,
            boolean hasRefund,
            boolean hasAfterSales,
            boolean hasInvoice,
            boolean legacyInvoice,
            Instant createdAt) {
        boolean paid() {
            return hasPayment && !paymentPending;
        }
    }

    private VolumeDataGenerator() {
    }

    public static void main(String[] args) throws Exception {
        Map<String, String> cli = parseArgs(args);
        Path configPath = Path.of(cli.getOrDefault("config", "verification/volume/profiles.json"));
        String profileName = cli.getOrDefault("profile", "smoke");
        String storeBackend = cli.getOrDefault("store-backend", "mysql");
        if (!"mysql".equals(storeBackend) && !RelationalEngineFactory.STORE_BACKEND_MYSQL_V2.equals(storeBackend)) {
            throw new IllegalArgumentException("不支持的 --store-backend: " + storeBackend);
        }
        boolean mysqlV2 = RelationalEngineFactory.STORE_BACKEND_MYSQL_V2.equals(storeBackend);
        Path manifestPath = Path.of(cli.getOrDefault("manifest",
                "runtime-data/phase0-volume-baseline/seed-manifest-" + profileName + ".json"));

        String jdbcUrl = requiredEnv("JDBC_URL");
        String dbUser = requiredEnv("DB_USER");
        String dbPassword = requiredEnv("DB_PASSWORD");
        String pickupSecret = requiredEnv("PICKUP_SECRET");
        String benchPassword = requiredEnv("BENCH_ACTOR_PASSWORD");
        String dbName = extractAndValidateDbName(jdbcUrl);

        VolumeProfile.LoadedProfile loaded = VolumeProfile.load(configPath, profileName);
        VolumeProfile.Profile p = loaded.profile();
        Instant baseTime = resolveBaseTime(cli.get("base-time-utc"), loaded.baseTime());
        long startNanos = System.nanoTime();

        var env = new LinkedHashMap<String, String>(System.getenv());
        env.put("STORE_BACKEND", storeBackend);
        env.put("LIVE_MODE", "false");
        env.put("FLYWAY_ENABLED", "true");
        env.put("PICKUP_SECRET", pickupSecret);

        var codec = new RecordJsonCodec();
        var security = new SecurityAdapter(pickupSecret);
        var log = new StructuredJsonLogger(Clock.systemUTC(), System.err::println);

        var hikari = new HikariConfig();
        hikari.setJdbcUrl(mysqlV2 ? RelationalEngineFactory.ensureUtcJdbcUrl(jdbcUrl) : jdbcUrl);
        hikari.setUsername(dbUser);
        hikari.setPassword(dbPassword);
        hikari.setPoolName("volume-generator-hikari");
        hikari.setMaximumPoolSize(Math.max(p.threads() + 4, 12));
        hikari.setMinimumIdle(Math.min(4, p.threads()));
        hikari.setConnectionTimeout(30_000L);

        var counts = new ConcurrentHashMap<String, LongAdder>();
        try (var pool = new HikariDataSource(hikari)) {
            MarketFlywayMigrator.migrateIfEnabled(pool, env, log);
            CatalogUnitOfWork uow;
            if (mysqlV2) {
                uow = RelationalEngineFactory.createUnitOfWork(pool, env);
            } else {
                var cipher = AggregateEnvelopeCipher.fromEnvironment(env, false, pickupSecret, codec);
                var legacyUow = new JdbcUnitOfWork(pool, codec, cipher);
                legacyUow.prepareCatalog();
                uow = legacyUow;
            }

            System.out.printf("[volume-gen] backend=%s profile=%s db=%s seed=%d baseTime=%s threads=%d batch=%d%n",
                    storeBackend, profileName, dbName, loaded.seed(), baseTime, p.threads(), p.batchSize());

            // 第 1 阶段：用户、角色、商家、店铺、供应商、商品与库存（建立基础主数据与 catalog_projection）
            var masterStart = System.nanoTime();
            String dummyPasswordHash = security.hashPassword("DummyVolPass!2026");
            String adminHash = security.hashPassword(benchPassword);
            String buyerHash = security.hashPassword(benchPassword);
            String multiMchHash = security.hashPassword(benchPassword);
            String megaMchHash = security.hashPassword(benchPassword);
            String supplierHash = security.hashPassword(benchPassword);

            List<Merchant> merchants = seedUsersAndMerchants(
                    uow, p, baseTime, dummyPasswordHash, adminHash, buyerHash, multiMchHash, megaMchHash, supplierHash,
                    counts);
            List<String> supplierIds = seedSuppliers(uow, p, merchants, counts);
            List<String> wholesaleListingIds = new ArrayList<>();
            List<String> clearanceListingIds = new ArrayList<>();
            seedListingsAndInventory(
                    uow, loaded, baseTime, merchants, supplierIds, wholesaleListingIds, clearanceListingIds, counts);
            System.out.printf("[volume-gen] phase1 (master+catalog) done in %.2fs%n", elapsedSec(masterStart));

            // 第 2 阶段：多线程写入海量自提点（复现 10k / 90k 自提点场景）
            var pkpStart = System.nanoTime();
            seedPickupPointsParallel(uow, p, merchants, baseTime, counts);
            System.out.printf("[volume-gen] phase2 (pickupPoints) done in %.2fs%n", elapsedSec(pkpStart));

            // 第 3 阶段：多线程写入订单及非时序子聚合，随后单线程顺序写入 Shipment 保证 updated_at_ms DESC 严格可复现
            var txStart = System.nanoTime();
            var rng = new Random(loaded.seed() ^ 0x51A7L);
            List<OrderMeta> orderMetas = buildOrderMetas(p, baseTime, merchants, supplierIds, wholesaleListingIds,
                    clearanceListingIds, rng);
            String legacyInvoiceId = InvoiceCases.invoiceIdForOrder(orderMetas.get(0).orderId());
            seedOrdersAndChildrenParallel(
                    uow, codec, p, baseTime, merchants, orderMetas, clearanceListingIds, legacyInvoiceId, mysqlV2,
                    counts);
            var shpStart = System.nanoTime();
            seedShipmentsSequential(uow, orderMetas, Math.max(p.batchSize(), 1000), counts);
            System.out.printf("[volume-gen] phase3b (shipments-seq) done in %.2fs%n", elapsedSec(shpStart));
            System.out.printf("[volume-gen] phase3 (orders+children) done in %.2fs%n", elapsedSec(txStart));

            // 选取超级商家中段同时拥有支付、包裹与退款的订单，用于按 orderId 过滤压测
            String sampleMerchantOrderId = selectMerchantSampleOrder(orderMetas);

            long elapsedMillis = (System.nanoTime() - startNanos) / 1_000_000L;
            Map<String, Object> storageStats = collectStorageStats(pool, dbName);
            Map<String, Long> aggregateCounts = new LinkedHashMap<>();
            counts.entrySet().stream()
                    .sorted(Map.Entry.comparingByKey())
                    .forEach(e -> aggregateCounts.put(e.getKey(), e.getValue().sum()));

            var manifest = new LinkedHashMap<String, Object>();
            manifest.put("profile", profileName);
            manifest.put("storeBackend", storeBackend);
            manifest.put("description", p.description());
            manifest.put("dbName", dbName);
            manifest.put("seed", loaded.seed());
            manifest.put("baseTimeUtc", baseTime.toString());
            manifest.put("elapsedMillis", elapsedMillis);
            manifest.put("actors", Map.of(
                    "admin", Map.of("userId", VolumeDatasetFactory.ADMIN_USER_ID, "login", "vol_admin"),
                    "buyer", Map.of("userId", VolumeDatasetFactory.BUYER_USER_ID, "login", "vol_buyer"),
                    "multiMerchant", Map.of(
                            "userId", VolumeDatasetFactory.MULTI_MERCHANT_USER_ID, "login", "vol_multi_merchant"),
                    "megaMerchant", Map.of(
                            "userId", VolumeDatasetFactory.MEGA_MERCHANT_USER_ID, "login", "vol_mega_merchant"),
                    "supplier", Map.of("userId", VolumeDatasetFactory.SUPPLIER_USER_ID, "login", "vol_supplier")));
            var targets = new LinkedHashMap<String, String>();
            targets.put("megaMerchantId", VolumeDatasetFactory.MEGA_MERCHANT_ID);
            targets.put("normalMerchantId", VolumeDatasetFactory.NORMAL_MERCHANT_ID);
            targets.put("benchSupplierId", VolumeDatasetFactory.BENCH_SUPPLIER_ID);
            targets.put("normalListingId", VolumeDatasetFactory.NORMAL_LISTING_ID);
            targets.put("megaPickupListingId", VolumeDatasetFactory.MEGA_PICKUP_LISTING_ID);
            targets.put("writeBenchListingId", VolumeDatasetFactory.WRITE_BENCH_LISTING_ID);
            targets.put("legacyInvoiceId", legacyInvoiceId);
            targets.put("legacyEvidenceId", VolumeDatasetFactory.LEGACY_EVIDENCE_ID);
            targets.put("sampleMerchantOrderId", sampleMerchantOrderId);
            targets.put("searchCategory", loaded.searchCategory());
            targets.put("searchKeyword", loaded.searchKeyword());
            manifest.put("targets", targets);
            manifest.put("aggregateCounts", aggregateCounts);
            manifest.put("storageStats", storageStats);

            if (manifestPath.getParent() != null) {
                Files.createDirectories(manifestPath.getParent());
            }
            Files.writeString(manifestPath, codec.encode(manifest) + "\n", StandardCharsets.UTF_8);
            System.out.printf("[volume-gen] DONE profile=%s total=%.2fs totalBytes=%s manifest=%s%n",
                    profileName, elapsedMillis / 1000.0, storageStats.get("totalBytes"), manifestPath);
        }
    }

    private static List<Merchant> seedUsersAndMerchants(
            CatalogUnitOfWork uow,
            VolumeProfile.Profile p,
            Instant baseTime,
            String dummyHash,
            String adminHash,
            String buyerHash,
            String multiMchHash,
            String megaMchHash,
            String supplierHash,
            Map<String, LongAdder> counts) {
        // 先写入 5 个压测基准账号 + 平台管理员角色绑定
        uow.transact(tx -> {
            saveWithClaim(tx, VolumeDatasetFactory.user(VolumeDatasetFactory.ADMIN_USER_ID, "vol_admin", adminHash),
                    "login", "vol_admin", counts);
            saveWithClaim(tx, VolumeDatasetFactory.user(VolumeDatasetFactory.BUYER_USER_ID, "vol_buyer", buyerHash),
                    "login", "vol_buyer", counts);
            saveWithClaim(tx, VolumeDatasetFactory.user(
                            VolumeDatasetFactory.MULTI_MERCHANT_USER_ID, "vol_multi_merchant", multiMchHash),
                    "login", "vol_multi_merchant", counts);
            saveWithClaim(tx, VolumeDatasetFactory.user(
                            VolumeDatasetFactory.MEGA_MERCHANT_USER_ID, "vol_mega_merchant", megaMchHash),
                    "login", "vol_mega_merchant", counts);
            saveWithClaim(tx, VolumeDatasetFactory.user(
                            VolumeDatasetFactory.SUPPLIER_USER_ID, "vol_supplier", supplierHash),
                    "login", "vol_supplier", counts);
            saveAgg(tx, VolumeDatasetFactory.platformAdminRole(), counts);
            saveAgg(tx, VolumeDatasetFactory.platformAdminBinding(VolumeDatasetFactory.ADMIN_USER_ID), counts);
            return null;
        });

        // 批量写入普通买家用户
        for (int offset = 0; offset < p.users(); offset += p.batchSize()) {
            int start = offset;
            int end = Math.min(p.users(), offset + p.batchSize());
            uow.transact(tx -> {
                for (int i = start; i < end; i++) {
                    String uid = VolumeDatasetFactory.userId(i);
                    String login = "vol_u_" + i;
                    saveWithClaim(tx, VolumeDatasetFactory.user(uid, login, dummyHash), "login", login, counts);
                }
                return null;
            });
        }

        // 写入商家与店铺（含 1 个超级自营商家 + multiMerchantCount 个归属同一用户的商家）
        var merchants = new ArrayList<Merchant>(p.merchants());
        for (int i = 0; i < p.merchants(); i++) {
            String ownerId;
            if (i == 0) {
                ownerId = VolumeDatasetFactory.MEGA_MERCHANT_USER_ID;
            } else if (i <= p.multiMerchantCount()) {
                ownerId = VolumeDatasetFactory.MULTI_MERCHANT_USER_ID;
            } else {
                ownerId = VolumeDatasetFactory.userId(i % Math.max(1, p.users()));
            }
            merchants.add(VolumeDatasetFactory.merchant(i, p.merchants(), p.multiMerchantCount(), ownerId));
        }

        for (int offset = 0; offset < merchants.size(); offset += p.batchSize()) {
            int start = offset;
            int end = Math.min(merchants.size(), offset + p.batchSize());
            uow.transact(tx -> {
                for (int i = start; i < end; i++) {
                    Merchant merchant = merchants.get(i);
                    saveAgg(tx, merchant, counts);
                    saveAgg(tx, VolumeDatasetFactory.storefront(merchant, baseTime), counts);
                }
                return null;
            });
        }
        return merchants;
    }

    private static List<String> seedSuppliers(
            CatalogUnitOfWork uow,
            VolumeProfile.Profile p,
            List<Merchant> merchants,
            Map<String, LongAdder> counts) {
        var ids = new ArrayList<String>(p.suppliers());
        for (int offset = 0; offset < p.suppliers(); offset += p.batchSize()) {
            int start = offset;
            int end = Math.min(p.suppliers(), offset + p.batchSize());
            uow.transact(tx -> {
                for (int i = start; i < end; i++) {
                    String merchantId = i == 0
                            ? VolumeDatasetFactory.MEGA_MERCHANT_ID
                            : merchants.get(i % merchants.size()).id();
                    Set<String> members = i == 0
                            ? Set.of(VolumeDatasetFactory.SUPPLIER_USER_ID)
                            : Set.of(VolumeDatasetFactory.userId(i % Math.max(1, p.users())));
                    var supplier = VolumeDatasetFactory.supplier(i, merchantId, members);
                    saveAgg(tx, supplier, counts);
                    ids.add(supplier.id());
                }
                return null;
            });
        }
        return ids;
    }

    private static void seedListingsAndInventory(
            CatalogUnitOfWork uow,
            VolumeProfile.LoadedProfile loaded,
            Instant baseTime,
            List<Merchant> merchants,
            List<String> supplierIds,
            List<String> wholesaleListingIds,
            List<String> clearanceListingIds,
            Map<String, LongAdder> counts) {
        VolumeProfile.Profile p = loaded.profile();
        Instant expiresAt = baseTime.plusSeconds(365L * 86400);

        // 先写入 3 个固定基准商品：普通商家详情商品、超级商家（海量自提点）详情商品、高库存写路径商品
        uow.transact(tx -> {
            saveWholesaleBundle(
                    tx,
                    VolumeDatasetFactory.NORMAL_LISTING_ID,
                    VolumeDatasetFactory.NORMAL_MERCHANT_ID,
                    "spu_bench_normal",
                    "SKU-NORMAL-001",
                    loaded.searchKeyword() + " 标准商行现货款",
                    loaded.searchCategory(),
                    12800L,
                    5000,
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    baseTime,
                    counts);
            saveWholesaleBundle(
                    tx,
                    VolumeDatasetFactory.MEGA_PICKUP_LISTING_ID,
                    VolumeDatasetFactory.MEGA_MERCHANT_ID,
                    "spu_bench_mega",
                    "SKU-MEGA-001",
                    loaded.searchKeyword() + " 自营多门店自提款",
                    loaded.searchCategory(),
                    15800L,
                    5000,
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    baseTime,
                    counts);
            saveWholesaleBundle(
                    tx,
                    VolumeDatasetFactory.WRITE_BENCH_LISTING_ID,
                    VolumeDatasetFactory.NORMAL_MERCHANT_ID,
                    "spu_bench_write",
                    "SKU-WRITE-001",
                    loaded.searchKeyword() + " 写路径压测专用款",
                    loaded.searchCategory(),
                    9900L,
                    100_000,
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    baseTime,
                    counts);
            return null;
        });
        wholesaleListingIds.add(VolumeDatasetFactory.NORMAL_LISTING_ID);
        wholesaleListingIds.add(VolumeDatasetFactory.MEGA_PICKUP_LISTING_ID);

        int activeMerchantBound = Math.max(1, merchants.size() - 5);
        for (int offset = 0; offset < p.listings(); offset += 100) {
            int start = offset;
            int end = Math.min(p.listings(), offset + 100);
            uow.transact(tx -> {
                for (int i = start; i < end; i++) {
                    String id = VolumeDatasetFactory.listingId(i);
                    String merchantId = (i % 5 == 0)
                            ? VolumeDatasetFactory.MEGA_MERCHANT_ID
                            : merchants.get(1 + (i % Math.max(1, activeMerchantBound - 1))).id();
                    String category = VolumeDatasetFactory.CATEGORIES[i % VolumeDatasetFactory.CATEGORIES.length];
                    boolean keywordMatch = (i % 6 == 0);
                    String title = (keywordMatch ? loaded.searchKeyword() : "工业商用批发货品") + "-" + i;
                    boolean dropship = (i % 4 == 0);
                    String supplierId = dropship
                            ? (merchantId.equals(VolumeDatasetFactory.MEGA_MERCHANT_ID)
                                    ? VolumeDatasetFactory.BENCH_SUPPLIER_ID
                                    : supplierIds.get(i % supplierIds.size()))
                            : "";
                    FulfillmentMode mode = dropship
                            ? FulfillmentMode.SUPPLIER_DROPSHIP
                            : FulfillmentMode.COMPANY_WAREHOUSE;
                    if (i % 2 == 0) {
                        String spuId = "spu_vol_" + (i / 5);
                        saveWholesaleBundle(
                                tx,
                                id,
                                merchantId,
                                spuId,
                                "SKU-" + i,
                                title,
                                category,
                                5000L + (i % 50) * 300L,
                                200 + (i % 500),
                                mode,
                                supplierId,
                                baseTime.minusSeconds((i % 60) * 86400L),
                                counts);
                        wholesaleListingIds.add(id);
                    } else {
                        var lot = VolumeDatasetFactory.clearanceLot(
                                id,
                                merchantId,
                                title,
                                category,
                                8000L + (i % 40) * 500L,
                                expiresAt,
                                mode,
                                supplierId);
                        var stock = VolumeDatasetFactory.inventory(id, merchantId, 50 + (i % 200), i % 30, false);
                        ListingState state = (i % 20 == 0) ? ListingState.PENDING_REVIEW : ListingState.PUBLISHED;
                        var listing = VolumeDatasetFactory.listing(
                                id, merchantId, MarketScene.CLEARANCE, id, state, baseTime.minusSeconds(86400));
                        saveAgg(tx, lot, counts);
                        saveAgg(tx, stock, counts);
                        saveAgg(tx, listing, counts);
                        clearanceListingIds.add(id);
                    }
                }
                return null;
            });
        }
    }

    private static void saveWholesaleBundle(
            com.yifulu.market.domain.shared.Repository tx,
            String id,
            String merchantId,
            String spuId,
            String skuCode,
            String title,
            String category,
            long unitPriceCents,
            int onHand,
            FulfillmentMode mode,
            String supplierId,
            Instant publishedAt,
            Map<String, LongAdder> counts) {
        var offer = VolumeDatasetFactory.wholesaleOffer(
                id, merchantId, spuId, skuCode, title, category, unitPriceCents, mode, supplierId);
        var stock = VolumeDatasetFactory.inventory(id, merchantId, onHand, 10, true);
        var listing = VolumeDatasetFactory.listing(
                id, merchantId, MarketScene.WHOLESALE, id, ListingState.PUBLISHED, publishedAt);
        saveAgg(tx, offer, counts);
        saveAgg(tx, stock, counts);
        saveAgg(tx, listing, counts);
    }

    private static void seedPickupPointsParallel(
            CatalogUnitOfWork uow,
            VolumeProfile.Profile p,
            List<Merchant> merchants,
            Instant baseTime,
            Map<String, LongAdder> counts) throws Exception {
        var tasks = new ArrayList<Callable<Void>>();
        int batch = p.batchSize();
        for (int start = 0; start < p.megaMerchantPickupPoints(); start += batch) {
            int s = start;
            int e = Math.min(p.megaMerchantPickupPoints(), start + batch);
            tasks.add(() -> {
                uow.transact(tx -> {
                    for (int seq = s; seq < e; seq++) {
                        saveAgg(tx, VolumeDatasetFactory.pickupPoint(
                                VolumeDatasetFactory.MEGA_MERCHANT_ID, seq, baseTime), counts);
                    }
                    return null;
                });
                return null;
            });
        }
        // 其他商家的常规自提点
        tasks.add(() -> {
            var buffer = new ArrayList<Aggregate>(batch);
            for (int m = 1; m < merchants.size(); m++) {
                String mid = merchants.get(m).id();
                for (int seq = 0; seq < p.normalMerchantPickupPoints(); seq++) {
                    buffer.add(VolumeDatasetFactory.pickupPoint(mid, seq, baseTime));
                    if (buffer.size() >= batch) {
                        saveBatch(uow, buffer, counts);
                        buffer.clear();
                    }
                }
            }
            if (!buffer.isEmpty()) {
                saveBatch(uow, buffer, counts);
            }
            return null;
        });
        runParallel(tasks, p.threads(), "pickupPoints");
    }

    /**
     * 使用确定性有理步长（Bresenham）在 [0, total) 上均匀抽取恰好 targetCount 个索引，
     * 消除前缀聚集失真并确保固定随机种子下各子聚合数量与 profiles.json 严格一致。
     */
    private static boolean[] uniformMask(int total, int targetCount) {
        boolean[] mask = new boolean[total];
        if (targetCount <= 0 || total <= 0) {
            return mask;
        }
        int clamped = Math.min(total, targetCount);
        for (int i = 0; i < total; i++) {
            long prev = ((long) i * clamped) / total;
            long next = ((long) (i + 1) * clamped) / total;
            if (next > prev) {
                mask[i] = true;
            }
        }
        return mask;
    }

    private static List<OrderMeta> buildOrderMetas(
            VolumeProfile.Profile p,
            Instant baseTime,
            List<Merchant> merchants,
            List<String> supplierIds,
            List<String> wholesaleListingIds,
            List<String> clearanceListingIds,
            Random rng) {
        int totalOrders = p.orders();
        boolean[] paymentMask = uniformMask(totalOrders, p.payments());
        // 确保索引 0（基准旧发票订单）稳定已支付且不分配普通发票，避免与基准旧发票冲突
        paymentMask[0] = true;
        int paymentSelected = 0;
        for (boolean b : paymentMask) {
            if (b) {
                paymentSelected++;
            }
        }
        if (paymentSelected > p.payments()) {
            for (int i = totalOrders - 1; i > 0; i--) {
                if (paymentMask[i]) {
                    paymentMask[i] = false;
                    break;
                }
            }
        }

        // 在有支付单的订单中均匀抽取 ~5% 为待支付（PaymentOrderState.PENDING），其余为已实收（SUCCEEDED）
        var paymentIndices = new ArrayList<Integer>(p.payments());
        for (int i = 0; i < totalOrders; i++) {
            if (paymentMask[i]) {
                paymentIndices.add(i);
            }
        }
        int maxPending = Math.max(0, paymentIndices.size() - Math.max(
                Math.max(p.shipments(), p.refunds()),
                Math.max(p.afterSales(), p.invoices() + 1)));
        int targetPending = Math.min(paymentIndices.size() / 20, maxPending);
        boolean[] pendingWithinPay = uniformMask(paymentIndices.size(), targetPending);
        if (!paymentIndices.isEmpty() && paymentIndices.get(0) == 0 && pendingWithinPay[0]) {
            pendingWithinPay[0] = false;
            for (int k = paymentIndices.size() - 1; k > 0; k--) {
                if (!pendingWithinPay[k]) {
                    pendingWithinPay[k] = true;
                    break;
                }
            }
        }
        boolean[] pendingPayMask = new boolean[totalOrders];
        var paidIndices = new ArrayList<Integer>(paymentIndices.size());
        for (int k = 0; k < paymentIndices.size(); k++) {
            int orderIdx = paymentIndices.get(k);
            if (pendingWithinPay[k]) {
                pendingPayMask[orderIdx] = true;
            } else {
                paidIndices.add(orderIdx);
            }
        }

        boolean[] voucherWithinPay = uniformMask(paymentIndices.size(), p.vouchers());
        boolean[] voucherMask = new boolean[totalOrders];
        for (int k = 0; k < paymentIndices.size(); k++) {
            if (voucherWithinPay[k]) {
                voucherMask[paymentIndices.get(k)] = true;
            }
        }

        // 在已支付订单中均匀分布包裹、代发、退款、售后与发票（零前缀聚集）
        boolean[] shipWithinPaid = uniformMask(paidIndices.size(), p.shipments());
        boolean[] shipMask = new boolean[totalOrders];
        var shippedIndices = new ArrayList<Integer>(p.shipments());
        for (int k = 0; k < paidIndices.size(); k++) {
            if (shipWithinPaid[k]) {
                int idx = paidIndices.get(k);
                shipMask[idx] = true;
                shippedIndices.add(idx);
            }
        }

        boolean[] dispatchWithinShip = uniformMask(shippedIndices.size(), p.dispatches());
        boolean[] dispatchMask = new boolean[totalOrders];
        int[] dispatchSeqOf = new int[totalOrders];
        int dispatchCounter = 0;
        for (int k = 0; k < shippedIndices.size(); k++) {
            if (dispatchWithinShip[k]) {
                int idx = shippedIndices.get(k);
                dispatchMask[idx] = true;
                dispatchSeqOf[idx] = dispatchCounter++;
            }
        }

        boolean[] refundWithinPaid = uniformMask(paidIndices.size(), p.refunds());
        boolean[] refundMask = new boolean[totalOrders];
        for (int k = 0; k < paidIndices.size(); k++) {
            if (refundWithinPaid[k]) {
                refundMask[paidIndices.get(k)] = true;
            }
        }

        boolean[] afterSalesWithinPaid = uniformMask(paidIndices.size(), p.afterSales());
        boolean[] afterSalesMask = new boolean[totalOrders];
        for (int k = 0; k < paidIndices.size(); k++) {
            if (afterSalesWithinPaid[k]) {
                afterSalesMask[paidIndices.get(k)] = true;
            }
        }

        // 发票在除 index=0 外的已支付订单中均匀分配，index=0 留作基准旧发票
        var invoiceEligible = new ArrayList<Integer>(Math.max(0, paidIndices.size() - 1));
        for (int idx : paidIndices) {
            if (idx != 0) {
                invoiceEligible.add(idx);
            }
        }
        boolean[] invWithinEligible = uniformMask(invoiceEligible.size(), p.invoices());
        boolean[] invoiceMask = new boolean[totalOrders];
        var invoicedIndices = new ArrayList<Integer>(p.invoices());
        for (int k = 0; k < invoiceEligible.size(); k++) {
            if (invWithinEligible[k]) {
                int idx = invoiceEligible.get(k);
                invoiceMask[idx] = true;
                invoicedIndices.add(idx);
            }
        }
        boolean[] legacyWithinInv = uniformMask(invoicedIndices.size(), p.legacyInvoices());
        boolean[] legacyInvMask = new boolean[totalOrders];
        for (int k = 0; k < invoicedIndices.size(); k++) {
            if (legacyWithinInv[k]) {
                legacyInvMask[invoicedIndices.get(k)] = true;
            }
        }

        var metas = new ArrayList<OrderMeta>(totalOrders);
        int activeMerchantBound = Math.max(1, merchants.size() - 5);
        for (int i = 0; i < totalOrders; i++) {
            String orderId = VolumeDatasetFactory.orderId(i);
            String buyerId = (i == 0 || i % 50 == 0)
                    ? VolumeDatasetFactory.BUYER_USER_ID
                    : VolumeDatasetFactory.userId(i % Math.max(1, p.users()));
            boolean dropship = dispatchMask[i];
            String merchantId;
            String supplierId = "";
            if (dropship) {
                // 代发订单按自然 1/suppliers 比例均匀分配给各供应商，并严格对齐该供应商归属商家
                int supIdx = dispatchSeqOf[i] % supplierIds.size();
                supplierId = supplierIds.get(supIdx);
                merchantId = (supIdx == 0)
                        ? VolumeDatasetFactory.MEGA_MERCHANT_ID
                        : merchants.get(supIdx % merchants.size()).id();
            } else {
                // 非代发订单 20% 归属超级商家，其余分布在活跃普通商家
                merchantId = (i == 0 || i % 5 == 0)
                        ? VolumeDatasetFactory.MEGA_MERCHANT_ID
                        : merchants.get(1 + (i % Math.max(1, activeMerchantBound - 1))).id();
            }
            boolean wholesale = (i % 2 == 0) || clearanceListingIds.isEmpty();
            String listingId = wholesale
                    ? wholesaleListingIds.get(i % wholesaleListingIds.size())
                    : clearanceListingIds.get(i % clearanceListingIds.size());
            MarketScene scene = wholesale ? MarketScene.WHOLESALE : MarketScene.CLEARANCE;
            FulfillmentMode mode = dropship ? FulfillmentMode.SUPPLIER_DROPSHIP : FulfillmentMode.COMPANY_WAREHOUSE;
            long unitPrice = 6000L + (i % 40) * 400L;
            int qty = 1 + (i % 5);
            long totalCents = unitPrice * qty + 1500L;
            boolean hasPayment = paymentMask[i];
            boolean paymentPending = pendingPayMask[i];
            boolean hasShipment = shipMask[i];
            boolean received = hasShipment && (i % 3 != 0);
            Instant createdAt = VolumeDatasetFactory.distributedCreatedAt(baseTime, rng);
            metas.add(new OrderMeta(
                    i, orderId, buyerId, merchantId, listingId, scene, mode, supplierId,
                    totalCents, qty, hasPayment, paymentPending, voucherMask[i],
                    hasShipment, received, dropship, refundMask[i], afterSalesMask[i],
                    invoiceMask[i], legacyInvMask[i], createdAt));
        }
        return metas;
    }

    private static void seedOrdersAndChildrenParallel(
            CatalogUnitOfWork uow,
            RecordJsonCodec codec,
            VolumeProfile.Profile p,
            Instant baseTime,
            List<Merchant> merchants,
            List<OrderMeta> orderMetas,
            List<String> clearanceListingIds,
            String legacyInvoiceId,
            boolean mysqlV2,
            Map<String, LongAdder> counts) throws Exception {
        var tasks = new ArrayList<Callable<Void>>();
        int batch = p.batchSize();

        // 1. 订单 + 支付单 + 对公水单 + 退款 + 售后 + 代发单 + 发票 + 凭证（Shipment 留到单线程顺序写入）
        for (int start = 0; start < orderMetas.size(); start += batch) {
            int s = start;
            int e = Math.min(orderMetas.size(), start + batch);
            tasks.add(() -> {
                uow.transact(tx -> {
                    for (int i = s; i < e; i++) {
                        OrderMeta m = orderMetas.get(i);
                        TradeOrderState orderState;
                        OrderPaymentState payState;
                        if (!m.paid()) {
                            orderState = m.paymentPending()
                                    ? TradeOrderState.PENDING_PAYMENT
                                    : ((i % 3 == 0) ? TradeOrderState.CANCELLED : TradeOrderState.PENDING_PAYMENT);
                            payState = OrderPaymentState.UNPAID;
                        } else if (m.received()) {
                            orderState = TradeOrderState.COMPLETED;
                            payState = OrderPaymentState.PAID;
                        } else {
                            orderState = TradeOrderState.ACTIVE;
                            payState = OrderPaymentState.PAID;
                        }
                        var order = VolumeDatasetFactory.tradeOrder(
                                m.orderId(), m.buyerId(), m.merchantId(), m.listingId(), m.scene(),
                                m.fulfillmentMode(), m.supplierId(),
                                (m.totalCents() - 1500L) / m.qty(), m.qty(),
                                orderState, payState, m.hasShipment(), m.received(), m.createdAt());
                        saveAgg(tx, order, counts);

                        if (m.hasPayment()) {
                            PaymentOrderState ps = m.paymentPending()
                                    ? PaymentOrderState.PENDING
                                    : PaymentOrderState.SUCCEEDED;
                            var pay = VolumeDatasetFactory.paymentOrder(
                                    VolumeDatasetFactory.paymentId(i), m.buyerId(), m.merchantId(), m.orderId(),
                                    m.totalCents(), ps, m.createdAt().plusSeconds(300));
                            saveAgg(tx, pay, counts);
                            if (m.hasVoucher()) {
                                PaymentVoucherState vs = m.paymentPending()
                                        ? PaymentVoucherState.SUBMITTED
                                        : PaymentVoucherState.VERIFIED;
                                saveAgg(tx, VolumeDatasetFactory.paymentVoucher(
                                        "vch_vol_" + i, m.buyerId(), m.merchantId(), pay.id(),
                                        "evi_vch_" + i, vs, m.createdAt().plusSeconds(600)), counts);
                            }
                        }

                        if (m.hasRefund()) {
                            RefundOrderState rs = (i % 5 == 0)
                                    ? RefundOrderState.REQUESTED
                                    : RefundOrderState.SUCCEEDED;
                            saveAgg(tx, VolumeDatasetFactory.refundOrder(
                                    VolumeDatasetFactory.refundId(i), m.buyerId(), m.merchantId(), m.orderId(),
                                    VolumeDatasetFactory.paymentId(i), Math.max(100L, m.totalCents() / 2),
                                    rs, m.createdAt().plusSeconds(3600)), counts);
                        }

                        if (m.hasAfterSales()) {
                            AfterSalesState as = switch (i % 5) {
                                case 0 -> AfterSalesState.APPLIED;
                                case 1 -> AfterSalesState.APPROVED;
                                case 2 -> AfterSalesState.DISPUTED;
                                default -> AfterSalesState.REFUNDED;
                            };
                            saveAgg(tx, VolumeDatasetFactory.afterSalesCase(
                                    VolumeDatasetFactory.afterSalesId(i), m.buyerId(), m.merchantId(), m.orderId(),
                                    Math.max(100L, m.totalCents() / 2), as, m.createdAt().plusSeconds(1800)), counts);
                        }

                        if (m.hasDispatch()) {
                            saveAgg(tx, VolumeDatasetFactory.dispatch(
                                    VolumeDatasetFactory.dispatchId(i), m.merchantId(), m.orderId(), m.supplierId(),
                                    m.listingId(), m.scene(), m.qty(), m.hasShipment(), m.createdAt()), counts);
                        }

                        if (m.hasInvoice()) {
                            String eviId = VolumeDatasetFactory.evidenceId(i);
                            String invId = InvoiceCases.invoiceIdForOrder(m.orderId());
                            saveAgg(tx, VolumeDatasetFactory.invoiceEvidence(
                                    eviId, VolumeDatasetFactory.ADMIN_USER_ID, m.createdAt()), counts);
                            boolean tracked = mysqlV2 || !m.legacyInvoice();
                            var docs = mysqlV2
                                    ? List.of(VolumeDatasetFactory.invoiceDocument(
                                            invId, eviId, m.totalCents(), m.createdAt()))
                                    : List.<com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument>of();
                            saveAgg(tx, VolumeDatasetFactory.invoiceRequest(
                                    invId, m.buyerId(), m.merchantId(),
                                    m.orderId(), m.totalCents(), eviId, tracked, docs, m.createdAt()), counts);
                        }
                    }
                    return null;
                });
                return null;
            });
        }

        // 2. CommandReceipt 批量写入（10k 档 1.5 万，100k 档 15 万）
        for (int start = 0; start < p.commandReceipts(); start += batch) {
            int s = start;
            int e = Math.min(p.commandReceipts(), start + batch);
            tasks.add(() -> {
                uow.transact(tx -> {
                    for (int i = s; i < e; i++) {
                        String oid = VolumeDatasetFactory.orderId(i % p.orders());
                        saveAgg(tx, VolumeDatasetFactory.commandReceipt(
                                String.format("rcpt_vol_%07d", i),
                                VolumeDatasetFactory.userId(i % Math.max(1, p.users())),
                                "order.place",
                                "TradeOrder",
                                "{\"id\":\"" + oid + "\"}",
                                baseTime.minusSeconds((i % 7200) * 60L)), counts);
                    }
                    return null;
                });
                return null;
            });
        }

        // 4. AuditEntry 批量写入
        for (int start = 0; start < p.auditEntries(); start += batch) {
            int s = start;
            int e = Math.min(p.auditEntries(), start + batch);
            tasks.add(() -> {
                uow.transact(tx -> {
                    for (int i = s; i < e; i++) {
                        saveAgg(tx, VolumeDatasetFactory.auditEntry(
                                String.format("aud_vol_%07d", i),
                                VolumeDatasetFactory.userId(i % Math.max(1, p.users())),
                                merchants.get(i % merchants.size()).id(),
                                VolumeDatasetFactory.orderId(i % p.orders()),
                                baseTime.minusSeconds((i % 7200) * 60L)), counts);
                    }
                    return null;
                });
                return null;
            });
        }

        // 5. OutboxEvent 批量写入
        for (int start = 0; start < p.outboxEvents(); start += batch) {
            int s = start;
            int e = Math.min(p.outboxEvents(), start + batch);
            tasks.add(() -> {
                uow.transact(tx -> {
                    for (int i = s; i < e; i++) {
                        saveAgg(tx, VolumeDatasetFactory.outboxEvent(
                                String.format("obx_vol_%07d", i),
                                merchants.get(i % merchants.size()).id(),
                                VolumeDatasetFactory.userId(i % Math.max(1, p.users())),
                                VolumeDatasetFactory.orderId(i % p.orders()),
                                (i % 10 != 0),
                                baseTime.minusSeconds((i % 7200) * 60L)), counts);
                    }
                    return null;
                });
                return null;
            });
        }

        // 6. Session 批量写入
        for (int start = 0; start < p.sessions(); start += batch) {
            int s = start;
            int e = Math.min(p.sessions(), start + batch);
            tasks.add(() -> {
                uow.transact(tx -> {
                    for (int i = s; i < e; i++) {
                        boolean active = (i % 2 == 0);
                        Instant exp = active
                                ? baseTime.plusSeconds(30L * 86400)
                                : baseTime.minusSeconds(10L * 86400);
                        saveAgg(tx, VolumeDatasetFactory.session(
                                String.format("ses_vol_%07d", i),
                                VolumeDatasetFactory.userId(i % Math.max(1, p.users())),
                                exp,
                                !active), counts);
                    }
                    return null;
                });
                return null;
            });
        }

        // 7. 对账报告、询价单、预约单（保证看板各维度非空）
        tasks.add(() -> {
            uow.transact(tx -> {
                for (int i = 0; i < p.reconciliations(); i++) {
                    saveAgg(tx, VolumeDatasetFactory.reconciliation(
                            String.format("rec_vol_%05d", i),
                            baseTime.minusSeconds(i * 43200L)), counts);
                }
                String lotId = clearanceListingIds.isEmpty()
                        ? VolumeDatasetFactory.NORMAL_LISTING_ID
                        : clearanceListingIds.get(0);
                for (int i = 0; i < p.quotations(); i++) {
                    String mid = (i % 3 == 0)
                            ? VolumeDatasetFactory.MEGA_MERCHANT_ID
                            : merchants.get(i % merchants.size()).id();
                    saveAgg(tx, VolumeDatasetFactory.quotation(
                            String.format("quo_vol_%06d", i),
                            VolumeDatasetFactory.userId(i % Math.max(1, p.users())),
                            mid,
                            lotId,
                            baseTime), counts);
                }
                for (int i = 0; i < p.appointments(); i++) {
                    String mid = (i % 3 == 0)
                            ? VolumeDatasetFactory.MEGA_MERCHANT_ID
                            : merchants.get(i % merchants.size()).id();
                    saveAgg(tx, VolumeDatasetFactory.appointment(
                            String.format("apt_vol_%06d", i),
                            VolumeDatasetFactory.userId(i % Math.max(1, p.users())),
                            mid,
                            lotId,
                            baseTime), counts);
                }
                return null;
            });
            return null;
        });

        runParallel(tasks, p.threads(), "orders+children");

        // 专用旧发票放在订单并发批次提交之后写入，确保满足 V2 fk_invoice_request_order 外键约束；
        // V1 模式保留 tracksDocumentsFromCreation=false 触发历史全扫，V2 模式已将文档结构化落库至 invoice_document 子表。
        OrderMeta benchOrder = orderMetas.get(0);
        Instant legacyIssuedAt = baseTime.minusSeconds(86400 * 10L);
        uow.transact(tx -> {
            var evi = VolumeDatasetFactory.invoiceEvidence(
                    VolumeDatasetFactory.LEGACY_EVIDENCE_ID, VolumeDatasetFactory.ADMIN_USER_ID, baseTime);
            var legacyDocs = mysqlV2
                    ? List.of(VolumeDatasetFactory.invoiceDocument(
                            legacyInvoiceId, evi.id(), benchOrder.totalCents(), legacyIssuedAt))
                    : List.<com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument>of();
            InvoiceRequest legacyInv = VolumeDatasetFactory.invoiceRequest(
                    legacyInvoiceId,
                    VolumeDatasetFactory.BUYER_USER_ID,
                    VolumeDatasetFactory.MEGA_MERCHANT_ID,
                    benchOrder.orderId(),
                    benchOrder.totalCents(),
                    evi.id(),
                    mysqlV2,
                    legacyDocs,
                    legacyIssuedAt);
            saveAgg(tx, evi, counts);
            saveAgg(tx, legacyInv, counts);
            saveAgg(tx, VolumeDatasetFactory.commandReceipt(
                    "rcpt_legacy_inv_bench",
                    VolumeDatasetFactory.ADMIN_USER_ID,
                    "invoice.issue",
                    "InvoiceRequest",
                    codec.encode(legacyInv),
                    legacyIssuedAt), counts);
            return null;
        });
    }

    /**
     * 单线程按确定性索引顺序批量写入全部 Shipment：
     * 保证 JdbcRepository.nextUpdatedAtMillis() 单调递增序列与 orderMetas 索引严格一致，
     * 消除多线程调度导致的 updated_at_ms DESC 分页竞态，确保同随机种子跨次从零灌库 100% 可复现。
     */
    private static void seedShipmentsSequential(
            CatalogUnitOfWork uow,
            List<OrderMeta> orderMetas,
            int batchSize,
            Map<String, LongAdder> counts) {
        var buffer = new ArrayList<Aggregate>(batchSize);
        for (OrderMeta m : orderMetas) {
            if (!m.hasShipment()) {
                continue;
            }
            String dspId = m.hasDispatch() ? VolumeDatasetFactory.dispatchId(m.index()) : "";
            buffer.add(VolumeDatasetFactory.shipment(
                    VolumeDatasetFactory.shipmentId(m.index()),
                    m.buyerId(),
                    m.merchantId(),
                    m.orderId(),
                    m.qty(),
                    m.received(),
                    m.fulfillmentMode(),
                    m.supplierId(),
                    dspId));
            if (buffer.size() >= batchSize) {
                saveBatch(uow, buffer, counts);
                buffer.clear();
            }
        }
        if (!buffer.isEmpty()) {
            saveBatch(uow, buffer, counts);
        }
    }

    private static Instant resolveBaseTime(String cliValue, Instant profileFallback) {
        if (cliValue == null || cliValue.isBlank() || "today-utc".equalsIgnoreCase(cliValue)
                || "now".equalsIgnoreCase(cliValue)) {
            return Instant.now().truncatedTo(ChronoUnit.DAYS);
        }
        if ("profile".equalsIgnoreCase(cliValue)) {
            return profileFallback;
        }
        return Instant.parse(cliValue);
    }

    private static String selectMerchantSampleOrder(List<OrderMeta> orderMetas) {
        // 从中段开始选取超级商家同时拥有已实收支付、包裹和退款的订单，用于按 orderId 过滤压测
        int mid = orderMetas.size() / 2;
        for (int offset = 0; offset < orderMetas.size(); offset++) {
            OrderMeta m = orderMetas.get((mid + offset) % orderMetas.size());
            if (m.merchantId().equals(VolumeDatasetFactory.MEGA_MERCHANT_ID)
                    && m.paid() && m.hasShipment() && m.hasRefund()) {
                return m.orderId();
            }
        }
        throw new IllegalStateException("未找到同时拥有支付、包裹与退款的超级商家样本订单");
    }

    private static void saveBatch(
            CatalogUnitOfWork uow, List<Aggregate> items, Map<String, LongAdder> counts) {
        uow.transact(tx -> {
            for (Aggregate item : items) {
                saveAgg(tx, item, counts);
            }
            return null;
        });
    }

    private static void saveWithClaim(
            com.yifulu.market.domain.shared.Repository tx,
            Aggregate aggregate,
            String namespace,
            String key,
            Map<String, LongAdder> counts) {
        tx.claim(namespace, key, aggregate.id());
        saveAgg(tx, aggregate, counts);
    }

    private static void saveAgg(
            com.yifulu.market.domain.shared.Repository tx,
            Aggregate aggregate,
            Map<String, LongAdder> counts) {
        tx.save(aggregate, -1);
        counts.computeIfAbsent(Aggregate.typeCode(aggregate.getClass()), ignored -> new LongAdder()).increment();
    }

    private static void runParallel(List<Callable<Void>> tasks, int threads, String label) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(Math.max(1, threads));
        var done = new AtomicInteger();
        int total = tasks.size();
        try {
            var futures = new ArrayList<Future<Void>>(total);
            for (Callable<Void> task : tasks) {
                futures.add(pool.submit(() -> {
                    task.call();
                    int finished = done.incrementAndGet();
                    if (total >= 20 && (finished == total || finished % Math.max(1, total / 10) == 0)) {
                        System.out.printf("[volume-gen] %s progress %d/%d batches%n", label, finished, total);
                    }
                    return null;
                }));
            }
            for (Future<Void> f : futures) {
                try {
                    f.get();
                } catch (ExecutionException ex) {
                    Throwable cause = ex.getCause();
                    if (cause instanceof Exception e) {
                        throw e;
                    }
                    throw new RuntimeException(cause);
                }
            }
        } finally {
            pool.shutdownNow();
        }
    }

    private static Map<String, Object> collectStorageStats(HikariDataSource pool, String dbName) throws SQLException {
        var tables = new LinkedHashMap<String, Map<String, Long>>();
        long totalData = 0L;
        long totalIndex = 0L;
        long totalRows = 0L;
        try (Connection conn = pool.getConnection()) {
            // 动态刷新目标库内全部业务基表统计信息（兼容 V1 aggregate_snapshot 与 V2 61 张关系表），确保磁盘占用与优化器基数估计真实反映当前数据量
            var tableNames = new ArrayList<String>();
            try (PreparedStatement listPs = conn.prepareStatement(
                    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME")) {
                listPs.setString(1, dbName);
                try (ResultSet rs = listPs.executeQuery()) {
                    while (rs.next()) {
                        tableNames.add(rs.getString(1));
                    }
                }
            }
            if (!tableNames.isEmpty()) {
                var analyzeSql = new StringBuilder("ANALYZE TABLE ");
                for (int i = 0; i < tableNames.size(); i++) {
                    if (i > 0) {
                        analyzeSql.append(", ");
                    }
                    analyzeSql.append('`').append(tableNames.get(i).replace("`", "``")).append('`');
                }
                try (var stmt = conn.createStatement()) {
                    stmt.execute(analyzeSql.toString());
                }
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT TABLE_NAME, TABLE_ROWS, DATA_LENGTH, INDEX_LENGTH "
                            + "FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME")) {
                ps.setString(1, dbName);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        String name = rs.getString(1);
                        long rows = rs.getLong(2);
                        long data = rs.getLong(3);
                        long index = rs.getLong(4);
                        totalRows += rows;
                        totalData += data;
                        totalIndex += index;
                        tables.put(name, Map.of(
                                "tableRowsEst", rows,
                                "dataBytes", data,
                                "indexBytes", index,
                                "totalBytes", data + index));
                    }
                }
            }
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("dbName", dbName);
        result.put("estimatedRows", totalRows);
        result.put("dataBytes", totalData);
        result.put("indexBytes", totalIndex);
        result.put("totalBytes", totalData + totalIndex);
        result.put("tables", tables);
        return result;
    }

    private static String extractAndValidateDbName(String jdbcUrl) {
        Matcher m = JDBC_DB_PATTERN.matcher(jdbcUrl);
        if (!m.find()) {
            throw new IllegalArgumentException("无法从 JDBC_URL 解析数据库名: " + jdbcUrl);
        }
        String dbName = m.group(1);
        if (!SAFE_DB_PATTERN.matcher(dbName).matches()) {
            throw new IllegalArgumentException(
                    "拒绝操作非隔离测试库: " + dbName + "（仅允许匹配 ^yifulu_phase0_volume_[a-z0-9_]+_test$）");
        }
        return dbName;
    }

    private static Map<String, String> parseArgs(String[] args) {
        var map = new LinkedHashMap<String, String>();
        for (int i = 0; i < args.length; i++) {
            String arg = args[i];
            if (arg.startsWith("--") && i + 1 < args.length) {
                map.put(arg.substring(2), args[++i]);
            }
        }
        return map;
    }

    private static String requiredEnv(String key) {
        String value = System.getenv(key);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("缺少必要环境变量: " + key);
        }
        return value;
    }

    private static double elapsedSec(long startNanos) {
        return (System.nanoTime() - startNanos) / 1_000_000_000.0;
    }
}
