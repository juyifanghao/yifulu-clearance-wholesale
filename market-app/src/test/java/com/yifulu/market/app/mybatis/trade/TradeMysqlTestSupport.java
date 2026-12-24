package com.yifulu.market.app.mybatis.trade;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisAppointmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCartRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.TradeMyBatisSupport;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.io.PrintWriter;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;

/**
 * 交易与下单前链路真实 MySQL 8.0 集成测试夹具。
 *
 * <p>负责管理专属临时库 {@code yifulu_phase2_trade_<uuid>_test} 的创建与销毁、
 * 灌入高基数多商家/多状态基础与交易种子数据并执行 {@code ANALYZE TABLE}，
 * 全程严格使用 JDBC 4.2 {@code ps.setObject(idx, localDateTime)} 写入 UTC {@code DATETIME(3)}。
 */
public final class TradeMysqlTestSupport {
    public static final String TEMP_DB_PREFIX = "yifulu_phase2_trade_";
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String AES_KEY_1_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String AES_KEY_2_HEX = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";

    private TradeMysqlTestSupport() {
    }

    /** 构造双密钥环 + 独立 HMAC 密钥的字段级加密支撑组件。 */
    public static FieldCryptoSupport createCryptoSupport() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec(
                "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new FieldCryptoSupport(cipher, hasher);
    }

    /** 解析本机 MySQL 连接目标（密码仅从环境变量读取，严禁硬编码）。 */
    public static MysqlTarget resolveMysqlTarget() {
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

    /** 生成符合命名约束的专属临时测试库名。 */
    public static String newTempDbName() {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        return TEMP_DB_PREFIX + suffix + "_test";
    }

    /** 创建专属临时测试库（严禁触碰任何已有业务库）。 */
    public static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    /** 彻底清理专属临时测试库。 */
    public static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }

