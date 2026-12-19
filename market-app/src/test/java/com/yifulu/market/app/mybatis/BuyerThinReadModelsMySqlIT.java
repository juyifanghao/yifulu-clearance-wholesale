package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.domain.shared.UnitOfWork.PiiEncryptionStatus;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisRelationalUnitOfWork;
import com.yifulu.market.verification.MockMvcApiDriver;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Cut-2 买家薄读模型 + 云端地址簿/收藏 + 首屏统计 + 单页批量富化真实 MySQL 8.0 / MockMvc 集成测试。
 */
class BuyerThinReadModelsMySqlIT {
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String TEMP_DB_PREFIX = "yifulu_cut2_buyer_";
    private static final String KEY_1_HEX = "11223344556677889900aabbccddeeff00112233445566778899aabbccddeeff";
    private static final String KEY_2_HEX = "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";
    private static final String HMAC_KEY_HEX = "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a1234567890abcdef1234567890abcdef";
    private static final String PICKUP_SECRET = "cut2-buyer-thin-read-models-secret-0123456789abcdef";
    private static final String ADMIN_LOGIN = "cut2_admin";
    private static final String ADMIN_PASSWORD = "Cut2Admin!2026";
    private static final byte[] SAMPLE_PNG = new byte[]{
            (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x02, 0x00, 0x00, 0x00, (byte) 0x90, 0x77, 0x53, (byte) 0xDE
    };
    private static final StrictJacksonJsonCodec CODEC = new StrictJacksonJsonCodec();
    private static final DiagnosticLogPort SILENT_LOG = new DiagnosticLogPort() {
        @Override
        public void info(String event, Map<String, Object> fields) {
        }

        @Override
        public void warn(String event, Map<String, Object> fields) {
            System.err.println("[WARN] " + event + " " + fields);
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable error) {
            System.err.println("[WARN] " + event + " " + fields + (error == null ? "" : " " + error));
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable error) {
            System.err.println("[ERROR] " + event + " " + fields + (error == null ? "" : " " + error));
        }
    };

    @TempDir
    Path tempDir;

    @Test
    void buyerAddressesFavoritesCheckoutContextDashboardAndEnrichedQueriesOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                target.prefixUrl() + tempDb + target.querySuffix());

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try {
                runSuite(tempJdbcUrl, target.user(), target.password());
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private void runSuite(String jdbcUrl, String user, String password) throws Exception {
        Path dataDir = Files.createDirectories(tempDir.resolve("cut2-data"));
        Map<String, String> envK1 = buildBaseEnv(jdbcUrl, user, password, dataDir, "k1:" + KEY_1_HEX, "k1");

        String addr1Id;
        try (HikariDataSource pool = createPool(jdbcUrl, user, password)) {
            MigrateResult migrated = MarketFlywayMigrator.migrateIfEnabled(pool, envK1, SILENT_LOG);
            assertNotNull(migrated);
            assertEquals(8, migrated.migrationsExecuted);
            assertEquals("8", migrated.targetSchemaVersion);

            MyBatisRelationalUnitOfWork uow = RelationalEngineFactory.createUnitOfWork(pool, envK1);
            try (RuntimeWiring rt = new RuntimeWiring(envK1, pool, null, SILENT_LOG, uow, null)) {
                String adminToken = login(rt, ADMIN_LOGIN, ADMIN_PASSWORD);
                String merchantToken = register(rt, "cut2_merchant", "Merchant!2026");
                String buyerToken = register(rt, "cut2_buyer", "Buyer!2026");

                // 1) 云端收货地址簿：首条自动默认、密文落盘、默认切换、12条上限、删默认自动晋升最新一条
                Map<String, Object> a1 = postCommandOk(rt, "buyer.addressSave", buyerToken, Map.of(
                        "receiver", "张三",
                        "phone", "13800138001",
                        "address", "浙江省杭州市余杭区文一西路1号"));
                addr1Id = str(a1.get("id"));
                assertEquals(true, a1.get("isDefault"));

                String rawPhoneEnc = readRawPhoneEnc(pool, addr1Id);
                assertTrue(rawPhoneEnc.startsWith("v1:k1:"), "buyer_address.phone_enc 必须使用 v1:k1: 密文格式");
                assertFalse(rawPhoneEnc.contains("13800138001"), "严禁明文存手机号");

                Map<String, Object> a2 = postCommandOk(rt, "buyer.addressSave", buyerToken, Map.of(
                        "receiver", "李四",
                        "phone", "13800138002",
                        "address", "上海市浦东新区张江路2号",
                        "isDefault", true));
                String addr2Id = str(a2.get("id"));
                assertEquals(true, a2.get("isDefault"));

                List<Object> listAfterA2 = getDataListOk(rt, "/api/buyer/addresses", buyerToken);
                assertEquals(2, listAfterA2.size());
                assertEquals(addr2Id, str(asMap(listAfterA2.get(0)).get("id")));
                assertEquals(false, asMap(listAfterA2.get(1)).get("isDefault"));

                for (int i = 3; i <= 12; i++) {
                    postCommandOk(rt, "buyer.addressSave", buyerToken, Map.of(
                            "receiver", "收货人" + i,
                            "phone", "138001380" + String.format("%02d", i),
                            "address", "测试地址第" + i + "号"));
                }
                var overLimit = postCommandRaw(rt, "buyer.addressSave", buyerToken, Map.of(
                        "receiver", "超限用户",
                        "phone", "13800138099",
                        "address", "第13条地址"));
                assertEquals(422, overLimit.status());
                assertEquals("BUYER_ADDRESS_LIMIT_EXCEEDED", overLimit.code(CODEC));

                Map<String, Object> delDefault = postCommandOk(rt, "buyer.addressDelete", buyerToken, Map.of(
                        "id", addr2Id));
                assertEquals(true, delDefault.get("deleted"));
                assertNotNull(delDefault.get("promotedDefaultId"), "删除默认地址后必须自动晋升最新剩余地址");

                // 2) 准备商家、店铺、两类自提网点（普通/支持重货）与批发+清仓商品
                String qualEv = uploadEvidence(rt, merchantToken, "QUALIFICATION", "image/png", SAMPLE_PNG);
                Map<String, Object> mRes = postCommandOk(rt, "merchant.apply", merchantToken, Map.of(
                        "legalName", "易富路第二刀测试公司",
                        "qualificationRef", qualEv,
                        "categories", List.of("GENERAL", "EQUIPMENT")));
                String merchantId = str(mRes.get("id"));
                postCommandOk(rt, "merchant.review", adminToken, Map.of(
                        "merchantId", merchantId,
                        "approve", true,
                        "reason", "ok",
                        "payeeRef", "PAYEE-CUT2-01",
                        "sellerType", "SELF_OPERATED"));
                postCommandOk(rt, "merchant.storefront", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "shopName", "易富路极速仓",
                        "logoRef", "",
                        "intro", "测试店铺",
                        "servicePhone", "13800138000",
                        "pickupAddress", "杭州市仓前1号"));
                postCommandOk(rt, "merchant.pickupPointCreate", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "name", "普通轻货点1号",
                        "address", "杭州市轻货路1号",
                        "contactPhone", "13800138101",
                        "businessHours", "09:00-18:00",
                        "supportsHeavyClearance", false));
                Map<String, Object> heavyPoint = postCommandOk(rt, "merchant.pickupPointCreate", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "name", "重货吊装仓2号",
                        "address", "杭州市重货路2号",
                        "contactPhone", "13800138102",
                        "businessHours", "08:00-20:00",
                        "supportsHeavyClearance", true));
                String heavyPointId = str(heavyPoint.get("id"));
                postCommandOk(rt, "category.save", adminToken, Map.of(
                        "code", "GENERAL", "name", "日用", "parentCode", "",
                        "scenes", List.of("CLEARANCE", "WHOLESALE"), "sortOrder", 1, "enabled", true));
                String imgEv = uploadEvidence(rt, merchantToken, "PRODUCT", "image/png", SAMPLE_PNG);

                Map<String, Object> wsShipOnly = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C2-1"),
                        Map.entry("skuCode", "SKU-C2-1"), Map.entry("title", "仅快递批发品"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 1), Map.entry("purchaseStep", 1),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 5000))),
                        Map.entry("stock", 50), Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 800), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String wsShipId = str(wsShipOnly.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", wsShipId, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                Map<String, Object> wsPickupOnly = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C2-2"),
                        Map.entry("skuCode", "SKU-C2-2"), Map.entry("title", "仅自提批发品"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 1), Map.entry("purchaseStep", 1),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 6000))),
                        Map.entry("stock", 50), Map.entry("deliveryMethods", List.of("PICKUP")),
                        Map.entry("deliveryFeeCents", 0), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String wsPickupId = str(wsPickupOnly.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", wsPickupId, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                Map<String, Object> heavyLot = postCommandOk(rt, "clearance.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("title", "整批重货清仓设备"),
                        Map.entry("category", "GENERAL"), Map.entry("saleMode", "TAKE_ALL"),
                        Map.entry("assets",
                                List.of(Map.of("assetRef", "H-1", "name", "注塑机", "quantity", 1, "unit", "台"))),
                        Map.entry("priceCents", 90000), Map.entry("negotiable", false),
                        Map.entry("disclosure", Map.of(
                                "condition", "USED_EQUIPMENT", "defects", "轻微油污", "manufactureYear", 2023,
                                "publicLocation", "杭州", "handoverTerms", "自提吊装", "afterSalesTerms", "现场验货",
                                "policyVersion", "v1", "ownershipDeclaration", "合法自有",
                                "images", List.of(imgEv))),
                        Map.entry("deliveryMethods", List.of("PICKUP")),
                        Map.entry("deliveryFeeCents", 0),
                        Map.entry("expiresAt", Instant.now().plusSeconds(86400 * 7).toString()),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String heavyLotId = str(heavyLot.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", heavyLotId, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                // 3) 收藏切换：仅允许新增公开可见商品；先收藏已上架商品 -> listing.suspend 下架 -> 一键清理失效收藏
                Map<String, Object> wsStaleFav = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C2-STALE"),
                        Map.entry("skuCode", "SKU-C2-STALE"), Map.entry("title", "私密待下架商品标题"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 1), Map.entry("purchaseStep", 1),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 7777))),
                        Map.entry("stock", 20), Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 500), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "private-desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String wsStaleFavId = str(wsStaleFav.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", wsStaleFavId, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                Map<String, Object> draftLot = postCommandOk(rt, "clearance.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("title", "私密未上架清仓标题"),
                        Map.entry("category", "GENERAL"), Map.entry("saleMode", "PIECE"),
                        Map.entry("assets",
                                List.of(Map.of("assetRef", "D-1", "name", "电机", "quantity", 2, "unit", "台"))),
                        Map.entry("priceCents", 8888), Map.entry("negotiable", false),
                        Map.entry("disclosure", Map.of(
                                "condition", "USED_EQUIPMENT", "defects", "私密内部瑕疵不可外泄", "manufactureYear", 2022,
                                "publicLocation", "杭州", "handoverTerms", "自提", "afterSalesTerms", "现场验货",
                                "policyVersion", "v1", "ownershipDeclaration", "合法自有",
                                "images", List.of(imgEv))),
                        Map.entry("deliveryMethods", List.of("PICKUP")),
                        Map.entry("deliveryFeeCents", 0),
                        Map.entry("expiresAt", Instant.now().plusSeconds(86400 * 7).toString()),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String draftLotId = str(draftLot.get("id"));

                Map<String, Object> favOn = postCommandOk(rt, "buyer.favoriteToggle", buyerToken, Map.of(
                        "listingId", wsShipId));
                assertEquals(true, favOn.get("favorited"));
                Map<String, Object> favStaleOn = postCommandOk(rt, "buyer.favoriteToggle", buyerToken, Map.of(
                        "listingId", wsStaleFavId));
                assertEquals(true, favStaleOn.get("favorited"));
                var missingFavRes = postCommandRaw(rt, "buyer.favoriteToggle", buyerToken, Map.of(
                        "listingId", "lst_missing_stale"));
                assertEquals(404, missingFavRes.status(), "新增收藏不存在或未公开商品必须被拒绝");
                var draftFavRes = postCommandRaw(rt, "buyer.favoriteToggle", buyerToken, Map.of(
                        "listingId", draftLotId));
                assertEquals(404, draftFavRes.status(), "新增收藏未上架商品必须被拒绝");

                postCommandOk(rt, "listing.suspend", merchantToken, Map.of(
                        "listingId", wsStaleFavId, "reason", "测试下架失效收藏"));
                Map<String, Object> favList = getOk(rt, "/api/buyer/favorites", buyerToken);
                assertEquals(2, asList(favList.get("items")).size());
                assertEquals(List.of(wsStaleFavId), asList(favList.get("staleListingIds")));
                Map<String, Object> cleared = postCommandOk(rt, "buyer.favoriteClearStale", buyerToken, Map.of());
                assertEquals(1, ((Number) cleared.get("removedCount")).intValue());
                assertEquals(1, ((Number) cleared.get("totalCount")).intValue());

                // 3.5) 结算上下文未公开商品脱敏隔离（严禁泄露私有标题、单价与瑕疵摘要）
                Map<String, Object> suspendedCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of("selections", List.of(Map.of("listingId", wsStaleFavId, "quantity", 1)),
                                "fromCart", false));
                Map<String, Object> suspendedLine = asMap(asList(suspendedCtx.get("lines")).get(0));
                assertEquals("商品已下架或暂不可售", suspendedLine.get("title"));
                assertEquals(0L, ((Number) suspendedLine.get("unitPriceCents")).longValue());
                assertEquals(0L, ((Number) suspendedLine.get("lineGoodsCents")).longValue());
                assertEquals("", suspendedLine.get("disclosureSummary"));
                assertEquals(false, suspendedLine.get("available"));
                assertEquals(false, suspendedCtx.get("allowShip"));
                assertEquals(false, suspendedCtx.get("allowPickup"));
                assertEquals(false, suspendedCtx.get("deliveryConflict"));
                assertEquals("商品已下架或暂不可售", suspendedCtx.get("blockedReason"));

                Map<String, Object> draftLotCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of("selections", List.of(Map.of("listingId", draftLotId, "quantity", 1)),
                                "fromCart", false));
                Map<String, Object> draftLotLine = asMap(asList(draftLotCtx.get("lines")).get(0));
                assertEquals("商品已下架或暂不可售", draftLotLine.get("title"));
                assertEquals(0L, ((Number) draftLotLine.get("unitPriceCents")).longValue());
                assertEquals(0L, ((Number) draftLotLine.get("lineGoodsCents")).longValue());
                assertEquals("", draftLotLine.get("disclosureSummary"));
                assertEquals(false, draftLotLine.get("available"));
                assertEquals(false, draftLotCtx.get("allowShip"));
                assertEquals(false, draftLotCtx.get("allowPickup"));
                assertEquals(false, draftLotCtx.get("deliveryConflict"));
                assertEquals("商品已下架或暂不可售", draftLotCtx.get("blockedReason"));

                // 3.6) 批发混批免单品起订量豁免 & 单品不满足起订量降级（不抛 HTTP 422）
                Map<String, Object> mixedPolicy = postCommandOk(rt, "wholesale.mixed", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "thresholdType", "QUANTITY",
                        "minimum", 2,
                        "waiveSkuMinimum", true,
                        "quantityUnit", "箱"));
                String mixedGroupId = str(mixedPolicy.get("id"));
                Map<String, Object> mix1 = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C2-MIX"),
                        Map.entry("skuCode", "SKU-C2-MIX-1"), Map.entry("title", "混批款A"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 5), Map.entry("purchaseStep", 1),
                        Map.entry("mixedGroupId", mixedGroupId),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 4000))),
                        Map.entry("stock", 50), Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 500), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String mix1Id = str(mix1.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", mix1Id, "approve", true, "reason", "ok", "expectedContentVersion", 0));
                Map<String, Object> mix2 = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C2-MIX"),
                        Map.entry("skuCode", "SKU-C2-MIX-2"), Map.entry("title", "混批款B"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 5), Map.entry("purchaseStep", 1),
                        Map.entry("mixedGroupId", mixedGroupId),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 4500))),
                        Map.entry("stock", 50), Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 500), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String mix2Id = str(mix2.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", mix2Id, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                Map<String, Object> mixedOkCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of("selections", List.of(
                                Map.of("listingId", mix1Id, "quantity", 1),
                                Map.of("listingId", mix2Id, "quantity", 1)),
                                "fromCart", true));
                assertEquals("", mixedOkCtx.get("blockedReason"));
                for (Object rawLine : asList(mixedOkCtx.get("lines"))) {
                    assertEquals(true, asMap(rawLine).get("available"), "混批豁免后 qty=1 应可用");
                }

                Map<String, Object> moqFailCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of("selections", List.of(Map.of("listingId", mix1Id, "quantity", 1)),
                                "fromCart", true));
                Map<String, Object> moqFailLine = asMap(asList(moqFailCtx.get("lines")).get(0));
                assertEquals(false, moqFailLine.get("available"), "不满足起订量应降级为 available=false");
                assertFalse(str(moqFailCtx.get("blockedReason")).isBlank(), "不满足起订量应给出 blockedReason");

                // 2 款各 1 箱但混批总门槛要求 5 箱时返回 200 且 blockedReason 非空（不抛 HTTP 422）
                Map<String, Object> highMixedPolicy = postCommandOk(rt, "wholesale.mixed", merchantToken, Map.of(
                        "merchantId", merchantId,
                        "thresholdType", "QUANTITY",
                        "minimum", 5,
                        "waiveSkuMinimum", true,
                        "quantityUnit", "箱"));
                String highMixedGroupId = str(highMixedPolicy.get("id"));
                Map<String, Object> hMix1 = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C4-HMIX"),
                        Map.entry("skuCode", "SKU-C4-HMIX-1"), Map.entry("title", "高门槛混批款A"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 5), Map.entry("purchaseStep", 1),
                        Map.entry("mixedGroupId", highMixedGroupId),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 4000))),
                        Map.entry("stock", 50), Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 500), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String hMix1Id = str(hMix1.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", hMix1Id, "approve", true, "reason", "ok", "expectedContentVersion", 0));
                Map<String, Object> hMix2 = postCommandOk(rt, "wholesale.create", merchantToken, Map.ofEntries(
                        Map.entry("merchantId", merchantId), Map.entry("spuId", "SPU-C4-HMIX"),
                        Map.entry("skuCode", "SKU-C4-HMIX-2"), Map.entry("title", "高门槛混批款B"),
                        Map.entry("category", "GENERAL"), Map.entry("unit", "箱"),
                        Map.entry("minOrderQty", 5), Map.entry("purchaseStep", 1),
                        Map.entry("mixedGroupId", highMixedGroupId),
                        Map.entry("tiers", List.of(Map.of("threshold", 1, "unitPriceCents", 4500))),
                        Map.entry("stock", 50), Map.entry("deliveryMethods", List.of("SHIP")),
                        Map.entry("deliveryFeeCents", 500), Map.entry("images", List.of(imgEv)),
                        Map.entry("specs", Map.of("规格", "箱")), Map.entry("description", "desc"),
                        Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String hMix2Id = str(hMix2.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", hMix2Id, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                Map<String, Object> highMixedFailCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of("selections", List.of(
                                Map.of("listingId", hMix1Id, "quantity", 1),
                                Map.of("listingId", hMix2Id, "quantity", 1)),
                                "fromCart", true));
                assertFalse(str(highMixedFailCtx.get("blockedReason")).isBlank(),
                        "2 款各 1 箱但混批总门槛要求 5 箱时应返回 200 且 blockedReason 非空");

                // 4) POST /api/buyer/checkout-context：重货自提白名单过滤 + 配送冲突 + savedAddresses + servicePhone/pickupAddress
                Map<String, Object> heavyCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null, Map.of(
                        "selections", List.of(Map.of("listingId", heavyLotId, "quantity", 1)),
                        "fromCart", false));
                assertEquals(true, heavyCtx.get("requiresDisclosureAck"));
                assertEquals(false, heavyCtx.get("allowShip"));
                assertEquals(true, heavyCtx.get("allowPickup"));
                assertEquals("13800138000", heavyCtx.get("servicePhone"));
                assertEquals("杭州市仓前1号", heavyCtx.get("pickupAddress"));
                List<Object> pts = asList(heavyCtx.get("availablePickupPoints"));
                assertEquals(1, pts.size(), "整批重货只能返回 supportsHeavyClearance=true 的自提点");
                assertEquals(heavyPointId, str(asMap(pts.get(0)).get("id")));
                assertEquals(11, asList(heavyCtx.get("savedAddresses")).size());

                // 4.1) 仅支持 PICKUP 的 TAKE_ALL 重货清仓，但商家只有普通自提点 -> allowPickup=false, deliveryConflict=false, blockedReason 非空
                String lightMerchantToken = register(rt, "cut4_light_merchant", "Cut4Light!2026");
                String lightQualEv = uploadEvidence(rt, lightMerchantToken, "QUALIFICATION", "image/png", SAMPLE_PNG);
                Map<String, Object> mLight = postCommandOk(rt, "merchant.apply", lightMerchantToken, Map.of(
                        "legalName", "轻货自提测试商家",
                        "qualificationRef", lightQualEv,
                        "categories", List.of("GENERAL")));
                String lightMerchantId = str(mLight.get("id"));
                postCommandOk(rt, "merchant.review", adminToken, Map.of(
                        "merchantId", lightMerchantId,
                        "approve", true,
                        "reason", "ok",
                        "payeeRef", "PAYEE-CUT4-LIGHT",
                        "sellerType", "SELF_OPERATED"));
                postCommandOk(rt, "merchant.storefront", lightMerchantToken, Map.of(
                        "merchantId", lightMerchantId,
                        "shopName", "轻货仓",
                        "logoRef", "",
                        "intro", "仅有普通自提点",
                        "servicePhone", "0571-88889999",
                        "pickupAddress", "杭州市余杭区轻货路9号"));
                postCommandOk(rt, "merchant.pickupPointCreate", lightMerchantToken, Map.of(
                        "merchantId", lightMerchantId,
                        "name", "仅轻货网点",
                        "address", "杭州市余杭区轻货路10号",
                        "contactPhone", "13800138201",
                        "businessHours", "09:00-18:00",
                        "supportsHeavyClearance", false));
                String lightImgEv = uploadEvidence(rt, lightMerchantToken, "PRODUCT", "image/png", SAMPLE_PNG);
                Map<String, Object> heavyNoPointLot = postCommandOk(rt, "clearance.create", lightMerchantToken,
                        Map.ofEntries(
                                Map.entry("merchantId", lightMerchantId), Map.entry("title", "无重货网点整批清仓"),
                                Map.entry("category", "GENERAL"), Map.entry("saleMode", "TAKE_ALL"),
                                Map.entry("assets", List.of(Map.of(
                                        "assetRef", "HL-1", "name", "大型冲床", "quantity", 1, "unit", "台"))),
                                Map.entry("priceCents", 120000), Map.entry("negotiable", false),
                                Map.entry("disclosure", Map.of(
                                        "condition", "USED_EQUIPMENT", "defects", "轻微磨损", "manufactureYear", 2022,
                                        "publicLocation", "杭州", "handoverTerms", "自提吊装", "afterSalesTerms", "现场验货",
                                        "policyVersion", "v1", "ownershipDeclaration", "合法自有",
                                        "images", List.of(lightImgEv))),
                                Map.entry("deliveryMethods", List.of("PICKUP")),
                                Map.entry("deliveryFeeCents", 0),
                                Map.entry("expiresAt", Instant.now().plusSeconds(86400 * 7).toString()),
                                Map.entry("fulfillmentMode", "COMPANY_WAREHOUSE")));
                String heavyNoPointLotId = str(heavyNoPointLot.get("id"));
                postCommandOk(rt, "listing.review", adminToken, Map.of(
                        "listingId", heavyNoPointLotId, "approve", true, "reason", "ok", "expectedContentVersion", 0));

                Map<String, Object> heavyNoPointCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of("selections", List.of(Map.of("listingId", heavyNoPointLotId, "quantity", 1)),
                                "fromCart", false));
                assertEquals(false, heavyNoPointCtx.get("allowShip"));
                assertEquals(false, heavyNoPointCtx.get("allowPickup"));
                assertEquals(false, heavyNoPointCtx.get("deliveryConflict"));
                assertEquals("该整批重货暂无支持的自提网点", heavyNoPointCtx.get("pickupUnavailableReason"));
                assertEquals("该整批重货暂无支持的自提网点", heavyNoPointCtx.get("blockedReason"));
                assertEquals("0571-88889999", heavyNoPointCtx.get("servicePhone"));
                assertEquals("杭州市余杭区轻货路9号", heavyNoPointCtx.get("pickupAddress"));

                Map<String, Object> conflictCtx = postJsonOk(rt, "/api/buyer/checkout-context", buyerToken, null,
                        Map.of(
                                "selections", List.of(
                                        Map.of("listingId", wsShipId, "quantity", 1),
                                        Map.of("listingId", wsPickupId, "quantity", 1)),
                                "fromCart", false));
                assertEquals(true, conflictCtx.get("deliveryConflict"));

                // 5) 创建订单（待付快递单 + 已付待收快递单 + 已付待自提单）验证 dashboard & enrich=true 批量富化
                Map<String, Object> p1 = postCommandOk(rt, "checkout.preview", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", wsShipId, "quantity", 1)),
                        "delivery",
                        Map.of("method", "SHIP", "receiver", "张三", "phone", "13800138001", "address", "杭州")));
                Map<String, Object> ordShip = postCommandOk(rt, "order.place", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", wsShipId, "quantity", 1)),
                        "delivery", Map.of("method", "SHIP", "receiver", "张三", "phone", "13800138001", "address", "杭州"),
                        "expectedTotalCents", ((Number) p1.get("totalCents")).longValue()));
                String ordShipId = str(ordShip.get("id"));

                Map<String, Object> p2 = postCommandOk(rt, "checkout.preview", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", wsPickupId, "quantity", 1)),
                        "pickupPointId", heavyPointId,
                        "delivery",
                        Map.of("method", "PICKUP", "receiver", "张三", "phone", "13800138001", "address", "杭州")));
                Map<String, Object> ordPickup = postCommandOk(rt, "order.place", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", wsPickupId, "quantity", 1)),
                        "pickupPointId", heavyPointId,
                        "delivery",
                        Map.of("method", "PICKUP", "receiver", "张三", "phone", "13800138001", "address", "杭州"),
                        "expectedTotalCents", ((Number) p2.get("totalCents")).longValue()));
                String ordPickupId = str(ordPickup.get("id"));
                Map<String, Object> payPickup = postCommandOk(rt, "payment.create", buyerToken, Map.of(
                        "orderId", ordPickupId, "channel", "TEST"));
                postCommandOk(rt, "payment.testConfirm", adminToken, Map.of(
                        "paymentId", str(payPickup.get("id")),
                        "amountCents", ((Number) p2.get("totalCents")).longValue(),
                        "payeeRef", "PAYEE-CUT2-01",
                        "providerTradeNo", "TX-CUT2-PICKUP"));

                // 支付后、商家备货就绪前，pendingPickup 必须为 0（仅统计在途/待提货）
                Map<String, Object> dashBeforeReady = getOk(rt, "/api/dashboard?scope=buyer&window=all", buyerToken);
                assertEquals(1L, ((Number) dashBeforeReady.get("pendingPay")).longValue());
                assertEquals(0L, ((Number) dashBeforeReady.get("pendingReceive")).longValue());
                assertEquals(0L, ((Number) dashBeforeReady.get("pendingPickup")).longValue());
                assertEquals(0L, ((Number) dashBeforeReady.get("invoiceCount")).longValue());

                postCommandOk(rt, "shipment.create", merchantToken, Map.of(
                        "orderId", ordPickupId,
                        "quantities", Map.of(wsPickupId, 1),
                        "pickupLocation", "杭州市重货路2号",
                        "pickupExpiresAt", Instant.now().plusSeconds(86400 * 3).toString()));

                Map<String, Object> dash = getOk(rt, "/api/dashboard?scope=buyer&window=all", buyerToken);
                assertEquals(1L, ((Number) dash.get("pendingPay")).longValue());
                assertEquals(0L, ((Number) dash.get("pendingReceive")).longValue());
                assertEquals(1L, ((Number) dash.get("pendingPickup")).longValue());
                assertEquals(0L, ((Number) dash.get("invoiceCount")).longValue());

                // 5.1) 补齐银行水单（待付订单）与已开票申请（已完成快递订单）以锁死 enrich=true 完整契约
                Map<String, Object> bankPay = postCommandOk(rt, "payment.create", buyerToken, Map.of(
                        "orderId", ordShipId, "channel", "BANK"));
                String voucherEv = uploadEvidence(rt, buyerToken, "PAYMENT_VOUCHER", "image/png", SAMPLE_PNG);
                Map<String, Object> submittedVoucher = postCommandOk(rt, "payment.voucher", buyerToken, Map.of(
                        "paymentId", str(bankPay.get("id")),
                        "evidenceIds", List.of(voucherEv),
                        "payerNote", "cut5 test bank voucher"));

                Map<String, Object> p3 = postCommandOk(rt, "checkout.preview", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", wsShipId, "quantity", 1)),
                        "delivery",
                        Map.of("method", "SHIP", "receiver", "张三", "phone", "13800138001", "address", "杭州")));
                Map<String, Object> ordInvoice = postCommandOk(rt, "order.place", buyerToken, Map.of(
                        "fromCart", false,
                        "selections", List.of(Map.of("listingId", wsShipId, "quantity", 1)),
                        "delivery", Map.of("method", "SHIP", "receiver", "张三", "phone", "13800138001", "address", "杭州"),
                        "expectedTotalCents", ((Number) p3.get("totalCents")).longValue()));
                String ordInvoiceId = str(ordInvoice.get("id"));
                String invLineId = str(asMap(asList(ordInvoice.get("lines")).get(0)).get("lineId"));
                Map<String, Object> payInv = postCommandOk(rt, "payment.create", buyerToken, Map.of(
                        "orderId", ordInvoiceId, "channel", "TEST"));
                postCommandOk(rt, "payment.testConfirm", adminToken, Map.of(
                        "paymentId", str(payInv.get("id")),
                        "amountCents", ((Number) p3.get("totalCents")).longValue(),
                        "payeeRef", "PAYEE-CUT2-01",
                        "providerTradeNo", "TX-CUT5-INV"));
                Map<String, Object> shipInv = postCommandOk(rt, "shipment.create", merchantToken, Map.of(
                        "orderId", ordInvoiceId,
                        "quantities", Map.of(invLineId, 1),
                        "carrier", "顺丰速运",
                        "trackingNo", "SF-CUT5-001"));
                postCommandOk(rt, "shipment.receive", buyerToken, Map.of(
                        "shipmentId", str(shipInv.get("id")),
                        "cumulative", Map.of(invLineId, 1)));
                Map<String, Object> invProfile = postCommandOk(rt, "invoice.profileSave", buyerToken, Map.of(
                        "invoiceType", "NORMAL",
                        "buyerKind", "ENTERPRISE",
                        "title", "易富路第五刀测试公司",
                        "taxId", "91310115MA1K998855",
                        "email", "cut5@example.com"));
                Map<String, Object> invReq = postCommandOk(rt, "invoice.request", buyerToken, Map.of(
                        "orderId", ordInvoiceId,
                        "profileId", str(invProfile.get("id"))));
                String invReqId = str(invReq.get("id"));

                Map<String, Object> enrichedOrders = getOk(rt, "/api/query?scope=buyer&view=orders&enrich=true",
                        buyerToken);
                List<Object> orderItems = asList(enrichedOrders.get("items"));
                assertEquals(3, orderItems.size());
                Map<String, Object> sampleEnriched = asMap(orderItems.get(0));
                assertEquals("易富路极速仓", sampleEnriched.get("_shopName"));
                assertEquals("SELF_OPERATED", sampleEnriched.get("_sellerType"));
                assertNotNull(sampleEnriched.get("_taxPolicy"));
                assertNotNull(sampleEnriched.get("_lineImages"));
                assertNotNull(sampleEnriched.get("_allowedActions"));
                assertFalse(sampleEnriched.containsKey("_sourceOrder"), "内部 _sourceOrder 不得泄露至响应");

                Map<String, Object> shipEnriched = orderItems.stream()
                        .map(BuyerThinReadModelsMySqlIT::asMap)
                        .filter(o -> ordShipId.equals(str(o.get("id"))))
                        .findFirst()
                        .orElseThrow();
                assertEquals(str(bankPay.get("id")), str(asMap(shipEnriched.get("_latestPayment")).get("id")));
                assertEquals(str(submittedVoucher.get("id")), str(asMap(shipEnriched.get("_latestVoucher")).get("id")));

                Map<String, Object> pickupEnriched = orderItems.stream()
                        .map(BuyerThinReadModelsMySqlIT::asMap)
                        .filter(o -> ordPickupId.equals(str(o.get("id"))))
                        .findFirst()
                        .orElseThrow();
                assertEquals("SUCCEEDED", str(asMap(pickupEnriched.get("_latestPayment")).get("state")));
                List<Object> pickupShipments = asList(pickupEnriched.get("_shipments"));
                assertEquals(1, pickupShipments.size());
                Map<String, Object> pickupShip = asMap(pickupShipments.get(0));
                assertEquals(ordPickupId, str(pickupShip.get("orderId")));
                assertEquals(merchantId, str(pickupShip.get("merchantId")));
                assertEquals("COMPANY_WAREHOUSE", str(pickupShip.get("fulfillmentMode")));
                assertEquals(0, ((Number) pickupShip.get("trackingCorrectionCount")).intValue());
                assertEquals("", str(pickupShip.get("previousCarrier")));
                assertEquals("", str(pickupShip.get("previousTrackingNo")));
                assertEquals(1, ((Number) asMap(pickupShip.get("quantities")).get(wsPickupId)).intValue());
                assertTrue(asMap(pickupShip.get("received")).isEmpty());
                assertTrue(asMap(pickupShip.get("inTransitRefunded")).isEmpty());
                List<Object> pickupActions = asList(pickupEnriched.get("_allowedActions"));
                assertTrue(pickupActions.contains("VIEW_PICKUP_CODE"));
                assertTrue(pickupActions.contains("OPEN_AFTERSALES"));

                Map<String, Object> invoiceOrderEnriched = orderItems.stream()
                        .map(BuyerThinReadModelsMySqlIT::asMap)
                        .filter(o -> ordInvoiceId.equals(str(o.get("id"))))
                        .findFirst()
                        .orElseThrow();
                assertEquals("REQUESTED", str(invoiceOrderEnriched.get("_invoiceState")));
                Map<String, Object> latestInv = asMap(invoiceOrderEnriched.get("_latestInvoice"));
                assertEquals(invReqId, str(latestInv.get("id")));
                assertTrue(latestInv.containsKey("issuerMode"));
                assertTrue(latestInv.containsKey("redAmountVerificationRequired"));

                Map<String, Object> enrichedInvoices = getOk(rt, "/api/query?scope=buyer&view=invoices&enrich=true",
                        buyerToken);
                List<Object> invoiceItems = asList(enrichedInvoices.get("items"));
                assertEquals(1, invoiceItems.size());
                Map<String, Object> invRow = asMap(invoiceItems.get(0));
                assertEquals(invReqId, str(invRow.get("id")));
                assertEquals("易富路极速仓", invRow.get("_shopName"));
                assertEquals("SELF_OPERATED", invRow.get("_sellerType"));
                assertNotNull(invRow.get("_taxPolicy"));
                Map<String, Object> invOrder = asMap(invRow.get("_order"));
                assertEquals(ordInvoiceId, str(invOrder.get("id")));
                assertFalse(asMap(asList(invOrder.get("lines")).get(0)).containsKey("supplierCostCents"),
                        "发票 _order 必须经过 buyerOrder 脱敏投影");

                Map<String, Object> rawOrders = getOk(rt, "/api/query?scope=buyer&view=orders", buyerToken);
                Map<String, Object> sampleRaw = asMap(asList(rawOrders.get("items")).get(0));
                assertFalse(sampleRaw.containsKey("_shopName"), "enrich=false 必须保持原响应契约不变");
                assertFalse(sampleRaw.containsKey("_sellerType"), "enrich=false 必须保持原响应契约不变");
                assertFalse(sampleRaw.containsKey("_taxPolicy"), "enrich=false 必须保持原响应契约不变");
                assertFalse(sampleRaw.containsKey("_latestInvoice"), "enrich=false 必须保持原响应契约不变");
                assertFalse(sampleRaw.containsKey("_allowedActions"), "enrich=false 必须保持原响应契约不变");

                Map<String, Object> rawInvoices = getOk(rt, "/api/query?scope=buyer&view=invoices", buyerToken);
                Map<String, Object> sampleRawInv = asMap(asList(rawInvoices.get("items")).get(0));
                assertFalse(sampleRawInv.containsKey("_order"), "enrich=false 必须保持原响应契约不变");
                assertFalse(sampleRawInv.containsKey("_taxPolicy"), "enrich=false 必须保持原响应契约不变");
                assertFalse(sampleRawInv.containsKey("_sellerType"), "enrich=false 必须保持原响应契约不变");
            }
        }

        // 6) 在线 PII 密钥轮换验证（k1 -> k2，buyer_address.phone_enc 完整重加密且不改 updated_at）
        Timestamp historical = Timestamp.valueOf("2025-01-01 00:00:00.000");
        Map<String, String> envK2 = buildBaseEnv(
                jdbcUrl, user, password, dataDir, "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2");
        envK2.put("PII_ALLOW_PLAINTEXT_READ", "false");
        try (HikariDataSource pool2 = createPool(jdbcUrl, user, password)) {
            setRowUpdatedAt(pool2, "buyer_address", addr1Id, historical);
            MyBatisRelationalUnitOfWork uow2 = RelationalEngineFactory.createUnitOfWork(pool2, envK2);
            try (RuntimeWiring rt2 = new RuntimeWiring(envK2, pool2, null, SILENT_LOG, uow2, null)) {
                PiiEncryptionStatus before = rt2.piiEncryptionStatus();
                assertTrue(before.staleKeyCount() > 0L);
                int rotated = 0;
                while (true) {
                    int step = rt2.uow().reencryptSensitiveAggregates(50);
                    rotated += step;
                    if (step == 0) {
                        break;
                    }
                }
                assertTrue(rotated > 0);
                assertTrue(readRawPhoneEnc(pool2, addr1Id).startsWith("v1:k2:"));
                assertEquals(historical, readRowUpdatedAt(pool2, "buyer_address", addr1Id));
                assertEquals(0L, rt2.piiEncryptionStatus().staleKeyCount());
            }
        }
    }

    private static String readRawPhoneEnc(HikariDataSource pool, String addrId) throws Exception {
        try (Connection c = pool.getConnection();
                PreparedStatement ps = c.prepareStatement("SELECT phone_enc FROM buyer_address WHERE id = ?")) {
            ps.setString(1, addrId);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                return rs.getString(1);
            }
        }
    }

    private static void setRowUpdatedAt(HikariDataSource pool, String table, String id, Timestamp ts) throws Exception {
        try (Connection c = pool.getConnection();
                PreparedStatement ps = c.prepareStatement("UPDATE `" + table + "` SET updated_at = ? WHERE id = ?")) {
            ps.setTimestamp(1, ts);
            ps.setString(2, id);
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static Timestamp readRowUpdatedAt(HikariDataSource pool, String table, String id) throws Exception {
        try (Connection c = pool.getConnection();
                PreparedStatement ps = c.prepareStatement("SELECT updated_at FROM `" + table + "` WHERE id = ?")) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                return rs.getTimestamp(1);
            }
        }
    }

    private record MysqlTarget(String adminJdbcUrl, String prefixUrl, String querySuffix, String user,
            String password) {}

    private static MysqlTarget resolveMysqlTarget() {
        String rawUrl = System.getenv("MYSQL_TEST_URL");
        if (rawUrl == null || rawUrl.isBlank()) {
            rawUrl = "jdbc:mysql://127.0.0.1:3306/?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        }
        Matcher m = JDBC_BASE_PATTERN.matcher(rawUrl);
        if (!m.matches()) {
            throw new IllegalArgumentException("Invalid MYSQL_TEST_URL: " + rawUrl);
        }
        String prefix = m.group(1);
        String suffix = m.group(3) == null
                ? "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
                : m.group(3);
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
        return new MysqlTarget(prefix + suffix, prefix, suffix, user, password);
    }

    private static void recreateTempDatabase(Connection admin, String dbName) throws Exception {
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            st.execute("CREATE DATABASE `" + dbName + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (Exception ignored) {
        }
    }

    private static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(jdbcUrl);
        cfg.setUsername(user);
        cfg.setPassword(password);
        cfg.setMaximumPoolSize(4);
        cfg.setMinimumIdle(1);
        return new HikariDataSource(cfg);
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

    private static String login(RuntimeWiring rt, String loginName, String password) {
        return str(postJsonOk(rt, "/api/auth/login", null, null, Map.of("login", loginName, "password", password))
                .get("token"));
    }

    private static String register(RuntimeWiring rt, String loginName, String password) {
        return str(postJsonOk(rt, "/api/auth/register", null, null, Map.of("login", loginName, "password", password))
                .get("token"));
    }

    private static String uploadEvidence(RuntimeWiring rt, String token, String purpose, String mediaType, byte[] raw) {
        return str(postCommandOk(rt, "evidence.upload", token, Map.of(
                "purpose", purpose,
                "mediaType", mediaType,
                "base64", Base64.getEncoder().encodeToString(raw))).get("id"));
    }

    private static Map<String, Object> postCommandOk(
            RuntimeWiring rt, String cmd, String token, Map<String, Object> payload) {
        return postJsonOk(rt, "/api/commands/" + cmd, token, "idem-" + UUID.randomUUID(), payload);
    }

    private static MockMvcApiDriver.ApiResponse postCommandRaw(
            RuntimeWiring rt, String cmd, String token, Map<String, Object> payload) {
        return MockMvcApiDriver.forRuntime(rt).command(cmd, token, "idem-" + UUID.randomUUID(), CODEC.encode(payload));
    }

    private static Map<String, Object> postJsonOk(
            RuntimeWiring rt, String path, String token, String idemKey, Map<String, Object> payload) {
        var headers = new LinkedHashMap<String, String>();
        headers.put("content-type", "application/json");
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        if (idemKey != null) {
            headers.put("idempotency-key", idemKey);
        }
        var res = MockMvcApiDriver.forRuntime(rt)
                .send("POST", path, Map.of(), headers, CODEC.encode(payload), "127.0.0.1");
        assertEquals(200, res.status(), "POST " + path + " failed: " + res.bodyText());
        return asMap(asMap(CODEC.parse(res.bodyText())).get("data"));
    }

    private static Map<String, Object> getOk(RuntimeWiring rt, String rawPath, String token) {
        var headers = new LinkedHashMap<String, String>();
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        var res = MockMvcApiDriver.forRuntime(rt).send("GET", rawPath, Map.of(), headers, "", "127.0.0.1");
        assertEquals(200, res.status(), "GET " + rawPath + " failed: " + res.bodyText());
        return asMap(asMap(CODEC.parse(res.bodyText())).get("data"));
    }

    private static List<Object> getDataListOk(RuntimeWiring rt, String rawPath, String token) {
        var headers = new LinkedHashMap<String, String>();
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        var res = MockMvcApiDriver.forRuntime(rt).send("GET", rawPath, Map.of(), headers, "", "127.0.0.1");
        assertEquals(200, res.status(), "GET " + rawPath + " failed: " + res.bodyText());
        return asList(asMap(CODEC.parse(res.bodyText())).get("data"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object v) {
        assertNotNull(v);
        return (Map<String, Object>) v;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> asList(Object v) {
        assertNotNull(v);
        return (List<Object>) v;
    }

    private static String str(Object v) {
        return v == null ? null : v.toString();
    }
}
