package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.mybatis.engine.RelationalEngineExplainFixtures;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.verification.MockMvcApiDriver;
import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.domain.catalog.service.CatalogKeywordSearch;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork.PiiEncryptionStatus;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceProfileRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryMapper;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisRelationalUnitOfWork;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectStorageAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.ibatis.session.LocalCacheScope;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 阶段 2 关系型主引擎切流真实 MySQL 8.0 端到端集成测试（P2-9A）。
 *
 * <p>自动创建专属临时库 {@code yifulu_phase2_cutover_<uuid>_test} 并在 {@code finally} 彻底清理：
 * <ol>
 *   <li>验证 {@code STORE_BACKEND=mysql-v2} 仅执行 {@code db/migration-v2}，库内零 {@code aggregate_snapshot}、
 *       零 {@code catalog_projection}、零 {@code dashboard_*_fact}；</li>
 *   <li>经 {@link RelationalEngineFactory} + {@link RuntimeWiring} 跑通完整真实 HTTP 业务闭环（账号/商家/
 *       门店/自提点/批发与清仓发布审核/目录检索/进货车结算下单/支付/发货签收/开票红冲/售后退款/对账与看板）；</li>
 *   <li>验证乐观锁冲突、非法版本拒绝、唯一占位防重与释放、游标分页及在线 PII 密钥轮换（k1 -> k2）；</li>
 *   <li>验证 {@link RelationalEngineFactory#resolveObjectStorage} 装配 P5-1 {@link S3ObjectStorageAdapter}；</li>
 *   <li>执行真实 MySQL {@link MyBatisExplainGate#verifyAll} 校验引擎全部新增索引查询语句（0 ALL、0 index）。</li>
 * </ol>
 */
class RelationalEngineCutoverMySqlIT {
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String TEMP_DB_PREFIX = "yifulu_phase2_cutover_";
    private static final String KEY_1_HEX = "11223344556677889900aabbccddeeff00112233445566778899aabbccddeeff";
    private static final String KEY_2_HEX = "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";
    private static final String HMAC_KEY_HEX = "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a1234567890abcdef1234567890abcdef";
    private static final String BACKUP_KEY_HEX = "99887766554433221100ffeeddccbbaa99887766554433221100ffeeddccbbaa";
    private static final String PICKUP_SECRET = "cutover-mysql-v2-test-secret-0123456789abcdef";
    private static final String ADMIN_LOGIN = "cutover_admin";
    private static final String ADMIN_PASSWORD = "CutoverAdmin!2026";
    private static final byte[] SAMPLE_PNG = new byte[]{
            (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x02, 0x00, 0x00, 0x00, (byte) 0x90, 0x77, 0x53, (byte) 0xDE
    };
    private static final byte[] SAMPLE_PDF = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
            .getBytes(StandardCharsets.US_ASCII);

    private static final StrictJacksonJsonCodec CODEC = new StrictJacksonJsonCodec();
    private static final DiagnosticLogPort SILENT_LOG = new DiagnosticLogPort() {
        @Override
        public void info(String event, Map<String, Object> fields) {
        }

        @Override
        public void warn(String event, Map<String, Object> fields) {
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable error) {
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable error) {
        }
    };

    @TempDir
    Path tempDir;

    @Test
    void relationalEngineCutoverEndToEndRotationAndExplainGateOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                target.prefixUrl() + tempDb + target.querySuffix());

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try {
                runCutoverSuite(tempJdbcUrl, target.user(), target.password());
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    @Test
    void factoryWiresS3StorageAdapterAndUtcJdbcUrl() {
        assertNull(RelationalEngineFactory.resolveObjectStorage(Map.of(), false));
        assertNull(RelationalEngineFactory.resolveObjectStorage(Map.of("STORAGE_BACKEND", "local"), false));

        Map<String, String> s3Env = Map.of(
                "STORAGE_BACKEND", "s3",
                "S3_ENDPOINT", "https://oss-cn-hangzhou.aliyuncs.com",
                "S3_REGION", "oss-cn-hangzhou",
                "S3_ACCESS_KEY_ID", "ak-cutover-test-key",
                "S3_SECRET_ACCESS_KEY", "sk-cutover-test-secret-value",
                "S3_PUBLIC_BUCKET", "yifulu-public-media",
                "S3_PRIVATE_BUCKET", "yifulu-private-evidence");
        ObjectStorageAccessPort storagePort = RelationalEngineFactory.resolveObjectStorage(s3Env, true);
        assertTrue(storagePort instanceof S3ObjectStorageAdapter);

        Map<String, String> insecureLiveS3 = new LinkedHashMap<>(s3Env);
        insecureLiveS3.put("S3_ENDPOINT", "http://127.0.0.1:9000");
        assertThrows(IllegalArgumentException.class,
                () -> RelationalEngineFactory.resolveObjectStorage(insecureLiveS3, true));

        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?serverTimezone=UTC",
                RelationalEngineFactory.ensureUtcJdbcUrl("jdbc:mysql://127.0.0.1:3306/demo"));
        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?useSSL=false&serverTimezone=UTC",
                RelationalEngineFactory.ensureUtcJdbcUrl("jdbc:mysql://127.0.0.1:3306/demo?useSSL=false"));
    }

    @Test
    void piiSecurityHardeningBlindIndexKeyWildcardAndUppercasePlaintextGateOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + "sec_" + suffix + "_test";
        String tempJdbcUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                target.prefixUrl() + tempDb + target.querySuffix());

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try {
                runPiiSecurityRegressionSuite(tempJdbcUrl, target.user(), target.password());
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    @Test
    void pendingShipmentsExcludesPureDropshipAndShippedMixedOrdersOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + "ship_" + suffix + "_test";
        String tempJdbcUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                target.prefixUrl() + tempDb + target.querySuffix());

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try {
                runPendingShipmentsRegressionSuite(tempJdbcUrl, target.user(), target.password());
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    @Test
    void catalogNgramFulltextSearchAndExplainOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + "ft_" + suffix + "_test";
        String tempJdbcUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                target.prefixUrl() + tempDb + target.querySuffix());

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try {
                runCatalogFulltextSuite(tempJdbcUrl, target.user(), target.password());
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private void runCatalogFulltextSuite(String jdbcUrl, String user, String password) throws Exception {
        Path dataDir = Files.createDirectories(tempDir.resolve("fulltext-data"));
        Map<String, String> env = buildBaseEnv(jdbcUrl, user, password, dataDir, "k1:" + KEY_1_HEX, "k1");

        try (HikariDataSource pool = createPool(jdbcUrl, user, password)) {
            MigrateResult migrateResult = MarketFlywayMigrator.migrateIfEnabled(pool, env, SILENT_LOG);
            assertNotNull(migrateResult);
            assertEquals(10, migrateResult.migrationsExecuted);
            assertEquals("10", migrateResult.targetSchemaVersion);

            MyBatisRelationalUnitOfWork uow = RelationalEngineFactory.createUnitOfWork(pool, env);
            try (RuntimeWiring runtime = new RuntimeWiring(env, pool, null, SILENT_LOG, uow, null)) {
                String adminToken = login(runtime, ADMIN_LOGIN, ADMIN_PASSWORD);
                postCommandOk(runtime, "category.save", adminToken, Map.of(
                        "code", "GENERAL", "name", "日用百货", "parentCode", "",
                        "scenes", List.of("CLEARANCE", "WHOLESALE"), "sortOrder", 1, "enabled", true));
                postCommandOk(runtime, "category.save", adminToken, Map.of(
                        "code", "PACKAGING", "name", "包装耗材", "parentCode", "",
                        "scenes", List.of("CLEARANCE", "WHOLESALE"), "sortOrder", 2, "enabled", true));
                postCommandOk(runtime, "category.save", adminToken, Map.of(
                        "code", "EQUIPMENT", "name", "设备货架", "parentCode", "",
                        "scenes", List.of("CLEARANCE", "WHOLESALE"), "sortOrder", 3, "enabled", true));
                String seller1Token = register(runtime, "ft_seller_1", "MerchantPass!2026");
                String seller2Token = register(runtime, "ft_seller_2", "MerchantPass!2026");

                // 商家 1：含自定义店铺名
                String qual1 = uploadEvidence(runtime, seller1Token, "QUALIFICATION", "image/png", SAMPLE_PNG);
                String mch1Id = str(postCommandOk(runtime, "merchant.apply", seller1Token, Map.of(
                        "legalName", "星河供应链管理有限公司",
                        "qualificationRef", qual1,
                        "categories", List.of("GENERAL", "EQUIPMENT", "PACKAGING"))).get("id"));
                postCommandOk(runtime, "merchant.review", adminToken, Map.of(
                        "merchantId", mch1Id, "approve", true, "reason", "通过", "payeeRef", "payee-ft-1"));
                String logo1 = uploadEvidence(runtime, seller1Token, "PRODUCT", "image/png", SAMPLE_PNG);
                postCommandOk(runtime, "merchant.storefront", seller1Token, Map.of(
                        "merchantId", mch1Id,
                        "shopName", "星河源头严选旗舰店",
                        "logoRef", logo1,
                        "intro", "源头直供",
                        "servicePhone", "400-111-2222",
                        "pickupAddress", "萧山一号仓"));

                String img1 = uploadEvidence(runtime, seller1Token, "PRODUCT", "image/png", SAMPLE_PNG);
                String offerCupId = createAndPublishWholesale(
                        runtime, seller1Token, adminToken, mch1Id, "SPU-FT-1", "SKU-CUP-01",
                        "PP注塑奶茶杯", "PACKAGING", "餐饮厚壁", 1500, img1);
                String offerTapeId = createAndPublishWholesale(
                        runtime, seller1Token, adminToken, mch1Id, "SPU-FT-2", "SKU-TAPE-01",
                        "透明封箱胶带", "PACKAGING", "高粘包装", 1200, img1);

                Map<String, Object> lotCreated = postCommandOk(runtime, "clearance.create", seller1Token, Map.ofEntries(
                        Map.entry("merchantId", mch1Id),
                        Map.entry("title", "商超撤场重型货架"),
                        Map.entry("category", "EQUIPMENT"),
                        Map.entry("saleMode", "PIECE"),
                        Map.entry("assets", List.of(
                                Map.of("assetRef", "AST-FT-001", "name", "重型货架", "quantity", 10, "unit", "套"))),
                        Map.entry("priceCents", 50000),
                        Map.entry("negotiable", true),
                        Map.entry("disclosure", Map.of(
                                "condition", "NEW_OVERSTOCK",
                                "defects", "轻微划痕不影响承重",
                                "manufactureYear", 2024,
                                "publicLocation", "杭州萧山",
                                "handoverTerms", "仓内自提",
                                "afterSalesTerms", "现场验货",
                                "policyVersion", "v1",
                                "ownershipDeclaration", "自有合法处置资产",
                                "images", List.of(img1))),
                        Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 0),
                        Map.entry("expiresAt", Instant.now().plusSeconds(86400L * 30).toString()),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String lotShelfId = str(lotCreated.get("id"));
                postCommandOk(runtime, "listing.review", adminToken, Map.of(
                        "listingId", lotShelfId,
                        "expectedContentVersion", 0,
                        "approve", true,
                        "reason", "通过"));

                // 商家 2：故意不创建 storefront，验证法人名检索与无店名兜底
                String qual2 = uploadEvidence(runtime, seller2Token, "QUALIFICATION", "image/png", SAMPLE_PNG);
                String mch2Id = str(postCommandOk(runtime, "merchant.apply", seller2Token, Map.of(
                        "legalName", "钱塘精密机电制造有限公司",
                        "qualificationRef", qual2,
                        "categories", List.of("GENERAL", "PACKAGING"))).get("id"));
                postCommandOk(runtime, "merchant.review", adminToken, Map.of(
                        "merchantId", mch2Id, "approve", true, "reason", "通过", "payeeRef", "payee-ft-2"));
                String img2 = uploadEvidence(runtime, seller2Token, "PRODUCT", "image/png", SAMPLE_PNG);
                String offerSkuId = createAndPublishWholesale(
                        runtime, seller2Token, adminToken, mch2Id, "SPU-FT-3", "SKU-OTHER-01",
                        "标准不锈钢螺丝", "GENERAL", "A+级 60mm 工厂直发", 2500, img2);
                String offerPaperCupId = createAndPublishWholesale(
                        runtime, seller2Token, adminToken, mch2Id, "SPU-FT-4", "SKU-PAPER-02",
                        "双层牛皮纸杯", "PACKAGING", "热饮防烫", 1800, img2);
                String offerA4Id = createAndPublishWholesale(
                        runtime, seller2Token, adminToken, mch2Id, "SPU-FT-5", "SKU-A4-01",
                        "得力 A4 高白复印纸", "GENERAL", "办公打印纸 80g", 2200, img2);
                String offerFilmId = createAndPublishWholesale(
                        runtime, seller2Token, adminToken, mch2Id, "SPU-FT-6", "SKU-FILM-01",
                        "PE加厚缠绕膜", "PACKAGING", "物流打包拉伸膜", 3500, img2);

                // 写入多商家噪声数据并刷新统计信息，确保 MySQL 8.4 CBO 选择全文索引而非全表扫描
                seedCatalogNoiseRows(pool);

                // 1) EXPLAIN FORMAT=JSON 验证四条带关键词目录 SQL 均命中 ngram FULLTEXT 且零 ALL / 零 index
                var ftTerms = CatalogKeywordSearch.parse("注塑").toSubGroupClauses();
                var clearTerms = CatalogKeywordSearch.parse("重型").toSubGroupClauses();
                LocalDateTime activeAt = LocalDateTime.ofInstant(Instant.now(), ZoneOffset.UTC);
                String mapperPrefix = CatalogQueryMapper.class.getName() + ".";
                var explainChecks = List.<Map.Entry<String, Map<String, Object>>>of(
                        Map.entry(mapperPrefix + "searchClearanceCatalogIds", Map.of(
                                "activeAt", activeAt, "keywordTerms", clearTerms, "matchAnyTerm", false,
                                "inStockOnly", false, "singleUnitOnly", false, "afterId", "", "limit", 20)),
                        Map.entry(mapperPrefix + "searchWholesaleCatalogIds", Map.of(
                                "keywordTerms", ftTerms, "matchAnyTerm", false,
                                "inStockOnly", false, "singleUnitOnly", false,
                                "sampleOnly", false, "mixedBatchOnly", false, "afterId", "", "limit", 20)),
                        Map.entry(mapperPrefix + "searchClearanceCatalogByPrice", Map.of(
                                "activeAt", activeAt, "keywordTerms", clearTerms, "matchAnyTerm", false,
                                "inStockOnly", false, "singleUnitOnly", false,
                                "ascending", true, "hasCursor", false, "cursorPrice", 0L, "cursorId", "", "limit", 20)),
                        Map.entry(mapperPrefix + "searchWholesaleCatalogByPrice", Map.ofEntries(
                                Map.entry("keywordTerms", ftTerms),
                                Map.entry("matchAnyTerm", false),
                                Map.entry("inStockOnly", false),
                                Map.entry("singleUnitOnly", false),
                                Map.entry("sampleOnly", false),
                                Map.entry("mixedBatchOnly", false),
                                Map.entry("ascending", true),
                                Map.entry("hasCursor", false),
                                Map.entry("cursorPrice", 0L),
                                Map.entry("cursorId", ""),
                                Map.entry("limit", 20))));

                var cfg = uow.sessionFactory().getConfiguration();
                try (Connection conn = pool.getConnection()) {
                    for (var check : explainChecks) {
                        var ms = cfg.getMappedStatement(check.getKey());
                        var bound = ms.getBoundSql(check.getValue());
                        try (PreparedStatement ps = conn.prepareStatement("EXPLAIN FORMAT=JSON " + bound.getSql())) {
                            new org.apache.ibatis.scripting.defaults.DefaultParameterHandler(ms, check.getValue(),
                                    bound)
                                    .setParameters(ps);
                            try (ResultSet rs = ps.executeQuery()) {
                                assertTrue(rs.next());
                                String json = rs.getString(1);
                                var plans = MyBatisExplainGate.extractTablePlans(json);
                                assertFalse(plans.isEmpty(), check.getKey() + " explain plans must not be empty");
                                String expectedFtIndex = check.getKey().contains("Clearance")
                                        ? "ft_clearance_lot_search"
                                        : "ft_wholesale_offer_search";
                                boolean hitExpectedFt = false;
                                for (var plan : plans) {
                                    String access = plan.accessType() == null
                                            ? ""
                                            : plan.accessType().toUpperCase(Locale.ROOT);
                                    assertFalse("ALL".equals(access), check.getKey() + " forbidden ALL scan: " + json);
                                    assertFalse("INDEX".equals(access),
                                            check.getKey() + " forbidden index scan: " + json);
                                    if (expectedFtIndex.equals(plan.key()) && "FULLTEXT".equals(access)) {
                                        hitExpectedFt = true;
                                    }
                                }
                                assertTrue(hitExpectedFt,
                                        check.getKey() + " must hit " + expectedFtIndex + " (fulltext), actual="
                                                + json);
                            }
                        }
                    }
                }

                // 2) 真实 MySQL 8.4 全文召回精度断言
                assertEquals(Set.of(offerCupId), catalogIdsByKeyword(runtime, null, "注塑杯"));
                assertEquals(Set.of(offerCupId), catalogIdsByKeyword(runtime, null, "塑料杯"));
                // "纸杯" 同义词包含单字 "纸"，OR 降级会同时命中双层牛皮纸杯与得力 A4 高白复印纸
                assertEquals(Set.of(offerTapeId, offerPaperCupId, offerA4Id),
                        catalogIdsByKeyword(runtime, null, "封箱胶带 纸杯"));
                assertEquals(Set.of(offerSkuId), catalogIdsByKeyword(runtime, null, "SKU-OTHER-01"));
                assertEquals(Set.of(offerCupId, offerPaperCupId), catalogIdsByKeyword(runtime, null, "杯"));
                // 严格 AND 时 "-01*" 无字面匹配，自动降级为 OR 召回（"A" 命中 A+级 与 SKU-TAPE-01 / SKU-PAPER-02 / SKU-A4-01）
                assertEquals(Set.of(offerSkuId, offerTapeId, offerPaperCupId, offerA4Id),
                        catalogIdsByKeyword(runtime, null, "A+级 -01*"));
                // ngram 默认停用词回归："A4" / "SKU-A4-01" / "a4纸" 不被停用词毒化，"TAPE" 不误召回 PE加厚缠绕膜
                assertEquals(Set.of(offerA4Id), catalogIdsByKeyword(runtime, null, "A4"));
                assertEquals(Set.of(offerA4Id), catalogIdsByKeyword(runtime, null, "SKU-A4-01"));
                assertEquals(Set.of(offerTapeId), catalogIdsByKeyword(runtime, null, "TAPE"));
                assertFalse(catalogIdsByKeyword(runtime, null, "TAPE").contains(offerFilmId));
                assertEquals(Set.of(offerA4Id), catalogIdsByKeyword(runtime, null, "a4纸"));
                assertEquals(Set.of(offerCupId, offerTapeId, lotShelfId), catalogIdsByKeyword(runtime, null, "星河源头严选"));
                assertEquals(Set.of(offerSkuId, offerPaperCupId, offerA4Id, offerFilmId),
                        catalogIdsByKeyword(runtime, "WHOLESALE", "钱塘精密机电"));
                assertEquals(Set.of(offerCupId), catalogIdsByKeyword(runtime, null, "星河 注塑杯"));
            }
        }
    }

    private static String createAndPublishWholesale(
            RuntimeWiring runtime, String sellerToken, String adminToken, String merchantId,
            String spuId, String skuCode, String title, String category, String description,
            long unitPriceCents, String imageId) {
        Map<String, Object> created = postCommandOk(runtime, "wholesale.create", sellerToken, Map.ofEntries(
                Map.entry("merchantId", merchantId),
                Map.entry("spuId", spuId),
                Map.entry("skuCode", skuCode),
                Map.entry("title", title),
                Map.entry("category", category),
                Map.entry("unit", "箱"),
                Map.entry("minOrderQty", 1),
                Map.entry("purchaseStep", 1),
                Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", unitPriceCents))),
                Map.entry("mixedGroupId", ""),
                Map.entry("specs", Map.of("规格", "标准")),
                Map.entry("deliveryMethods", List.of("SHIP")),
                Map.entry("deliveryFeeCents", 0),
                Map.entry("description", description),
                Map.entry("images", List.of(imageId)),
                Map.entry("stock", 50),
                Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
        String offerId = str(created.get("id"));
        postCommandOk(runtime, "listing.review", adminToken, Map.of(
                "listingId", offerId,
                "expectedContentVersion", 0,
                "approve", true,
                "reason", "通过"));
        return offerId;
    }

    private static Set<String> catalogIdsByKeyword(RuntimeWiring runtime, String scene, String keyword) {
        String encoded = URLEncoder.encode(keyword, StandardCharsets.UTF_8);
        String path = "/api/catalog?limit=50&q=" + encoded + (scene == null ? "" : "&scene=" + scene);
        Map<String, Object> data = getOk(runtime, path, null);
        var ids = new LinkedHashSet<String>();
        for (Object rawItem : asList(data.get("items"))) {
            ids.add(str(asMap(rawItem).get("id")));
        }
        return ids;
    }

    private static void seedCatalogNoiseRows(HikariDataSource pool) throws SQLException {
        LocalDateTime now = LocalDateTime.ofInstant(Instant.now(), ZoneOffset.UTC);
        try (Connection conn = pool.getConnection()) {
            conn.setAutoCommit(false);
            try (PreparedStatement insertUser = conn.prepareStatement(
                    "INSERT INTO user_account (id, version, login, password_hash, enabled) VALUES (?, 0, ?, '', 1)");
                    PreparedStatement insertMerchant = conn.prepareStatement(
                            "INSERT INTO merchant (id, version, owner_id, legal_name, qualification_ref, categories_json, state, reason, seller_type)"
                                    + " VALUES (?, 0, ?, ?, 'QUAL-NOISE', '[\"GENERAL\"]', 'ACTIVE', '', 'MERCHANT')");
                    PreparedStatement insertInv = conn.prepareStatement(
                            "INSERT INTO inventory_item (id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota)"
                                    + " VALUES (?, 0, ?, 100, 0, 0, 1, 0)");
                    PreparedStatement insertOffer = conn.prepareStatement(
                            "INSERT INTO wholesale_offer (id, version, merchant_id, stock_id, spu_id, sku_code, sku_code_norm, title, category_code, unit, min_order_qty, purchase_step, min_price_cents, tiers_json, images_json, specs_json, delivery_fee_cents, description, state, published_at)"
                                    + " VALUES (?, 0, ?, ?, 'SPU-NOISE', ?, ?, ?, 'GENERAL', '件', 1, 1, 2000, '[{\"threshold\":1,\"unitPriceCents\":2000}]', '[]', '{}', 0, 'bopp noise', 'PUBLISHED', ?)");
                    PreparedStatement insertLot = conn.prepareStatement(
                            "INSERT INTO clearance_lot (id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents, negotiable, disclosure_condition, disclosure_defects, disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms, disclosure_policy_version, disclosure_ownership_declaration, images_json, supports_ship, supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode, state, published_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 'GENERAL', 'PIECE', 3000, 0, 'NEW', 'none', 'depot', 'hand', 'after', 'v1', 'own', '[]', 1, 0, 0, ?, 'COMPANY_WAREHOUSE', 'PUBLISHED', ?)")) {
                for (int i = 0; i < 60; i++) {
                    String uid = "usr_ftn_" + i;
                    String mid = "mch_ftn_" + i;
                    String sid = "stk_ftn_" + i;
                    String sku = "NOISE-" + i;
                    insertUser.setString(1, uid);
                    insertUser.setString(2, "ftn_u_" + i);
                    insertUser.addBatch();
                    insertMerchant.setString(1, mid);
                    insertMerchant.setString(2, uid);
                    insertMerchant.setString(3, "Bopp Corp " + i);
                    insertMerchant.addBatch();
                    insertInv.setString(1, sid);
                    insertInv.setString(2, mid);
                    insertInv.addBatch();
                    insertOffer.setString(1, "off_ftn_" + i);
                    insertOffer.setString(2, mid);
                    insertOffer.setString(3, sid);
                    insertOffer.setString(4, sku);
                    insertOffer.setString(5, sku);
                    insertOffer.setString(6, "Bopp Item " + i);
                    insertOffer.setObject(7, now.minusHours(i));
                    insertOffer.addBatch();
                    insertLot.setString(1, "lot_ftn_" + i);
                    insertLot.setString(2, mid);
                    insertLot.setString(3, sid);
                    insertLot.setString(4, "Bopp Lot " + i);
                    insertLot.setObject(5, now.plusDays(30));
                    insertLot.setObject(6, now.minusHours(i));
                    insertLot.addBatch();
                }
                insertUser.executeBatch();
                insertMerchant.executeBatch();
                insertInv.executeBatch();
                insertOffer.executeBatch();
                insertLot.executeBatch();
                conn.commit();
            }
            try (Statement stmt = conn.createStatement()) {
                for (String tbl : List.of("merchant", "storefront", "wholesale_offer", "clearance_lot",
                        "inventory_item")) {
                    stmt.execute("ANALYZE TABLE `" + tbl + "`");
                }
            }
        }
    }

    private void runCutoverSuite(String jdbcUrl, String user, String password) throws Exception {
        Path dataDir = Files.createDirectories(tempDir.resolve("cutover-data"));
        Map<String, String> envK1 = buildBaseEnv(jdbcUrl, user, password, dataDir, "k1:" + KEY_1_HEX, "k1");

        String merchantId;
        String wholesaleListingId;
        String completedOrderId;
        String buyerUserId;
        String adminToken;

        try (HikariDataSource pool = createPool(jdbcUrl, user, password)) {
            MigrateResult migrateResult = MarketFlywayMigrator.migrateIfEnabled(pool, envK1, SILENT_LOG);
            assertNotNull(migrateResult);
            assertEquals(10, migrateResult.migrationsExecuted);
            assertEquals("10", migrateResult.targetSchemaVersion);
            // 模拟应用重启：库已处于 V10 时再次执行 Flyway 迁移必须幂等放行（0 新增迁移，不因 targetSchemaVersion=null 误判失败）
            MigrateResult repeatMigrate = MarketFlywayMigrator.migrateIfEnabled(pool, envK1, SILENT_LOG);
            assertNotNull(repeatMigrate);
            assertEquals(0, repeatMigrate.migrationsExecuted);
            assertEquals("10", repeatMigrate.initialSchemaVersion);
            assertZeroLegacySnapshotTables(pool);

            MyBatisRelationalUnitOfWork uow = RelationalEngineFactory.createUnitOfWork(pool, envK1);
            MyBatisConfigurationGuard.verify(uow.sessionFactory());
            assertEquals(LocalCacheScope.STATEMENT, uow.sessionFactory().getConfiguration().getLocalCacheScope());
            assertTrue(uow.healthy());

            try (RuntimeWiring runtime = new RuntimeWiring(envK1, pool, null, SILENT_LOG, uow, null)) {
                adminToken = login(runtime, ADMIN_LOGIN, ADMIN_PASSWORD);
                String merchantToken = register(runtime, "cutover_merchant", "MerchantPass!2026");
                String buyerToken = register(runtime, "cutover_buyer", "BuyerPass!2026");

                Map<String, Object> buyerMe = getOk(runtime, "/api/me", buyerToken);
                buyerUserId = str(buyerMe.get("id"));
                assertNotNull(buyerUserId);

                // 商家入驻（自营）+ 审批 + 店铺 + 自提点 + 类目
                String qualEvidenceId = uploadEvidence(
                        runtime, merchantToken, "QUALIFICATION", "image/png", SAMPLE_PNG);
                Map<String, Object> merchantRes = postCommandOk(runtime, "merchant.apply", merchantToken, Map.of(
                        "legalName", "易富路自营供应链有限公司",
                        "qualificationRef", qualEvidenceId,
                        "categories", List.of("GENERAL", "EQUIPMENT")));
                merchantId = str(merchantRes.get("id"));
                postCommandOk(runtime, "merchant.review", adminToken, Map.of(
                        "merchantId", merchantId,
                        "approve", true,
                        "reason", "关系型切流核验通过",
                        "payeeRef", "PAYEE-CUTOVER-001",
                        "sellerType", "SELF_OPERATED"));
                postCommandOk(runtime, "merchant.storefront", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "shopName", "易富路自营旗舰仓",
                        "logoRef", "",
                        "intro", "关系型主引擎直连旗舰店",
                        "servicePhone", "13800138000",
                        "pickupAddress", "杭州市余杭区仓前仓库1号门"));
                Map<String, Object> pickupPoint = postCommandOk(
                        runtime, "merchant.pickupPointCreate", merchantToken, Map.of(
                                "merchantId", merchantId,
                                "name", "余杭自提总仓",
                                "address", "杭州市余杭区文一西路888号",
                                "contactPhone", "13800138001",
                                "businessHours", "09:00-18:00"));
                String pickupPointId = str(pickupPoint.get("id"));
                postCommandOk(runtime, "category.save", adminToken, Map.of(
                        "code", "GENERAL",
                        "name", "日用百货",
                        "parentCode", "",
                        "scenes", List.of("CLEARANCE", "WHOLESALE"),
                        "sortOrder", 1,
                        "enabled", true));

                // 上传商品公开图并发布批发商品 + 清仓批次 + 审核上架
                String productImgId = uploadEvidence(runtime, merchantToken, "PRODUCT", "image/png", SAMPLE_PNG);
                Map<String, Object> wholesaleRes = postCommandOk(
                        runtime, "wholesale.create", merchantToken, Map.ofEntries(
                                Map.entry("merchantId", merchantId),
                                Map.entry("spuId", "SPU-CUTOVER-1"),
                                Map.entry("skuCode", "SKU-CUTOVER-01"),
                                Map.entry("title", "不锈钢货架批发款"),
                                Map.entry("category", "GENERAL"),
                                Map.entry("unit", "套"),
                                Map.entry("minOrderQty", 2),
                                Map.entry("purchaseStep", 1),
                                Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 12000))),
                                Map.entry("stock", 50),
                                Map.entry("deliveryMethods", List.of("SHIP", "PICKUP")),
                                Map.entry("deliveryFeeCents", 1500),
                                Map.entry("images", List.of(productImgId)),
                                Map.entry("specs", Map.of("材质", "304不锈钢")),
                                Map.entry("description", "商用重型货架"),
                                Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                wholesaleListingId = str(wholesaleRes.get("id"));
                postCommandOk(runtime, "listing.review", adminToken, Map.of(
                        "listingId", wholesaleListingId,
                        "approve", true,
                        "reason", "批发审核通过",
                        "expectedContentVersion", 0));

                Map<String, Object> clearanceRes = postCommandOk(
                        runtime, "clearance.create", merchantToken, Map.ofEntries(
                                Map.entry("merchantId", merchantId),
                                Map.entry("title", "清仓折叠展架整批"),
                                Map.entry("category", "GENERAL"),
                                Map.entry("saleMode", "PIECE"),
                                Map.entry("assets", List.of(
                                        Map.of("assetRef", "AST-CUT-001", "name", "折叠展架", "quantity", 20, "unit",
                                                "套"))),
                                Map.entry("priceCents", 8000),
                                Map.entry("negotiable", true),
                                Map.entry("disclosure", Map.of(
                                        "condition", "NEW_OVERSTOCK",
                                        "defects", "轻微展示划痕",
                                        "manufactureYear", 2025,
                                        "publicLocation", "杭州余杭",
                                        "handoverTerms", "仓交或快递",
                                        "afterSalesTerms", "7天质量保障",
                                        "policyVersion", "v1",
                                        "ownershipDeclaration", "自有合法权属",
                                        "images", List.of(productImgId))),
                                Map.entry("deliveryMethods", List.of("SHIP")),
                                Map.entry("deliveryFeeCents", 1000),
                                Map.entry("expiresAt", Instant.now().plusSeconds(86400 * 7).toString()),
                                Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String clearanceListingId = str(clearanceRes.get("id"));
                postCommandOk(runtime, "listing.review", adminToken, Map.of(
                        "listingId", clearanceListingId,
                        "approve", true,
                        "reason", "清仓审核通过",
                        "expectedContentVersion", 0));

                // 公开目录检索验证（批发/清仓/关键词/销售模式）
                Map<String, Object> catalogAll = getOk(runtime, "/api/catalog", null);
                assertTrue(asList(catalogAll.get("items")).size() >= 2);
                Map<String, Object> catalogKeyword = getOk(
                        runtime, "/api/catalog?scene=WHOLESALE&q=SKU-CUTOVER-01", null);
                assertEquals(1, asList(catalogKeyword.get("items")).size());
                Map<String, Object> catalogNoMatch = getOk(
                        runtime, "/api/catalog?scene=WHOLESALE&q=SKU-NON-EXISTENT-999", null);
                assertEquals(0, asList(catalogNoMatch.get("items")).size());
                Map<String, Object> catalogClearance = getOk(
                        runtime, "/api/catalog?scene=CLEARANCE&saleMode=PIECE", null);
                assertEquals(1, asList(catalogClearance.get("items")).size());

                // 订单 1：加车 -> 预览 -> 下单 -> 测试支付 -> 发货 -> 签收 -> 开票 -> 蓝票
                postCommandOk(runtime, "cart.change", buyerToken, Map.of(
                        "listingId", wholesaleListingId,
                        "quantity", 3,
                        "expectedVersion", -1,
                        "selected", true));
                Map<String, Object> preview1 = postCommandOk(runtime, "checkout.preview", buyerToken, Map.of(
                        "fromCart", true,
                        "selections", List.of(Map.of("listingId", wholesaleListingId, "quantity", 3)),
                        "delivery", Map.of(
                                "method", "SHIP",
                                "receiver", "张三",
                                "phone", "13900139000",
                                "address", "上海市浦东新区张江路100号")));
                Map<String, Object> order1 = postCommandOk(runtime, "order.place", buyerToken, Map.of(
                        "fromCart", true,
                        "selections", List.of(Map.of("listingId", wholesaleListingId, "quantity", 3)),
                        "delivery", Map.of(
                                "method", "SHIP",
                                "receiver", "张三",
                                "phone", "13900139000",
                                "address", "上海市浦东新区张江路100号"),
                        "expectedTotalCents", ((Number) preview1.get("totalCents")).longValue()));
                completedOrderId = str(order1.get("id"));
                String line1Id = str(asMap(asList(order1.get("lines")).get(0)).get("lineId"));
                Map<String, Object> pay1 = postCommandOk(runtime, "payment.create", buyerToken, Map.of(
                        "orderId", completedOrderId,
                        "channel", "TEST"));
                String pay1Id = str(pay1.get("id"));
                postCommandOk(runtime, "payment.testConfirm", adminToken, Map.of(
                        "paymentId", pay1Id,
                        "amountCents", 37500,
                        "payeeRef", "PAYEE-CUTOVER-001",
                        "providerTradeNo", "TEST-CUTOVER-001"));
                Map<String, Object> ship1 = postCommandOk(runtime, "shipment.create", merchantToken, Map.of(
                        "orderId", completedOrderId,
                        "quantities", Map.of(line1Id, 3),
                        "carrier", "顺丰速运",
                        "trackingNo", "SF1234567890"));
                postCommandOk(runtime, "shipment.receive", buyerToken, Map.of(
                        "shipmentId", str(ship1.get("id")),
                        "cumulative", Map.of(line1Id, 3)));
                Map<String, Object> completedOrder = getOk(
                        runtime, "/api/resources/orders/" + completedOrderId, buyerToken);
                assertEquals("COMPLETED", completedOrder.get("state"));

                Map<String, Object> invProfile = postCommandOk(runtime, "invoice.profileSave", buyerToken, Map.of(
                        "invoiceType", "NORMAL",
                        "buyerKind", "ENTERPRISE",
                        "title", "上海采购测试有限公司",
                        "taxId", "91310115MA1K998877",
                        "email", "finance@example.com"));
                Map<String, Object> invReq = postCommandOk(runtime, "invoice.request", buyerToken, Map.of(
                        "orderId", completedOrderId,
                        "profileId", str(invProfile.get("id"))));
                String invId = str(invReq.get("id"));
                String bluePdfId = uploadEvidence(runtime, adminToken, "INVOICE", "application/pdf", SAMPLE_PDF);
                postCommandOk(runtime, "invoice.issue", adminToken, Map.of(
                        "invoiceId", invId,
                        "invoiceNo", "INV-BLUE-CUTOVER-001",
                        "evidenceId", bluePdfId));

                // 订单 2：清仓直购 -> 支付 -> 仅退款售后 -> 商家同意 -> 申请退款 -> 财务确认退款
                Map<String, Object> preview2 = postCommandOk(runtime, "checkout.preview", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", clearanceListingId, "quantity", 2)),
                        "delivery", Map.of(
                                "method", "SHIP",
                                "receiver", "李四",
                                "phone", "13900139001",
                                "address", "苏州市工业园区星湖街99号")));
                Map<String, Object> order2 = postCommandOk(runtime, "order.place", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", clearanceListingId, "quantity", 2)),
                        "delivery", Map.of(
                                "method", "SHIP",
                                "receiver", "李四",
                                "phone", "13900139001",
                                "address", "苏州市工业园区星湖街99号"),
                        "disclosureAcknowledged", true,
                        "expectedTotalCents", ((Number) preview2.get("totalCents")).longValue()));
                String order2Id = str(order2.get("id"));
                String line2Id = str(asMap(asList(order2.get("lines")).get(0)).get("lineId"));
                Map<String, Object> pay2 = postCommandOk(runtime, "payment.create", buyerToken, Map.of(
                        "orderId", order2Id,
                        "channel", "TEST"));
                String pay2Id = str(pay2.get("id"));
                postCommandOk(runtime, "payment.testConfirm", adminToken, Map.of(
                        "paymentId", pay2Id,
                        "amountCents", 17000,
                        "payeeRef", "PAYEE-CUTOVER-001",
                        "providerTradeNo", "TEST-CUTOVER-002"));
                String afterSalesEvId = uploadEvidence(
                        runtime, buyerToken, "AFTERSALES", "image/png", SAMPLE_PNG);
                Map<String, Object> afterSales = postCommandOk(runtime, "aftersales.open", buyerToken, Map.of(
                        "orderId", order2Id,
                        "type", "REFUND_ONLY",
                        "quantities", Map.of(line2Id, 1),
                        "includeFreight", false,
                        "reason", "数量买多申请部分仅退款",
                        "evidenceIds", List.of(afterSalesEvId)));
                String afterSalesId = str(afterSales.get("id"));
                postCommandOk(runtime, "aftersales.review", merchantToken, Map.of(
                        "afterSalesId", afterSalesId,
                        "approve", true,
                        "reason", "同意未发货部分退款"));
                Map<String, Object> refundReq = postCommandOk(runtime, "refund.request", merchantToken, Map.of(
                        "afterSalesId", afterSalesId));
                String refundId = str(refundReq.get("id"));
                postCommandOk(runtime, "refund.confirm", adminToken, Map.of(
                        "refundId", refundId,
                        "externalReference", "REF-CUTOVER-001",
                        "amountCents", 8000));

                // 对账与双端经营看板验证
                Instant now = Instant.now();
                postCommandOk(runtime, "finance.reconcile", adminToken, Map.of(
                        "merchantId", merchantId,
                        "sourceReference", "cutover-reconcile-v2",
                        "periodStart", now.minusSeconds(3600).toString(),
                        "periodEnd", now.plusSeconds(3600).toString(),
                        "channel", "TEST",
                        "payeeRef", "PAYEE-CUTOVER-001",
                        "rows", List.of(
                                Map.of("providerTradeNo", "TEST-CUTOVER-001", "paidCents", 37500, "refundedCents", 0),
                                Map.of(
                                        "providerTradeNo", "TEST-CUTOVER-002",
                                        "paidCents", 17000,
                                        "refundedCents", 8000,
                                        "providerRefundNo", "REF-CUTOVER-001"))));
                Map<String, Object> platformDash = getOk(runtime, "/api/dashboard?scope=platform", adminToken);
                Map<String, Object> merchantDash = getOk(
                        runtime, "/api/dashboard?scope=merchant&merchantId=" + merchantId, merchantToken);
                assertEquals("platform", platformDash.get("scope"));
                assertEquals(2L, ((Number) platformDash.get("paidOrders")).longValue());
                assertEquals(54500L, ((Number) platformDash.get("paidGmvCents")).longValue());
                assertEquals(8000L, ((Number) platformDash.get("refundedCents")).longValue());
                assertEquals(46500L, ((Number) platformDash.get("netPaidCents")).longValue());
                assertEquals("merchant", merchantDash.get("scope"));
                assertEquals(2L, ((Number) merchantDash.get("publishedListings")).longValue());
                assertEquals(0L, ((Number) merchantDash.get("pendingListings")).longValue());
                assertEquals(0L, ((Number) merchantDash.get("lowStockItems")).longValue());

                // 底层 UoW 契约核验：乐观锁冲突、非法版本、唯一占位防重与释放、复合游标分页
                verifyUnitOfWorkContracts(uow, pickupPointId, merchantId);
            }
        }

        // 在线 PII 密钥轮换验证（k1 -> k2，PII_ALLOW_PLAINTEXT_READ=false，且不篡改历史 updated_at）
        Timestamp historicalUpdatedAt = Timestamp.valueOf("2025-01-01 00:00:00.000");
        Map<String, String> envK2 = buildBaseEnv(
                jdbcUrl, user, password, dataDir, "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2");
        envK2.put("PII_ALLOW_PLAINTEXT_READ", "false");
        try (HikariDataSource pool2 = createPool(jdbcUrl, user, password)) {
            setRowUpdatedAt(pool2, "user_account", buyerUserId, historicalUpdatedAt);
            setRowUpdatedAt(pool2, "trade_order", completedOrderId, historicalUpdatedAt);
            assertEquals(historicalUpdatedAt, readRowUpdatedAt(pool2, "user_account", buyerUserId));
            assertEquals(historicalUpdatedAt, readRowUpdatedAt(pool2, "trade_order", completedOrderId));

            MyBatisRelationalUnitOfWork uow2 = RelationalEngineFactory.createUnitOfWork(pool2, envK2);
            try (RuntimeWiring runtime2 = new RuntimeWiring(envK2, pool2, null, SILENT_LOG, uow2, null)) {
                PiiEncryptionStatus before = runtime2.piiEncryptionStatus();
                assertEquals("k2", before.activeKeyId());
                assertEquals(0L, before.unencryptedCount());
                assertTrue(before.staleKeyCount() > 0L, "切换主密钥至 k2 后应检测到 k1 密文待轮换");

                int totalRotated = rotateAllBatches(runtime2);
                assertTrue(totalRotated > 0, "应真实完成批量字段级密文重加密");
                PiiEncryptionStatus after = runtime2.piiEncryptionStatus();
                assertEquals(0L, after.unencryptedCount());
                assertEquals(0L, after.staleKeyCount());
                assertTrue(after.fullyEncrypted());

                assertEquals(
                        historicalUpdatedAt,
                        readRowUpdatedAt(pool2, "user_account", buyerUserId),
                        "在线 PII 轮换不得触发 user_account.updated_at 自动更新");
                assertEquals(
                        historicalUpdatedAt,
                        readRowUpdatedAt(pool2, "trade_order", completedOrderId),
                        "在线 PII 轮换不得触发 trade_order.updated_at 自动更新");

                // 验证轮换后原有登录、订单与商家数据解密完好
                String adminToken2 = login(runtime2, ADMIN_LOGIN, ADMIN_PASSWORD);
                Map<String, Object> orderAfterRotation = getOk(
                        runtime2, "/api/resources/orders/" + completedOrderId, adminToken2);
                assertEquals("COMPLETED", orderAfterRotation.get("state"));
            }
        }

        // 运行真实 MySQL EXPLAIN 补偿门禁（独立连接池，在真实基数下覆盖全部 engine/* 新增 Mapper 语句）
        try (HikariDataSource explainPool = createPool(jdbcUrl, user, password)) {
            Instant explainNow = Instant.now();
            MyBatisExplainGate.ExplainReport explainReport = RelationalEngineExplainFixtures.verifyAllEngineStatements(
                    explainPool,
                    merchantId,
                    completedOrderId,
                    wholesaleListingId,
                    buyerUserId,
                    LocalDateTime.ofInstant(explainNow.minusSeconds(3600), ZoneOffset.UTC),
                    LocalDateTime.ofInstant(explainNow.plusSeconds(3600), ZoneOffset.UTC));
            assertEquals(
                    75,
                    explainReport.statements().size(),
                    "全部 75 条跨聚合游标/行锁、CQRS 读侧查询、批量水合与 PII 轮换语句必须逐一通过 EXPLAIN 门禁");
            assertPendingShipmentsExplainPlans(explainReport);
        }
    }

    private void runPiiSecurityRegressionSuite(String jdbcUrl, String user, String password) throws Exception {
        Path dataDir = Files.createDirectories(tempDir.resolve("pii-sec-data"));
        Map<String, String> baseEnv = buildBaseEnv(jdbcUrl, user, password, dataDir, "k12:" + KEY_1_HEX, "k12");

        String probeUserId;
        String probeProfileId;
        String probeBankAccount = "6222021001001234567";
        String bankAccountBidxBefore;
        try (HikariDataSource pool = createPool(jdbcUrl, user, password)) {
            MigrateResult migrateResult = MarketFlywayMigrator.migrateIfEnabled(pool, baseEnv, SILENT_LOG);
            assertNotNull(migrateResult);
            assertEquals(10, migrateResult.migrationsExecuted);

            // 1) MUST-FIX #1A: LIVE_MODE=true 缺 PII_BLIND_INDEX_KEY / 全常量弱密钥 / 与 BACKUP_ENCRYPTION_KEY 重合必须 fail-closed
            Map<String, String> liveMissingBidx = new LinkedHashMap<>(baseEnv);
            liveMissingBidx.put("LIVE_MODE", "true");
            liveMissingBidx.remove("PII_BLIND_INDEX_KEY");
            IllegalArgumentException missingBidxEx = assertThrows(
                    IllegalArgumentException.class,
                    () -> RelationalEngineFactory.createUnitOfWork(pool, liveMissingBidx));
            assertTrue(missingBidxEx.getMessage().contains("PII_BLIND_INDEX_KEY"));

            Map<String, String> liveConstantBidx = new LinkedHashMap<>(liveMissingBidx);
            liveConstantBidx.put("PII_BLIND_INDEX_KEY", "aa".repeat(32));
            IllegalArgumentException constantBidxEx = assertThrows(
                    IllegalArgumentException.class,
                    () -> RelationalEngineFactory.createUnitOfWork(pool, liveConstantBidx));
            assertTrue(constantBidxEx.getMessage().contains("PII_BLIND_INDEX_KEY"));

            Map<String, String> liveBackupCollision = new LinkedHashMap<>(liveMissingBidx);
            liveBackupCollision.put("PII_BLIND_INDEX_KEY", BACKUP_KEY_HEX);
            liveBackupCollision.put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
            IllegalArgumentException backupCollisionEx = assertThrows(
                    IllegalArgumentException.class,
                    () -> RelationalEngineFactory.createUnitOfWork(pool, liveBackupCollision));
            assertTrue(backupCollisionEx.getMessage().contains("BACKUP_ENCRYPTION_KEY"));

            // 2) MUST-FIX #1B + #2A: LIVE_MODE=false 缺 PII_BLIND_INDEX_KEY，先用 k12 写入核心加密列（invoice_profile.bank_account_enc），再轮换至含下划线密钥 k_2
            Map<String, String> devNoBidxK12 = new LinkedHashMap<>(baseEnv);
            devNoBidxK12.remove("PII_BLIND_INDEX_KEY");
            MyBatisRelationalUnitOfWork uowK12 = RelationalEngineFactory.createUnitOfWork(pool, devNoBidxK12);
            try (RuntimeWiring runtimeK12 = new RuntimeWiring(devNoBidxK12, pool, null, SILENT_LOG, uowK12, null)) {
                String probeToken = register(runtimeK12, "alice_rot_probe", "AlicePass!2026");
                probeUserId = str(getOk(runtimeK12, "/api/me", probeToken).get("id"));
                assertNotNull(probeUserId);
                Map<String, Object> profile1 = postCommandOk(runtimeK12, "invoice.profileSave", probeToken, Map.of(
                        "invoiceType", "SPECIAL",
                        "buyerKind", "ENTERPRISE",
                        "title", "轮换验证专票企业甲",
                        "taxId", "91310115MA1KROT001",
                        "email", "rot1@example.com",
                        "bankName", "工商银行杭州分行",
                        "bankAccount", probeBankAccount,
                        "registerAddress", "杭州市滨江区1号",
                        "registerPhone", "0571-80000001"));
                probeProfileId = str(profile1.get("id"));
                assertNotNull(probeProfileId);
                postCommandOk(runtimeK12, "invoice.profileSave", probeToken, Map.of(
                        "invoiceType", "SPECIAL",
                        "buyerKind", "ENTERPRISE",
                        "title", "轮换验证专票企业乙",
                        "taxId", "91310115MA1KROT002",
                        "email", "rot2@example.com",
                        "bankName", "建设银行杭州分行",
                        "bankAccount", "6222021001007654321",
                        "registerAddress", "杭州市滨江区2号",
                        "registerPhone", "0571-80000002"));
                bankAccountBidxBefore = readRowStringColumn(
                        pool, "invoice_profile", probeProfileId, "bank_account_bidx");
                assertNotNull(bankAccountBidxBefore);
            }
        }

        // 切换到含下划线活跃密钥 k_2（若未转义 LIKE 通配符 _，MySQL 会把 v1:k12:... 误判为匹配 v1:k_2:%）
        Map<String, String> devNoBidxKUnderscore2 = buildBaseEnv(
                jdbcUrl, user, password, dataDir, "k12:" + KEY_1_HEX + ",k_2:" + KEY_2_HEX, "k_2");
        devNoBidxKUnderscore2.remove("PII_BLIND_INDEX_KEY");
        devNoBidxKUnderscore2.put("PII_ALLOW_PLAINTEXT_READ", "false");
        try (HikariDataSource poolRot = createPool(jdbcUrl, user, password)) {
            MyBatisRelationalUnitOfWork uowKUnderscore2 = RelationalEngineFactory.createUnitOfWork(poolRot,
                    devNoBidxKUnderscore2);
            try (RuntimeWiring runtimeRot = new RuntimeWiring(
                    devNoBidxKUnderscore2, poolRot, null, SILENT_LOG, uowKUnderscore2, null)) {
                PiiEncryptionStatus before = runtimeRot.piiEncryptionStatus();
                assertEquals("k_2", before.activeKeyId());
                assertEquals(0L, before.unencryptedCount());
                assertTrue(before.staleKeyCount() >= 2L, "k12 密文不得被 k_2 下划线通配符误判为已轮换");
                assertFalse(before.fullyEncrypted());

                int rotated = rotateAllBatches(runtimeRot);
                assertTrue(rotated >= 2, "必须实际重加密全部 k12 密文为 k_2");
                PiiEncryptionStatus after = runtimeRot.piiEncryptionStatus();
                assertEquals(0L, after.unencryptedCount());
                assertEquals(0L, after.staleKeyCount());
                assertTrue(after.fullyEncrypted());

                // 验证无显式 PII_BLIND_INDEX_KEY 时，AES 密钥轮换后盲索引派生稳定且密文可正常解密
                assertEquals(
                        bankAccountBidxBefore,
                        uowKUnderscore2.cryptoSupport().blindIndex(BlindIndexScope.BANK_ACCOUNT, probeBankAccount),
                        "AES 密钥轮换后盲索引派生必须保持稳定一致");
                var profileRepoAfterRotation = new MyBatisInvoiceProfileRelationalRepository(
                        uowKUnderscore2.sessionFactory(), uowKUnderscore2.cryptoSupport());
                InvoiceProfile reloadedProfile = profileRepoAfterRotation.findById(probeProfileId).orElseThrow();
                assertEquals(probeBankAccount, reloadedProfile.bankAccount());

                String tokenAfterRotation = login(runtimeRot, "alice_rot_probe", "AlicePass!2026");
                assertEquals(probeUserId, str(getOk(runtimeRot, "/api/me", tokenAfterRotation).get("id")));
            }
        }

        // 彻底下线旧密钥 k12，仅保留 k_2，确认核心密文读取与登录全部正常（零漏轮换）
        Map<String, String> retiredK12Env = buildBaseEnv(
                jdbcUrl, user, password, dataDir, "k_2:" + KEY_2_HEX, "k_2");
        retiredK12Env.remove("PII_BLIND_INDEX_KEY");
        retiredK12Env.put("PII_ALLOW_PLAINTEXT_READ", "false");
        try (HikariDataSource poolRetired = createPool(jdbcUrl, user, password)) {
            MyBatisRelationalUnitOfWork uowRetired = RelationalEngineFactory.createUnitOfWork(poolRetired,
                    retiredK12Env);
            try (RuntimeWiring runtimeRetired = new RuntimeWiring(
                    retiredK12Env, poolRetired, null, SILENT_LOG, uowRetired, null)) {
                var profileRepoRetired = new MyBatisInvoiceProfileRelationalRepository(
                        uowRetired.sessionFactory(), uowRetired.cryptoSupport());
                assertEquals(probeBankAccount, profileRepoRetired.findById(probeProfileId).orElseThrow().bankAccount());
                String tokenAfterRetire = login(runtimeRetired, "alice_rot_probe", "AlicePass!2026");
                assertEquals(probeUserId, str(getOk(runtimeRetired, "/api/me", tokenAfterRetire).get("id")));
            }
        }

        // 3) MUST-FIX #2B & Round-2 SHOULD-FIX #1: 大写单冒号 'V1:...' 与命中活跃密钥的双冒号 'V1:k_2:...' 伪密文，
        // 在 PII_ALLOW_PLAINTEXT_READ=false 下均必须计入 unencryptedCount 并触发启动门禁阻断，
        // 防止缺失 COLLATE utf8mb4_bin 时大小写不敏感 LIKE 将 'V1:k_2:...' 误判为已加密活跃密文而漏过门禁。
        for (String fakeUppercasePlaintext : List.of(
                "V1:PlaintextBankAccount",
                "V1:k_2:PlaintextBankAccount")) {
            try (HikariDataSource poolPlaintext = createPool(jdbcUrl, user, password)) {
                try (Connection conn = poolPlaintext.getConnection();
                        PreparedStatement ps = conn.prepareStatement(
                                "UPDATE invoice_profile SET bank_account_enc = ? WHERE id = ?")) {
                    ps.setString(1, fakeUppercasePlaintext);
                    ps.setString(2, probeProfileId);
                    assertEquals(1, ps.executeUpdate());
                }
                MyBatisRelationalUnitOfWork uowPlaintextCheck = RelationalEngineFactory.createUnitOfWork(poolPlaintext,
                        retiredK12Env);
                PiiEncryptionStatus statusWithUppercaseV1 = uowPlaintextCheck.piiEncryptionStatus();
                assertEquals(1L, statusWithUppercaseV1.unencryptedCount(),
                        "大写伪密文 " + fakeUppercasePlaintext + " 必须计入 unencryptedCount");
                assertEquals(0L, statusWithUppercaseV1.staleKeyCount(),
                        "大写伪密文 " + fakeUppercasePlaintext + " 不得误计入 staleKeyCount");
                assertFalse(statusWithUppercaseV1.fullyEncrypted(),
                        "存在大写伪密文 " + fakeUppercasePlaintext + " 时 fullyEncrypted 必须为 false");
                IllegalStateException gateBlocked = assertThrows(
                        IllegalStateException.class,
                        () -> new RuntimeWiring(retiredK12Env, poolPlaintext, null, SILENT_LOG, uowPlaintextCheck,
                                null));
                assertEquals(MarketRuntimeConfig.PII_PLAINTEXT_FORBIDDEN_CODE, gateBlocked.getMessage());
            }
        }
    }

    private void runPendingShipmentsRegressionSuite(String jdbcUrl, String user, String password) throws Exception {
        Path dataDir = Files.createDirectories(tempDir.resolve("pending-shipments-data"));
        Map<String, String> env = buildBaseEnv(jdbcUrl, user, password, dataDir, "k1:" + KEY_1_HEX, "k1");

        try (HikariDataSource pool = createPool(jdbcUrl, user, password)) {
            MigrateResult migrateResult = MarketFlywayMigrator.migrateIfEnabled(pool, env, SILENT_LOG);
            assertNotNull(migrateResult);
            assertEquals(10, migrateResult.migrationsExecuted);

            MyBatisRelationalUnitOfWork uow = RelationalEngineFactory.createUnitOfWork(pool, env);
            try (RuntimeWiring runtime = new RuntimeWiring(env, pool, null, SILENT_LOG, uow, null)) {
                String adminToken = login(runtime, ADMIN_LOGIN, ADMIN_PASSWORD);
                String merchantToken = register(runtime, "ship_mch_388", "MerchantPass!2026");
                String buyerToken = register(runtime, "ship_buy_388", "BuyerPass!2026");

                String qualEvId = uploadEvidence(runtime, merchantToken, "QUALIFICATION", "image/png", SAMPLE_PNG);
                String merchantId = str(postCommandOk(runtime, "merchant.apply", merchantToken, Map.of(
                        "legalName", "仓发与代发混合测试商行",
                        "qualificationRef", qualEvId,
                        "categories", List.of("GENERAL"))).get("id"));
                postCommandOk(runtime, "merchant.review", adminToken, Map.of(
                        "merchantId", merchantId,
                        "approve", true,
                        "reason", "回归测试",
                        "payeeRef", "PAYEE-388-001",
                        "sellerType", "SELF_OPERATED"));
                postCommandOk(runtime, "category.save", adminToken, Map.of(
                        "code", "GENERAL",
                        "name", "日用百货",
                        "parentCode", "",
                        "scenes", List.of("CLEARANCE", "WHOLESALE"),
                        "sortOrder", 1,
                        "enabled", true));
                String supplierId = str(postCommandOk(runtime, "supplier.create", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "name", "华东代发供应商",
                        "contactName", "王经理",
                        "contactPhone", "13800138388",
                        "note", "")).get("id"));
                String productImgId = uploadEvidence(runtime, merchantToken, "PRODUCT", "image/png", SAMPLE_PNG);

                String warehouseListingId = createApprovedWholesaleListing(
                        runtime, merchantToken, adminToken, merchantId, productImgId,
                        "SKU-WH-388", "COMPANY_WAREHOUSE", null);
                String dropshipListingId = createApprovedWholesaleListing(
                        runtime, merchantToken, adminToken, merchantId, productImgId,
                        "SKU-DS-388", "SUPPLIER_DROPSHIP", supplierId);

                // 2 笔公司仓待发货 ACTIVE 订单 + 1 笔纯代发 ACTIVE 订单
                placeAndPayWholesaleOrder(
                        runtime, buyerToken, adminToken,
                        List.of(Map.of("listingId", warehouseListingId, "quantity", 2)), 20000L, "PAYEE-388-001");
                placeAndPayWholesaleOrder(
                        runtime, buyerToken, adminToken,
                        List.of(Map.of("listingId", warehouseListingId, "quantity", 1)), 10000L, "PAYEE-388-001");
                placeAndPayWholesaleOrder(
                        runtime, buyerToken, adminToken,
                        List.of(Map.of("listingId", dropshipListingId, "quantity", 2)), 20000L, "PAYEE-388-001");

                // 1 笔混合履约订单：公司仓行全额发完，仅代发行未发（订单仍为 ACTIVE，不得计入 pendingShipments）
                Map<String, Object> mixedOrder = placeAndPayWholesaleOrder(
                        runtime, buyerToken, adminToken,
                        List.of(
                                Map.of("listingId", warehouseListingId, "quantity", 1),
                                Map.of("listingId", dropshipListingId, "quantity", 1)),
                        20000L,
                        "PAYEE-388-001");
                postCommandOk(runtime, "shipment.create", merchantToken, Map.of(
                        "orderId", str(mixedOrder.get("id")),
                        "quantities", Map.of(warehouseListingId, 1),
                        "carrier", "圆通速递",
                        "trackingNo", "YT388000001"));

                Map<String, Object> merchantDash = getOk(
                        runtime, "/api/dashboard?scope=merchant&merchantId=" + merchantId, merchantToken);
                assertEquals(2L, ((Number) merchantDash.get("pendingShipments")).longValue());

                Instant now = Instant.now();
                Instant start = now.minusSeconds(3600);
                ReadRepository.TradeDashboardSummary merchantSummary = uow.readOnly(
                        tx -> tx.summarizeTradeDashboard(merchantId, start, now, false, true, false)).orElseThrow();
                assertEquals(2L, merchantSummary.pendingShipments());
                ReadRepository.TradeDashboardSummary platformSummary = uow.readOnly(
                        tx -> tx.summarizeTradeDashboard(null, start, now, false, true, false)).orElseThrow();
                assertEquals(2L, platformSummary.pendingShipments());
            }
        }
    }

    private static String createApprovedWholesaleListing(
            RuntimeWiring runtime,
            String merchantToken,
            String adminToken,
            String merchantId,
            String productImgId,
            String skuCode,
            String fulfillmentMode,
            String supplierId) {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("merchantId", merchantId);
        payload.put("spuId", "SPU-" + skuCode);
        payload.put("skuCode", skuCode);
        payload.put("title", "测试商品-" + skuCode);
        payload.put("category", "GENERAL");
        payload.put("unit", "件");
        payload.put("minOrderQty", 1);
        payload.put("purchaseStep", 1);
        payload.put("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 10000)));
        payload.put("stock", 50);
        payload.put("deliveryMethods", List.of("SHIP"));
        payload.put("deliveryFeeCents", 0);
        payload.put("images", List.of(productImgId));
        payload.put("specs", Map.of("规格", "标准"));
        payload.put("description", "Issue #388 回归测试商品");
        payload.put("fulfillmentMode", fulfillmentMode);
        if (supplierId != null) {
            payload.put("supplierId", supplierId);
            payload.put("supplierSkuCode", "SUP-" + skuCode);
            payload.put("supplierCostCents", 6000);
        }
        String listingId = str(postCommandOk(runtime, "wholesale.create", merchantToken, payload).get("id"));
        postCommandOk(runtime, "listing.review", adminToken, Map.of(
                "listingId", listingId,
                "approve", true,
                "reason", "回归测试上架",
                "expectedContentVersion", 0));
        return listingId;
    }

    private static Map<String, Object> placeAndPayWholesaleOrder(
            RuntimeWiring runtime,
            String buyerToken,
            String adminToken,
            List<Map<String, Object>> selections,
            long amountCents,
            String payeeRef) {
        Map<String, Object> preview = postCommandOk(runtime, "checkout.preview", buyerToken, Map.of(
                "fromCart", false,
                "selections", selections,
                "delivery", Map.of(
                        "method", "SHIP",
                        "receiver", "测试买家",
                        "phone", "13900139388",
                        "address", "杭州市西湖区文三路388号")));
        Map<String, Object> order = postCommandOk(runtime, "order.place", buyerToken, Map.of(
                "fromCart", false,
                "selections", selections,
                "delivery", Map.of(
                        "method", "SHIP",
                        "receiver", "测试买家",
                        "phone", "13900139388",
                        "address", "杭州市西湖区文三路388号"),
                "expectedTotalCents", ((Number) preview.get("totalCents")).longValue()));
        String paymentId = str(postCommandOk(runtime, "payment.create", buyerToken, Map.of(
                "orderId", str(order.get("id")),
                "channel", "TEST")).get("id"));
        postCommandOk(runtime, "payment.testConfirm", adminToken, Map.of(
                "paymentId", paymentId,
                "amountCents", amountCents,
                "payeeRef", payeeRef,
                "providerTradeNo", "TEST-388-" + UUID.randomUUID()));
        return order;
    }

    private static void assertPendingShipmentsExplainPlans(MyBatisExplainGate.ExplainReport explainReport) {
        String prefix = DashboardQueryMapper.class.getName() + ".";
        assertPendingShipmentPlan(
                explainReport.requireStatement(prefix + "countPendingShipmentsPlatform"),
                "ix_trade_order_state_freight_held");
        assertPendingShipmentPlan(
                explainReport.requireStatement(prefix + "countPendingShipmentsByMerchant"),
                "ix_trade_order_merchant_state_freight_held");
    }

    private static void assertPendingShipmentPlan(
            MyBatisExplainGate.StatementExplainResult result,
            String expectedOrderKey) {
        List<MyBatisExplainGate.TableAccessPlan> plans = result.tablePlans();
        assertEquals(3, plans.size(), result.statementId() + " EXPLAIN 应包含 o/l/l2 三个表访问节点: " + result.rawJson());
        MyBatisExplainGate.TableAccessPlan orderPlan = plans.get(0);
        assertEquals("o", orderPlan.tableName());
        assertEquals("ref", orderPlan.accessType().toLowerCase(Locale.ROOT));
        assertEquals(expectedOrderKey, orderPlan.key());
        MyBatisExplainGate.TableAccessPlan linePlan = plans.get(1);
        assertEquals("l", linePlan.tableName());
        assertEquals("ref", linePlan.accessType().toLowerCase(Locale.ROOT));
        assertEquals("ix_order_line_pending_ship", linePlan.key());
        MyBatisExplainGate.TableAccessPlan heldSubqueryPlan = plans.get(2);
        assertEquals("l2", heldSubqueryPlan.tableName());
        assertEquals("ref", heldSubqueryPlan.accessType().toLowerCase(Locale.ROOT));
        assertEquals("ix_order_line_pending_ship", heldSubqueryPlan.key());
        assertTrue(heldSubqueryPlan.usingIndex(), result.statementId() + " l2 子查询应保持覆盖索引");
    }

    private static int rotateAllBatches(RuntimeWiring runtime) {
        int totalRotated = 0;
        for (int round = 0; round < 20; round++) {
            int rotated = runtime.reencryptSensitiveAggregates(200);
            totalRotated += rotated;
            if (rotated == 0) {
                break;
            }
        }
        return totalRotated;
    }

    private static void setRowUpdatedAt(HikariDataSource pool, String table, String id, Timestamp timestamp)
            throws SQLException {
        try (Connection conn = pool.getConnection();
                PreparedStatement ps = conn
                        .prepareStatement("UPDATE `" + table + "` SET updated_at = ? WHERE id = ?")) {
            ps.setTimestamp(1, timestamp);
            ps.setString(2, id);
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static String readRowStringColumn(HikariDataSource pool, String table, String id, String column)
            throws SQLException {
        try (Connection conn = pool.getConnection();
                PreparedStatement ps = conn.prepareStatement(
                        "SELECT `" + column + "` FROM `" + table + "` WHERE id = ?")) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                return rs.getString(1);
            }
        }
    }

    private static Timestamp readRowUpdatedAt(HikariDataSource pool, String table, String id) throws SQLException {
        try (Connection conn = pool.getConnection();
                PreparedStatement ps = conn.prepareStatement("SELECT updated_at FROM `" + table + "` WHERE id = ?")) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                return rs.getTimestamp(1);
            }
        }
    }

    private static void verifyUnitOfWorkContracts(
            MyBatisRelationalUnitOfWork uow, String pickupPointId, String merchantId) {
        // 1) 乐观锁版本号冲突与非法版本号拦截
        PickupPoint current = uow.readOnly(tx -> tx.get(PickupPoint.class, pickupPointId));
        PickupPoint v1 = current.update(
                current.name(), current.address(), current.contactPhone(),
                "09:00-19:00", current.enabled(), Instant.now());
        uow.transact(tx -> {
            tx.save(v1, current.version());
            return null;
        });
        BusinessException versionConflict = assertThrows(BusinessException.class, () -> uow.transact(tx -> {
            PickupPoint staleUpdate = current.update(
                    current.name(), current.address(), current.contactPhone(),
                    "08:00-20:00", current.enabled(), Instant.now());
            tx.save(staleUpdate, current.version());
            return null;
        }));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), versionConflict.code());

        BusinessException invalidVersion = assertThrows(BusinessException.class, () -> uow.transact(tx -> {
            tx.save(current, current.version());
            return null;
        }));
        assertEquals(PersistenceErrorCode.INVALID_AGGREGATE_VERSION.code(), invalidVersion.code());

        // 2) queryNewestPage 复合游标分页闭环
        ReadRepository.NewestPage<TradeOrder> page1 = uow.readOnly(tx -> tx.queryNewestPage(
                TradeOrder.class, new Repository.Query(null, merchantId, null, null, 1)));
        assertEquals(1, page1.entries().size());
        assertNotNull(page1.nextCursor());
        ReadRepository.NewestPage<TradeOrder> page2 = uow.readOnly(tx -> tx.queryNewestPage(
                TradeOrder.class, new Repository.Query(null, merchantId, null, page1.nextCursor(), 1)));
        assertEquals(1, page2.entries().size());
        assertFalse(page1.entries().get(0).item().id().equals(page2.entries().get(0).item().id()));

        // 4) PR-8 批量水合保序、空集 0 SQL 与 order_id 索引下推闭环校验
        String firstOrderId = page1.entries().get(0).item().id();
        String secondOrderId = page2.entries().get(0).item().id();
        List<String> requestedOrderIds = List.of(secondOrderId, "nonexistent_order_probe", firstOrderId, secondOrderId);
        Map<String, TradeOrder> batchLoaded = uow.readOnly(tx -> tx.findAll(TradeOrder.class, requestedOrderIds));
        assertEquals(List.of(secondOrderId, firstOrderId), List.copyOf(batchLoaded.keySet()),
                "findAll 必须严格保持输入 ID 顺序并去重忽略不存在记录");
        assertTrue(uow.readOnly(tx -> tx.findAll(TradeOrder.class, List.of())).isEmpty());

        ReadRepository.NewestPage<com.yifulu.market.domain.payment.model.aggregate.PaymentOrder> paymentsByOrder = uow
                .readOnly(tx -> tx.queryNewestPageByOrderId(
                        com.yifulu.market.domain.payment.model.aggregate.PaymentOrder.class,
                        firstOrderId,
                        new Repository.Query(null, merchantId, null, null, 20)).orElseThrow());
        assertFalse(paymentsByOrder.entries().isEmpty(), "按 orderId 下推支付单查询必须命中对应支付记录");
        assertTrue(paymentsByOrder.items().stream().allMatch(p -> firstOrderId.equals(p.orderId())));
        assertTrue(uow.readOnly(tx -> tx.queryNewestPageByOrderId(
                com.yifulu.market.domain.payment.model.aggregate.PaymentOrder.class,
                "order_does_not_exist",
                new Repository.Query(null, merchantId, null, null, 20)).orElseThrow()).entries().isEmpty());
        assertTrue(uow.readOnly(tx -> tx.countActionablePendingQuotes(merchantId, Instant.now())).isPresent());
    }

    private static void assertZeroLegacySnapshotTables(HikariDataSource pool) throws SQLException {
        Set<String> tables = new LinkedHashSet<>();
        try (Connection conn = pool.getConnection();
                Statement stmt = conn.createStatement();
                ResultSet rs = stmt.executeQuery("SHOW TABLES")) {
            while (rs.next()) {
                tables.add(rs.getString(1).toLowerCase(Locale.ROOT));
            }
        }
        assertFalse(tables.contains("aggregate_snapshot"), "mysql-v2 库内严禁存在 aggregate_snapshot 表");
        assertFalse(tables.contains("catalog_projection"), "mysql-v2 库内严禁存在 catalog_projection 表");
        assertFalse(tables.contains("dashboard_order_fact"), "mysql-v2 库内严禁存在 dashboard_order_fact 表");
        assertFalse(tables.contains("dashboard_payment_fact"), "mysql-v2 库内严禁存在 dashboard_payment_fact 表");
        assertFalse(tables.contains("dashboard_refund_fact"), "mysql-v2 库内严禁存在 dashboard_refund_fact 表");
        assertTrue(tables.contains("user_account"));
        assertTrue(tables.contains("user_role"));
        assertTrue(tables.contains("trade_order"));
        assertFalse(tables.contains("unique_claim"), "V1 透明基线严禁存在 unique_claim 表");
        assertFalse(tables.contains("outbox_event"), "V1 透明基线严禁存在 outbox_event 表");
        assertFalse(tables.contains("role_definition"), "V1 透明基线严禁存在 role_definition 表");
        assertFalse(tables.contains("role_binding"), "V1 透明基线严禁存在 role_binding 表");
        assertFalse(tables.contains("permission_revision"), "V1 透明基线严禁存在 permission_revision 表");
        assertFalse(tables.contains("checkout_quote"), "V1 透明基线严禁存在 checkout_quote 表");
        assertFalse(tables.contains("listing"), "V1 透明基线严禁存在 listing 表");
        assertTrue(tables.contains("buyer_address"));
        assertTrue(tables.contains("buyer_favorite"));
        assertEquals(45, tables.size(), "V9 透明基线应精确包含 44 张业务表 + 1 张 flyway_schema_history，实际=" + tables.size());
    }

    private static void analyzeCutoverTables(HikariDataSource pool) throws SQLException {
        List<String> tables = List.of(
                "user_account", "user_role", "merchant", "pickup_point", "inventory_item",
                "clearance_lot", "wholesale_offer", "trade_order", "trade_order_line",
                "payment_order", "refund_order", "scheduler_lease");
        try (Connection conn = pool.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE `" + table + "`");
            }
        }
    }

    private static Map<String, String> buildBaseEnv(
            String jdbcUrl, String user, String password, Path dataDir, String piiKeys, String activeKeyId) {
        var env = new LinkedHashMap<String, String>();
        env.put("LIVE_MODE", "false");
        env.put("STORE_BACKEND", "mysql-v2");
        env.put("JDBC_URL", jdbcUrl);
        env.put("DB_USER", user);
        env.put("DB_PASSWORD", password);
        env.put("DATA_DIR", dataDir.toString());
        env.put("PICKUP_SECRET", PICKUP_SECRET);
        env.put("PII_KEYS", piiKeys);
        env.put("PII_ACTIVE_KEY_ID", activeKeyId);
        env.put("PII_BLIND_INDEX_KEY", HMAC_KEY_HEX);
        env.put("TEST_PAYMENTS_ENABLED", "true");
        env.put("BANK_TRANSFER_ENABLED", "true");
        env.put("BOOTSTRAP_ADMIN_LOGIN", ADMIN_LOGIN);
        env.put("BOOTSTRAP_ADMIN_PASSWORD", ADMIN_PASSWORD);
        return env;
    }

    private static String login(RuntimeWiring runtime, String loginName, String password) {
        Map<String, Object> body = postJsonOk(runtime, "/api/auth/login", null, null,
                Map.of("login", loginName, "password", password));
        return str(body.get("token"));
    }

    private static String register(RuntimeWiring runtime, String loginName, String password) {
        Map<String, Object> body = postJsonOk(runtime, "/api/auth/register", null, null,
                Map.of("login", loginName, "password", password));
        return str(body.get("token"));
    }

    private static String uploadEvidence(
            RuntimeWiring runtime, String token, String purpose, String mediaType, byte[] rawBytes) {
        Map<String, Object> data = postCommandOk(runtime, "evidence.upload", token, Map.of(
                "purpose", purpose,
                "mediaType", mediaType,
                "base64", Base64.getEncoder().encodeToString(rawBytes)));
        return str(data.get("id"));
    }

    private static Map<String, Object> postCommandOk(
            RuntimeWiring runtime, String command, String token, Map<String, Object> payload) {
        return postJsonOk(runtime, "/api/commands/" + command, token, "idem-" + UUID.randomUUID(), payload);
    }

    private static Map<String, Object> postJsonOk(
            RuntimeWiring runtime, String path, String token, String idempotencyKey, Map<String, Object> payload) {
        var headers = new LinkedHashMap<String, String>();
        headers.put("content-type", "application/json");
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        if (idempotencyKey != null) {
            headers.put("idempotency-key", idempotencyKey);
        }
        var response = MockMvcApiDriver.forRuntime(runtime)
                .send("POST", path, Map.of(), headers, CODEC.encode(payload), "127.0.0.1");
        String text = response.bodyText();
        assertEquals(200, response.status(), "POST " + path + " 应返回 200，实际=" + text);
        return asMap(asMap(CODEC.parse(text)).get("data"));
    }

    private static Map<String, Object> getOk(RuntimeWiring runtime, String rawPath, String token) {
        var headers = new LinkedHashMap<String, String>();
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        var response = MockMvcApiDriver.forRuntime(runtime)
                .send("GET", rawPath, Map.of(), headers, "", "127.0.0.1");
        String text = response.bodyText();
        assertEquals(200, response.status(), "GET " + rawPath + " 应返回 200，实际=" + text);
        return asMap(asMap(CODEC.parse(text)).get("data"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        assertNotNull(value);
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> asList(Object value) {
        assertNotNull(value);
        return (List<Object>) value;
    }

    private static String str(Object value) {
        return value == null ? null : value.toString();
    }

    private record MysqlTarget(
            String adminJdbcUrl, String prefixUrl, String querySuffix, String user, String password) {}

    private static MysqlTarget resolveMysqlTarget() {
        String rawUrl = System.getenv("MYSQL_TEST_URL");
        if (rawUrl == null || rawUrl.isBlank()) {
            rawUrl = "jdbc:mysql://127.0.0.1:3306/?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        }
        Matcher matcher = JDBC_BASE_PATTERN.matcher(rawUrl);
        assertTrue(matcher.matches(), "非法 MySQL JDBC URL: " + rawUrl);
        String prefix = matcher.group(1);
        String querySuffix = matcher.group(3) == null
                ? "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
                : matcher.group(3);
        String user = System.getenv("MYSQL_TEST_USER");
        if (user == null || user.isBlank()) {
            user = "root";
        }
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (password == null) {
            password = System.getenv("MYSQL_PWD");
        }
        if (password == null) {
            throw new IllegalStateException("请通过环境变量 MYSQL_TEST_PASSWORD 或 MYSQL_PWD 传入本机 MySQL 密码");
        }
        return new MysqlTarget(prefix + querySuffix, prefix, querySuffix, user, password);
    }

    private static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(4);
        config.setMinimumIdle(1);
        return new HikariDataSource(config);
    }

    private static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }
}