    /** 创建支持 8+ 并发线程压测的 HikariCP 连接池。 */
    public static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(14);
        config.setMinimumIdle(2);
        config.setConnectionTimeout(15_000);
        return new HikariDataSource(config);
    }

    /** 执行 Flyway db/migration-v2 V1 透明基线迁移。 */
    public static void migrateV2(DataSource dataSource) {
        MigrateResult result = Flyway.configure()
                .dataSource(dataSource)
                .locations("classpath:db/migration-v2")
                .load()
                .migrate();
        assertEquals(11, result.migrationsExecuted, "应完整执行 V1-V11 迁移脚本");
        assertEquals("11", result.targetSchemaVersion);
    }

    /** 灌入外键依赖主数据（用户、商家、清仓批次），全程使用 JDBC 4.2 setObject 写 UTC 时间。 */
    public static SeedRefs seedMasterEntities(DataSource dataSource, FieldCryptoSupport crypto, Instant baseNow)
            throws SQLException {
        LocalDateTime nowUtc = TradeMyBatisSupport.toUtcDateTime(baseNow);
        LocalDateTime lotExpiresUtc = TradeMyBatisSupport.toUtcDateTime(baseNow.plus(30, ChronoUnit.DAYS));
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(
                        """
                                INSERT INTO user_account (id, version, login, password_hash, enabled, created_at, updated_at)
                                VALUES (?, 0, ?, 'hash', 1, ?, ?)
                                """)) {
                    for (int i = 1; i <= 16; i++) {
                        String uid = userId(i);
                        String login = "buyer_" + i;
                        ps.setString(1, uid);
                        ps.setString(2, login);
                        ps.setObject(3, nowUtc);
                        ps.setObject(4, nowUtc);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                try (PreparedStatement ps = conn.prepareStatement(
                        """
                                INSERT INTO merchant (id, version, owner_id, legal_name, qualification_ref, categories_json,
                                                      state, reason, payee_ref, seller_type, created_at, updated_at)
                                VALUES (?, 0, ?, ?, ?, '["GENERAL"]', 'ACTIVE', '', ?, 'MERCHANT', ?, ?)
                                """)) {
                    for (int i = 1; i <= 12; i++) {
                        String mid = merchantId(i);
                        String ownerId = userId(i);
                        String payee = "PAYEE_M_" + i;
                        ps.setString(1, mid);
                        ps.setString(2, ownerId);
                        ps.setString(3, "易富路商户" + i);
                        ps.setString(4, "QUAL_" + i);
                        ps.setString(5, payee);
                        ps.setObject(6, nowUtc);
                        ps.setObject(7, nowUtc);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                try (PreparedStatement ps = conn.prepareStatement(
                        """
                                INSERT INTO clearance_lot (
                                    id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                                    negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                                    disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                                    disclosure_policy_version, disclosure_ownership_declaration, images_json,
                                    supports_ship, supports_pickup,
                                    delivery_fee_cents, expires_at, fulfillment_mode, supplier_id, supplier_sku_code,
                                    supplier_cost_cents, state, published_at, created_at, updated_at
                                ) VALUES (
                                    ?, 1, ?, ?, ?, 'APPAREL', 'PIECE', 50000,
                                    1, 'NEW_OPEN_BOX', '外箱轻微压痕', 2026,
                                    '浙江省杭州市临平区', '款到发货', '支持验货',
                                    'v1', '合法自有资产', '[]',
                                    1, 1,
                                    1200, ?, 'COMPANY_WAREHOUSE', NULL, '',
                                    NULL, 'PUBLISHED', ?, ?, ?
                                )
                                """)) {
                    for (int i = 1; i <= 12; i++) {
                        String lotId = lotId(i);
                        ps.setString(1, lotId);
                        ps.setString(2, merchantId(i));
                        ps.setString(3, "stk_" + lotId);
                        ps.setString(4, "清仓尾货批次-" + i);
                        ps.setObject(5, lotExpiresUtc);
                        ps.setObject(6, nowUtc);
                        ps.setObject(7, nowUtc);
                        ps.setObject(8, nowUtc);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }
                conn.commit();
            } catch (SQLException ex) {
                conn.rollback();
                throw ex;
            }
        }
        return new SeedRefs(userId(1), userId(2), merchantId(1), merchantId(2), lotId(1), lotId(2), baseNow);
    }

    /** 灌入高基数多商家/多买家/多状态业务种子，确保 InnoDB 优化器准确命中所有复合索引与覆盖索引。 */
    public static HighCardinalityAnchor seedHighCardinalityTradeData(
            MyBatisCartRelationalRepository cartRepo,
            MyBatisQuotationRelationalRepository quotationRepo,
            MyBatisAppointmentRelationalRepository appointmentRepo,
            MyBatisTradeOrderRelationalRepository orderRepo,
            Instant baseNow) {
        for (int i = 1; i <= 12; i++) {
            String cid = "cart_seed_" + pad(i);
            cartRepo.insert(new Cart(cid, 0, userId(i), List.of(
                    new Cart.Item("lst_seed_" + pad(i) + "_a", merchantId(i), 5 + i, 1L, true),
                    new Cart.Item("lst_seed_" + pad(i) + "_b", merchantId((i % 12) + 1), 3, 2L, false))));
        }

        QuotationState[] qStates = QuotationState.values();
        for (int i = 1; i <= 72; i++) {
            int mIdx = ((i - 1) % 12) + 1;
            int uIdx = ((i - 1) % 10) + 1;
            QuotationState st = qStates[(i - 1) % qStates.length];
            String orderRef = st == QuotationState.CONSUMED ? "ord_qref_" + pad(i) : null;
            Instant exp = st == QuotationState.REQUESTED ? null : baseNow.plus(3, ChronoUnit.DAYS);
            quotationRepo.insert(new Quotation(
                    "qt_seed_" + pad(i),
                    0,
                    userId(uIdx),
                    merchantId(mIdx),
                    lotId(mIdx),
                    1L,
                    "PIECE",
                    10 + (i % 5),
                    12000L * (1 + (i % 4)),
                    "高基数议价种子留言-" + i,
                    st.name(),
                    exp,
                    orderRef,
                    baseNow.minus(72 - i, ChronoUnit.MINUTES)));
        }

        AppointmentState[] aStates = AppointmentState.values();
        for (int i = 1; i <= 72; i++) {
            int mIdx = ((i - 1) % 12) + 1;
            int uIdx = ((i - 1) % 10) + 1;
            AppointmentState st = aStates[(i - 1) % aStates.length];
            String reply = st == AppointmentState.REQUESTED ? null : "商家已确认接待安排-" + i;
            appointmentRepo.insert(new Appointment(
                    "apt_seed_" + pad(i),
                    0,
                    userId(uIdx),
                    merchantId(mIdx),
                    lotId(mIdx),
                    baseNow.plus(i, ChronoUnit.HOURS),
                    "预约看货说明-" + i,
                    st.name(),
                    reply));
        }

        TradeOrderState[] states = TradeOrderState.values();
        Instant windowFrom = baseNow.minus(7, ChronoUnit.DAYS);
        Instant windowTo = baseNow;
        long targetMerchantPaidCount = 0L;
        long targetMerchantPaidGmv = 0L;
        long platformPaidCount = 0L;
        long platformPaidGmv = 0L;
        String anchorMerchant = merchantId(1);
        String anchorOwner = userId(1);
        String anchorPhone = "13800138001";

        for (int i = 1; i <= 280; i++) {
            int mIdx = ((i - 1) % 12) + 1;
            int uIdx = ((i - 1) % 12) + 1;
            TradeOrderState st = states[((i - 1) + ((i - 1) / 12)) % states.length];
            OrderPaymentState payState = switch (st) {
                case ACTIVE, COMPLETED, CLOSED -> OrderPaymentState.PAID;
                case PAYMENT_EXCEPTION -> OrderPaymentState.CAPTURED_EXCEPTION;
                default -> OrderPaymentState.UNPAID;
            };
            // 故意制造部分相同毫秒的 createdAt 以验证 (created_at DESC, id DESC) 平局稳定分页
            Instant createdAt = baseNow.minus(400 - (i / 2) * 2L, ChronoUnit.MINUTES);
            Instant expiresAt = (st == TradeOrderState.PENDING_PAYMENT && i <= 15)
                    ? baseNow.minus(30 + i, ChronoUnit.MINUTES)
                    : baseNow.plus(24, ChronoUnit.HOURS);
            Instant paidAt = null;
            if (payState == OrderPaymentState.PAID) {
                boolean inside7d = (i % 3 != 0);
                paidAt = inside7d
                        ? windowFrom.plus((i * 37L) % (7L * 24 * 60 - 10) + 1, ChronoUnit.MINUTES)
                        : windowFrom.minus(10 + i, ChronoUnit.HOURS);
            }
            String phone = i == 1 || i == 25 ? anchorPhone : "139" + String.format("%08d", i);
            long goodsCents = 10_000L + (i * 100L);
            long freightCents = 800L;
            long totalCents = goodsCents + freightCents;
            TradeOrder order = buildSampleOrder(
                    "ord_seed_" + pad(i),
                    userId(uIdx),
                    merchantId(mIdx),
                    st,
                    payState,
                    goodsCents,
                    freightCents,
                    phone,
                    createdAt,
                    expiresAt);
            orderRepo.insert(order, paidAt);

            if (paidAt != null && !paidAt.isBefore(windowFrom) && paidAt.isBefore(windowTo)) {
                platformPaidCount++;
                platformPaidGmv += totalCents;
                if (anchorMerchant.equals(merchantId(mIdx))) {
                    targetMerchantPaidCount++;
                    targetMerchantPaidGmv += totalCents;
                }
            }
        }

        return new HighCardinalityAnchor(
                anchorOwner,
                anchorMerchant,
                lotId(1),
                "cart_seed_001",
                "qt_seed_001",
                "apt_seed_001",
                "cq_seed_001",
                "cq_seed_002",
                "ord_seed_001",
                "ord_seed_002",
                "src_q_seed_001",
                anchorPhone,
                windowFrom,
                windowTo,
                targetMerchantPaidCount,
                targetMerchantPaidGmv,
                platformPaidCount,
                platformPaidGmv);
    }

    /** 为 EXPLAIN 门禁补种多买家收货地址与收藏样例行（匹配 TradeExplainSampleFactory 参数并避免低基数退化）。 */
    public static void seedBuyerPreferenceRows(
            DataSource dataSource,
            FieldCryptoSupport crypto,
            HighCardinalityAnchor anchor,
            Instant baseNow) throws SQLException {
        LocalDateTime nowUtc = TradeMyBatisSupport.toUtcDateTime(baseNow);
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO buyer_address "
                                + "(id, version, owner_id, receiver, phone_enc, address, is_default, created_at, updated_at) "
                                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")) {
                    for (int i = 1; i <= 12; i++) {
                        String id = "addr_seed_" + pad(i);
                        String owner = i == 1 ? anchor.ownerId() : userId(i);
                        String phone = i == 1 ? anchor.receiverPhone() : "13800138" + pad(i);
                        String phoneEnc = crypto.encryptField("buyer_address", id, "phone_enc", phone);
                        ps.setString(1, id);
                        ps.setLong(2, 0L);
                        ps.setString(3, owner);
                        ps.setString(4, i == 1 ? "张三" : "测试收货人" + i);
                        ps.setString(5, phoneEnc);
                        ps.setString(6, "杭州市西湖区文三路" + i + "号");
                        ps.setInt(7, 1);
                        ps.setObject(8, nowUtc.minusMinutes(i));
                        ps.setObject(9, nowUtc.minusMinutes(i));
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO buyer_favorite (owner_id, listing_id, created_at) VALUES (?, ?, ?)")) {
                    ps.setString(1, anchor.ownerId());
                    ps.setString(2, anchor.lotId());
                    ps.setObject(3, nowUtc);
                    ps.addBatch();
                    ps.setString(1, anchor.ownerId());
                    ps.setString(2, "lot_seed_002");
                    ps.setObject(3, nowUtc.minusMinutes(1));
                    ps.addBatch();
                    for (int i = 2; i <= 12; i++) {
                        ps.setString(1, userId(i));
                        ps.setString(2, lotId(i));
                        ps.setObject(3, nowUtc.minusMinutes(i));
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }
                conn.commit();
            } catch (SQLException ex) {
                conn.rollback();
                throw ex;
            }
        }
    }

    /** 刷新本切片全部 8 张关系表的 InnoDB 统计信息。 */
    public static void analyzeTradeTables(DataSource dataSource) throws SQLException {
        List<String> tables = List.of(
                "cart",
                "cart_item",
                "quotation",
                "appointment",
                "trade_order",
                "trade_order_line",
                "buyer_address",
                "buyer_favorite");
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE " + table);
            }
        }
    }

    /** 构造标准结算快照测试对象。 */
    public static CheckoutQuote buildSampleQuote(
            String quoteId, String ownerId, String merchantId, Instant expiresAt, boolean fromCart) {
        OrderLine line = new OrderLine(
                "line_1",
                "lst_1",
                "stk_1",
                2L,
                "秋冬加厚纯棉卫衣批量清仓",
                10,
                25_000L,
                "SKU_TIER_UNIT_2500",
                "{\"condition\":\"NEW\",\"warehouse\":\"HANGZHOU\"}",
                "",
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null);
        LinePricing pricing = new LinePricing(
                "line_1",
                "lst_1",
                MarketScene.WHOLESALE.name(),
                "WHOLESALE_TIER_10",
                10,
                5,
                1,
                10,
                2_500L,
                25_000L,
                "mix_01",
                false,
                "满 10 件享阶梯价 25.00 元");
        Delivery delivery = new Delivery(
                DeliveryMethod.SHIP, "张采购", "13800138999", "浙江省杭州市余杭区文一西路 969 号");
        return new CheckoutQuote(
                quoteId,
                0,
                ownerId,
                merchantId,
                MarketScene.WHOLESALE.name(),
                List.of(line),
                List.of(pricing),
                delivery,
                25_000L,
                1_200L,
                26_200L,
                Map.of("listing:lst_1", 2L, "offer:off_1", 5L),
                "PAYEE_M_1",
                expiresAt,
                fromCart,
                "MERCHANT");
    }

    /** 构造标准交易订单测试对象。 */
    public static TradeOrder buildSampleOrder(
            String orderId,
            String ownerId,
            String merchantId,
            TradeOrderState state,
            OrderPaymentState paymentState,
            long goodsCents,
            long freightCents,
            String phone,
            Instant createdAt,
            Instant expiresAt) {
        OrderLine line = new OrderLine(
                "line_1",
                "lst_1",
                "stk_1",
                3L,
                "春季针织衫批发款",
                10,
                goodsCents,
                "WHOLESALE_TIER",
                "{\"grade\":\"A\"}",
                "",
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null);
        Delivery delivery = new Delivery(
                DeliveryMethod.SHIP, "李收货", phone, "上海市青浦区华新镇物流园 8 栋");
        return new TradeOrder(
                orderId,
                0,
                ownerId,
                merchantId,
                MarketScene.WHOLESALE.name(),
                List.of(line),
                goodsCents,
                freightCents,
                goodsCents + freightCents,
                delivery,
                "PAYEE_M_1",
                state.name(),
                paymentState.name(),
                Map.of(),
                Map.of(),
                RefundBudget.empty(),
                createdAt,
                expiresAt,
                "MERCHANT",
                com.yifulu.market.domain.trade.model.valobj.FreightMode.FIXED.name(),
                com.yifulu.market.domain.trade.model.valobj.FreightSettlement.PREPAID_ONLINE.name(),
                "",
                com.yifulu.market.domain.trade.model.valobj.PurchasePurpose.ENTERPRISE_PROCUREMENT.name(),
                "",
                null,
                null,
                "ord_seed_001".equals(orderId) ? "preview_sample_0001" : "preview_seed_" + orderId);
    }

    public static String userId(int index) {
        return "u_" + pad(index);
    }

    public static String merchantId(int index) {
        return "m_" + pad(index);
    }

    public static String lotId(int index) {
        return "lot_" + pad(index);
    }

    public static String pad(int index) {
        return String.format("%03d", index);
    }

    /** 零插件 JDBC SQL 语句计数器包装器，用于精确验证单页恒定 ≤ 2 条 SQL 与看板单条 SQL。 */
    public static final class StatementCountingDataSource implements DataSource {
        private final DataSource delegate;
        private final AtomicInteger executedStatements = new AtomicInteger();

        public StatementCountingDataSource(DataSource delegate) {
            this.delegate = delegate;
        }

        public void reset() {
            executedStatements.set(0);
        }

        public int count() {
            return executedStatements.get();
        }

        @Override
        public Connection getConnection() throws SQLException {
            return wrapConnection(delegate.getConnection());
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            return wrapConnection(delegate.getConnection(username, password));
        }

        private Connection wrapConnection(Connection raw) {
            return (Connection) Proxy.newProxyInstance(
                    Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class},
                    (proxy, method, args) -> {
                        Object result = invokeTarget(raw, method, args);
                        if (result instanceof PreparedStatement ps) {
                            return wrapPreparedStatement(ps);
                        }
                        if (result instanceof Statement st) {
                            return wrapStatement(st);
                        }
                        return result;
                    });
        }

        private PreparedStatement wrapPreparedStatement(PreparedStatement raw) {
            return (PreparedStatement) Proxy.newProxyInstance(
                    PreparedStatement.class.getClassLoader(),
                    new Class<?>[]{PreparedStatement.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ("execute".equals(name) || "executeQuery".equals(name) || "executeUpdate".equals(name)) {
                            executedStatements.incrementAndGet();
                        }
                        return invokeTarget(raw, method, args);
                    });
        }

        private Statement wrapStatement(Statement raw) {
            return (Statement) Proxy.newProxyInstance(
                    Statement.class.getClassLoader(),
                    new Class<?>[]{Statement.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ("execute".equals(name) || "executeQuery".equals(name) || "executeUpdate".equals(name)) {
                            executedStatements.incrementAndGet();
                        }
                        return invokeTarget(raw, method, args);
                    });
        }

        private static Object invokeTarget(Object target, java.lang.reflect.Method method, Object[] args)
                throws Throwable {
            try {
                return method.invoke(target, args);
            } catch (java.lang.reflect.InvocationTargetException ex) {
                throw ex.getTargetException();
            }
        }

        @Override
        public PrintWriter getLogWriter() throws SQLException {
            return delegate.getLogWriter();
        }

        @Override
        public void setLogWriter(PrintWriter out) throws SQLException {
            delegate.setLogWriter(out);
        }

        @Override
        public void setLoginTimeout(int seconds) throws SQLException {
            delegate.setLoginTimeout(seconds);
        }

        @Override
        public int getLoginTimeout() throws SQLException {
            return delegate.getLoginTimeout();
        }

        @Override
        public Logger getParentLogger() throws java.sql.SQLFeatureNotSupportedException {
            return delegate.getParentLogger();
        }

        @Override
        public <T> T unwrap(Class<T> iface) throws SQLException {
            return delegate.unwrap(iface);
        }

        @Override
        public boolean isWrapperFor(Class<?> iface) throws SQLException {
            return delegate.isWrapperFor(iface);
        }
    }

    public record MysqlTarget(
            String adminJdbcUrl, String prefixUrl, String querySuffix, String user, String password) {}

    public record SeedRefs(
            String buyer1,
            String buyer2,
            String merchant1,
            String merchant2,
            String lot1,
            String lot2,
            Instant baseNow) {}

    public record HighCardinalityAnchor(
            String ownerId,
            String merchantId,
            String lotId,
            String cartId,
            String quotationId,
            String appointmentId,
            String quoteId1,
            String quoteId2,
            String orderId1,
            String orderId2,
            String sourceQuoteId1,
            String receiverPhone,
            Instant windowFrom,
            Instant windowTo,
            long expectedMerchantPaidCount,
            long expectedMerchantPaidGmv,
            long expectedPlatformPaidCount,
            long expectedPlatformPaidGmv) {}
}
