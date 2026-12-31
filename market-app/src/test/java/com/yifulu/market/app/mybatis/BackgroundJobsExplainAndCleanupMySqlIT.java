package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures;
import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures.MysqlTarget;
import com.yifulu.market.app.mybatis.payment.PaymentMysqlTestFixtures.PaymentSqlCountingDataSource;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.cases.operations.RetentionCleanupCases;
import com.yifulu.market.cases.payment.WechatCompensationJob;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate.TableAccessPlan;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisRelationalUnitOfWork;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.WechatShippingSyncMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserSessionMapper;
import com.yifulu.market.infrastructure.mybatis.operations.CommandReceiptMapper;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderMapper;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

/**
 * Phase D-2 真实 MySQL 8.0 专项集成测试：
 * <ol>
 *   <li>P1-5：对全部新增后台到期主键直查 SQL、微信补偿渠道限定 SQL、{@code countAbnormal()} 单条 {@code JOIN COUNT(*)} SQL
 *       及 P1-7 分批清理 SQL 执行真实 MySQL {@link MyBatisExplainGate}（零 {@code ALL}、零 {@code index}、零 {@code Using filesort}）；</li>
 *   <li>P1-5 端到端：在真实 MySQL 混合 WECHAT / BANK / TEST 数据集上运行 {@link WechatCompensationJob}，
 *       断言 BANK 订单 100% 不被触达、{@code countAbnormal()} 仅统计 WECHAT ABNORMAL 退款且零 N+1；</li>
 *   <li>P1-7 端到端：在真实 MySQL 灌入 1,120 条过期 {@code user_session} + 40 条未过期会话、
 *       1,110 条超过 30 天 {@code command_receipt} + 30 条 30 天内回执，运行 {@link RetentionCleanupCases#cleanupExpired()}，
 *       断言按 {@code LIMIT 500} 分 3 批彻底清理且未过期记录 100% 完整保留。</li>
 * </ol>
 */
class BackgroundJobsExplainAndCleanupMySqlIT {
    private static final String TEMP_DB_PREFIX = "yifulu_phase_d2_jobs_";
    private static final Instant ANCHOR_NOW = Instant.parse("2026-12-10T08:00:00.000Z");

    @Test
    void backgroundJobDueQueriesAbnormalJoinCountAndBatchedCleanupPassRealMysqlExplainAndFunctionalChecks()
            throws Exception {
        MysqlTarget target = PaymentMysqlTestFixtures.resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();

        try (Connection admin = DriverManager.getConnection(
                target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = PaymentMysqlTestFixtures.createPool(
                    tempJdbcUrl, target.user(), target.password())) {
                Flyway.configure()
                        .dataSource(rawPool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();

                FieldCryptoSupport crypto = PaymentMysqlTestFixtures.createCryptoSupport();
                seedHighCardinalityDataset(rawPool, crypto);
                analyzeAllTargetTables(rawPool);

                // 1) 真实 MySQL EXPLAIN FORMAT=JSON 门禁校验全部 10 条后台任务与分批清理核心 SQL
                verifyAllBackgroundSqlExplainPlans(rawPool);

                // 2) 真实 MySQL 端到端验证 P1-5（微信补偿仅处理 WECHAT、忽略 BANK/TEST、countAbnormal 单条 SQL）
                //    与 P1-7（LIMIT 500 分 3 批彻底清理过期 user_session 与 >30d command_receipt，100% 保留未过期行）
                var countingDs = new PaymentSqlCountingDataSource(rawPool);
                try (MyBatisRelationalUnitOfWork uow = RelationalEngineFactory.createUnitOfWork(
                        countingDs,
                        Map.of(
                                "LIVE_MODE", "false",
                                "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
                                "PICKUP_SECRET", "phase-d2-mysql-it-pickup-secret-0123456789abcdef"))) {
                    Clock fixedClock = Clock.fixed(ANCHOR_NOW, ZoneOffset.UTC);
                    var support = new CaseSupport(
                            uow,
                            new StrictJacksonJsonCodec(),
                            new SecurityAdapter("phase-d2-mysql-it-pickup-secret-0123456789abcdef"),
                            fixedClock,
                            Settings.local());

                    verifyIndexedDueIdQueriesOnMysql(uow);
                    verifyWechatCompensationEndToEndOnMysql(support, countingDs);
                    verifyRetentionCleanupEndToEndOnMysql(support, rawPool);
                }
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyAllBackgroundSqlExplainPlans(DataSource rawPool) {
        SqlSessionFactory factory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                rawPool,
                List.of(
                        TradeOrderMapper.class,
                        AfterSalesCaseMapper.class,
                        ShipmentMapper.class,
                        WechatShippingSyncMapper.class,
                        PaymentOrderMapper.class,
                        RefundOrderMapper.class,
                        UserSessionMapper.class,
                        CommandReceiptMapper.class));

        LocalDateTime nowUtc = utc(ANCHOR_NOW);
        LocalDateTime shippedCutoffUtc = utc(ANCHOR_NOW.minus(15, ChronoUnit.DAYS));
        LocalDateTime receiptCutoffUtc = utc(ANCHOR_NOW.minus(30, ChronoUnit.DAYS));

        String tradePrefix = TradeOrderMapper.class.getName() + ".";
        String afterPrefix = AfterSalesCaseMapper.class.getName() + ".";
        String shipPrefix = ShipmentMapper.class.getName() + ".";
        String syncPrefix = WechatShippingSyncMapper.class.getName() + ".";
        String payPrefix = PaymentOrderMapper.class.getName() + ".";
        String refPrefix = RefundOrderMapper.class.getName() + ".";
        String sessPrefix = UserSessionMapper.class.getName() + ".";
        String rcptPrefix = CommandReceiptMapper.class.getName() + ".";

        var statementsToCheck = new ArrayList<Map.Entry<String, Map<String, Object>>>();
        statementsToCheck.add(Map.entry(tradePrefix + "selectDueIdsByState",
                Map.of("state", "PENDING_PAYMENT", "now", nowUtc, "limit", 200)));
        statementsToCheck.add(Map.entry(afterPrefix + "selectDueTimeoutIds",
                Map.of("state", "APPLIED", "now", nowUtc, "limit", 200)));
        statementsToCheck.add(Map.entry(shipPrefix + "selectDueExpressAutoConfirmIds",
                Map.of("state", "SHIPPED", "shippedBefore", shippedCutoffUtc, "limit", 200)));
        statementsToCheck.add(Map.entry(shipPrefix + "selectDueReadyPickupIds",
                Map.of("now", nowUtc, "limit", 200)));
        statementsToCheck.add(Map.entry(syncPrefix + "selectDueIds",
                Map.of("state", "PENDING", "now", nowUtc, "limit", 50)));
        statementsToCheck.add(Map.entry(syncPrefix + "selectDueIds",
                Map.of("state", "PENDING", "now", nowUtc,
                        "afterTime", nowUtc.minusMinutes(10),
                        "afterId", "wxs_0001",
                        "limit", 50)));
        statementsToCheck.add(Map.entry(payPrefix + "selectIdsByChannelAndState",
                Map.of("channel", "WECHAT", "state", "PENDING", "afterId", "", "limit", 50)));
        statementsToCheck.add(Map.entry(refPrefix + "selectIdsByPaymentChannelAndState",
                Map.of("channel", "WECHAT", "state", "EXECUTING", "afterId", "", "limit", 50)));
        statementsToCheck.add(Map.entry(refPrefix + "countByPaymentChannelAndState",
                Map.of("channel", "WECHAT", "state", "ABNORMAL")));
        statementsToCheck.add(Map.entry(sessPrefix + "deleteExpiredBefore",
                Map.of("cutoff", nowUtc.minusSeconds(950), "limit", 500)));
        statementsToCheck.add(Map.entry(rcptPrefix + "deleteCreatedBefore",
                Map.of("cutoff", receiptCutoffUtc.minusSeconds(950), "limit", 500)));

        // 逐条通过真实 MySQL EXPLAIN FORMAT=JSON 零全表/零全索引扫描与零 filesort 断言
        try (Connection conn = rawPool.getConnection()) {
            for (var entry : statementsToCheck) {
                String stmtId = entry.getKey();
                var ms = factory.getConfiguration().getMappedStatement(stmtId);
                assertNotNull(ms, "Missing MappedStatement: " + stmtId);
                var boundSql = ms.getBoundSql(entry.getValue());
                String explainJson = runExplainJson(conn, ms, boundSql, entry.getValue());
                List<TableAccessPlan> plans = MyBatisExplainGate.extractTablePlans(explainJson);
                assertFalse(plans.isEmpty(), stmtId + " returned empty EXPLAIN plan: " + explainJson);
                for (TableAccessPlan plan : plans) {
                    assertFalse("ALL".equalsIgnoreCase(plan.accessType()),
                            stmtId + " triggered full table scan (ALL): " + plan);
                    assertFalse("index".equalsIgnoreCase(plan.accessType()),
                            stmtId + " triggered full index scan (index): " + plan);
                    assertNotNull(plan.key(), stmtId + " missed index: " + plan);
                }
                assertFalse(explainJson.contains("\"using_filesort\": true")
                        || explainJson.contains("\"using_filesort\":true"),
                        stmtId + " must not trigger Using filesort: " + explainJson);
                assertExpectedIndexForStatement(stmtId, plans);
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("MySQL EXPLAIN verification failed", ex);
        }
    }

    private static void assertExpectedIndexForStatement(String stmtId, List<TableAccessPlan> plans) {
        if (stmtId.endsWith(".selectDueIdsByState")) {
            assertEquals("ix_trade_order_state_expires", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " must be covering index");
        } else if (stmtId.endsWith(".selectDueTimeoutIds")) {
            assertEquals("ix_after_sales_state_deadline", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " must be covering index");
        } else if (stmtId.endsWith(".selectDueExpressAutoConfirmIds")) {
            assertEquals("ix_shipment_state_method_created", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " must be covering index");
        } else if (stmtId.endsWith(".selectDueReadyPickupIds")) {
            assertEquals("ix_shipment_state_method_pickup_expires", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " must be covering index");
        } else if (stmtId.endsWith(".selectDueIds")) {
            assertEquals("ix_wx_ship_sync_poll", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " must be covering index");
        } else if (stmtId.endsWith(".selectIdsByChannelAndState")) {
            assertEquals("ix_payment_order_channel_state_id", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " must be covering index");
        } else if (stmtId.endsWith(".selectIdsByPaymentChannelAndState")
                || stmtId.endsWith(".countByPaymentChannelAndState")) {
            assertEquals(2, plans.size(), stmtId + " must join refund_order -> payment_order");
            assertEquals("ix_refund_order_state_id_payment", plans.get(0).key());
            assertTrue(plans.get(0).usingIndex(), stmtId + " driving refund_order scan must be covering index");
            assertEquals("PRIMARY", plans.get(1).key());
            assertEquals("eq_ref", plans.get(1).accessType());
        } else if (stmtId.endsWith(".deleteExpiredBefore")) {
            assertEquals("ix_user_session_expires", plans.get(0).key());
        } else if (stmtId.endsWith(".deleteCreatedBefore")) {
            assertEquals("ix_command_receipt_created", plans.get(0).key());
        }
    }

    private static void verifyIndexedDueIdQueriesOnMysql(MyBatisRelationalUnitOfWork uow) {
        uow.readOnly(tx -> {
            assertFalse(tx.findDueTradeOrderIds("PENDING_PAYMENT", ANCHOR_NOW, 200).isEmpty());
            assertFalse(tx.findDueAfterSalesCaseIds("APPLIED", ANCHOR_NOW, 200).isEmpty());
            assertFalse(tx.findDueExpressAutoConfirmShipmentIds(
                    "SHIPPED", ANCHOR_NOW.minus(15, ChronoUnit.DAYS), 200).isEmpty());
            assertFalse(tx.findDueReadyPickupShipmentIds(ANCHOR_NOW, 200).isEmpty());
            assertFalse(tx.findDueWechatShippingSyncIds("PENDING", ANCHOR_NOW, 50).isEmpty());
            assertEquals(12, tx.findPaymentOrderIdsByChannelAndState("WECHAT", "PENDING", "", 50).size());
            assertEquals(8, tx.findRefundOrderIdsByPaymentChannelAndState("WECHAT", "EXECUTING", "", 50).size());
            assertEquals(8, tx.findRefundOrderIdsByPaymentChannelAndState("WECHAT", "UNKNOWN", "", 50).size());
            assertEquals(6, tx.countRefundOrdersByPaymentChannelAndState("WECHAT", "ABNORMAL"));
            return null;
        });
    }

    private static void verifyWechatCompensationEndToEndOnMysql(
            CaseSupport support, PaymentSqlCountingDataSource countingDs) {
        List<String> touchedPayments = new ArrayList<>();
        List<String> touchedRefunds = new ArrayList<>();
        WechatPayPort configuredPort = new WechatPayPort() {
            @Override
            public boolean configured(String merchantId, String payeeRef) {
                return true;
            }

            @Override
            public Prepay prepay(PayRequest request) {
                throw new AssertionError("unexpected");
            }

            @Override
            public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                throw new AssertionError("unexpected");
            }

            @Override
            public void close(String merchantId, String payeeRef, String outTradeNo) {
                throw new AssertionError("unexpected");
            }

            @Override
            public RefundFact refund(RefundRequest request) {
                throw new AssertionError("unexpected");
            }

            @Override
            public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                throw new AssertionError("unexpected");
            }

            @Override
            public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                throw new AssertionError("unexpected");
            }
        };

        var job = new WechatCompensationJob(
                support,
                configuredPort,
                payment -> {
                    assertEquals(PaymentChannel.WECHAT, payment.channelEnum());
                    touchedPayments.add(payment.id());
                },
                (refund, payment) -> {
                    assertEquals(PaymentChannel.WECHAT, payment.channelEnum());
                    touchedRefunds.add(refund.id());
                });

        Map<String, Integer> sweepResult = job.sweep();
        // 种子数据中：WECHAT PENDING=12，WECHAT EXECUTING=8，WECHAT UNKNOWN=8，WECHAT ABNORMAL=6；
        // BANK PENDING=40，BANK EXECUTING=10，BANK ABNORMAL=10 全部必须被忽略！
        assertEquals(12, touchedPayments.size());
        assertEquals(16, touchedRefunds.size());
        assertEquals(28, sweepResult.get("checked"));
        assertEquals(0, sweepResult.get("failures"));
        assertEquals(6, sweepResult.get("abnormalRefunds"));

        // 单独校验 countRefundOrdersByPaymentChannelAndState 仅执行 1 条 SQL
        countingDs.resetCount();
        int abnormalCount = support.uow().readOnly(
                tx -> tx.countRefundOrdersByPaymentChannelAndState("WECHAT", "ABNORMAL"));
        assertEquals(6, abnormalCount);
        assertEquals(1, countingDs.executedSqlCount(), "countAbnormal() must execute exactly 1 SQL statement");
    }

    private static void verifyRetentionCleanupEndToEndOnMysql(CaseSupport support, DataSource rawPool)
            throws SQLException {
        assertEquals(1_160, countRows(rawPool, "user_session"));
        assertEquals(1_140, countRows(rawPool, "command_receipt"));

        var cleanupCases = new RetentionCleanupCases(support, support.userSessionStore());
        RetentionCleanupCases.CleanupResult result = cleanupCases.cleanupExpired();

        assertFalse(result.leaseLost());
        assertEquals(1_120, result.deletedSessions());
        assertEquals(3, result.sessionBatches(), "1,120 expired sessions must clean in 3 LIMIT 500 batches");
        assertEquals(1_110, result.deletedCommandReceipts());
        assertEquals(3, result.commandReceiptBatches(),
                "1,110 >30d command receipts must clean in 3 LIMIT 500 batches");

        assertEquals(40, countRows(rawPool, "user_session"), "All 40 non-expired sessions must remain intact");
        assertEquals(30, countRows(rawPool, "command_receipt"), "All 30 recent <=30d receipts must remain intact");

        // 二次执行幂等为 0
        RetentionCleanupCases.CleanupResult second = cleanupCases.cleanupExpired();
        assertEquals(0, second.deletedSessions());
        assertEquals(0, second.deletedCommandReceipts());
        assertEquals(40, countRows(rawPool, "user_session"));
        assertEquals(30, countRows(rawPool, "command_receipt"));
    }

    private static void seedHighCardinalityDataset(DataSource dataSource, FieldCryptoSupport crypto)
            throws SQLException {
        LocalDateTime nowUtc = utc(ANCHOR_NOW);
        LocalDateTime receiptCutoffUtc = utc(ANCHOR_NOW.minus(30, ChronoUnit.DAYS));
        String phoneBidx = crypto.blindIndex(BlindIndexScope.PHONE, "13800009999");

        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            try (PreparedStatement userPs = conn.prepareStatement(
                    "INSERT INTO user_account (id, version, login, password_hash, enabled) VALUES (?, 0, ?, '', 1)");
                    PreparedStatement merPs = conn.prepareStatement(
                            "INSERT INTO merchant (id, version, owner_id, legal_name, qualification_ref, categories_json, state, reason, seller_type)"
                                    + " VALUES (?, 0, ?, 'D2 测试商行', 'QUAL-D2', '[\"GENERAL\"]', 'ACTIVE', '', 'MERCHANT')");
                    PreparedStatement ordPs = conn.prepareStatement(
                            "INSERT INTO trade_order (id, version, owner_id, merchant_id, scene, goods_cents, freight_cents, total_cents, delivery_method, receiver, phone_enc, phone_bidx, address, payee_ref, state, payment_state, created_at, expires_at)"
                                    + " VALUES (?, 0, ?, ?, 'WHOLESALE', 10000, 0, 10000, 'SHIP', '收件人', 'v1:k2:seed', ?, '测试地址', 'PAYEE_D2', ?, 'UNPAID', ?, ?)");
                    PreparedStatement asPs = conn.prepareStatement(
                            "INSERT INTO after_sales_case (id, version, owner_id, merchant_id, order_id, type, freight_cents, total_refund_cents, reason, evidence_ids_json, timeline_json, state, decision_reason, created_at, review_deadline)"
                                    + " VALUES (?, 0, ?, ?, ?, 'REFUND_ONLY', 0, 1000, 'reason', '[]', '[]', ?, '', ?, ?)");
                    PreparedStatement shipPs = conn.prepareStatement(
                            "INSERT INTO shipment (id, version, owner_id, merchant_id, order_id, method, pickup_expires_at, state, created_at)"
                                    + " VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)");
                    PreparedStatement syncPs = conn.prepareStatement(
                            "INSERT INTO wechat_shipping_sync (id, version, buyer_user_id, merchant_id, order_id, shipment_id, payment_id, transaction_id, logistics_type, express_company, tracking_no, state, attempts, last_error, provider_trace_id, next_attempt_at, updated_at)"
                                    + " VALUES (?, 0, ?, ?, ?, ?, '', 'wx_tx', 1, 'SF', 'SF1', ?, 0, '', '', ?, ?)");
                    PreparedStatement payPs = conn.prepareStatement(
                            "INSERT INTO payment_order (id, version, owner_id, merchant_id, order_id, channel, payee_ref, amount_cents, refunded_cents, state, prepay_requested_at, created_at, updated_at)"
                                    + " VALUES (?, 0, ?, ?, ?, ?, 'PAYEE_D2', 10000, 0, ?, ?, ?, ?)");
                    PreparedStatement refPs = conn.prepareStatement(
                            "INSERT INTO refund_order (id, version, owner_id, merchant_id, order_id, payment_id, amount_cents, state, requested_by, settlement_channel, provider_status, created_at, updated_at)"
                                    + " VALUES (?, 0, ?, ?, ?, ?, 1000, ?, 'seller', ?, ?, ?, ?)");
                    PreparedStatement sessPs = conn.prepareStatement(
                            "INSERT INTO user_session (id, version, user_id, expires_at, revoked, created_at, updated_at)"
                                    + " VALUES (?, 0, ?, ?, 0, ?, ?)");
                    PreparedStatement rcptPs = conn.prepareStatement(
                            "INSERT INTO command_receipt (id, version, owner_id, command, fingerprint, result_type, result_json, created_at)"
                                    + " VALUES (?, 0, ?, 'PlaceOrder', ?, 'TradeOrder', '{}', ?)")) {

                // 基础用户与商家
                for (int u = 1; u <= 6; u++) {
                    String uid = "u_d2_" + u;
                    userPs.setString(1, uid);
                    userPs.setString(2, "login_d2_" + u);
                    userPs.addBatch();
                    merPs.setString(1, "m_d2_" + u);
                    merPs.setString(2, uid);
                    merPs.addBatch();
                }
                userPs.executeBatch();
                merPs.executeBatch();

                // 180 笔订单（混合多种状态与过期/未过期时间）
                String[] orderStates = {"PENDING_PAYMENT", "CLOSING", "ACTIVE", "COMPLETED", "CANCELLED", "CLOSED"};
                for (int i = 1; i <= 180; i++) {
                    String oid = String.format(Locale.ROOT, "ord_d2_%04d", i);
                    String uid = "u_d2_" + ((i % 6) + 1);
                    String mid = "m_d2_" + ((i % 6) + 1);
                    String state = orderStates[i % orderStates.length];
                    LocalDateTime createdAt = nowUtc.minusDays(20).plusMinutes(i);
                    LocalDateTime expiresAt = (i % 3 == 0)
                            ? nowUtc.minusMinutes(10 + i)
                            : nowUtc.plusHours(1 + i);
                    ordPs.setString(1, oid);
                    ordPs.setString(2, uid);
                    ordPs.setString(3, mid);
                    ordPs.setString(4, phoneBidx);
                    ordPs.setString(5, state);
                    ordPs.setObject(6, createdAt);
                    ordPs.setObject(7, expiresAt);
                    ordPs.addBatch();
                }
                ordPs.executeBatch();

                // 90 笔售后单（APPLIED / REJECTED / RETURN_REQUIRED / APPROVED / CLOSED，过期与未过期各半）
                String[] asStates = {"APPLIED", "REJECTED", "RETURN_REQUIRED", "APPROVED", "CLOSED"};
                for (int i = 1; i <= 90; i++) {
                    String asId = String.format(Locale.ROOT, "as_d2_%04d", i);
                    String oid = String.format(Locale.ROOT, "ord_d2_%04d", i);
                    String uid = "u_d2_" + ((i % 6) + 1);
                    String mid = "m_d2_" + ((i % 6) + 1);
                    LocalDateTime deadline = (i % 2 == 0)
                            ? nowUtc.minusHours(i)
                            : nowUtc.plusDays(3).plusHours(i);
                    asPs.setString(1, asId);
                    asPs.setString(2, uid);
                    asPs.setString(3, mid);
                    asPs.setString(4, oid);
                    asPs.setString(5, asStates[i % asStates.length]);
                    asPs.setObject(6, nowUtc.minusDays(10));
                    asPs.setObject(7, deadline);
                    asPs.addBatch();
                }
                asPs.executeBatch();

                // 120 笔包裹（SHIP 与 PICKUP 混合，过期与未过期混合）+ 90 笔微信发货同步单
                String[] shipStates = {"SHIPPED", "PARTIALLY_RECEIVED", "RECEIVED", "READY"};
                String[] syncStates = {"PENDING", "FAILED", "SYNCED", "DEAD"};
                for (int i = 1; i <= 120; i++) {
                    String sid = String.format(Locale.ROOT, "shp_d2_%04d", i);
                    String oid = String.format(Locale.ROOT, "ord_d2_%04d", i);
                    String uid = "u_d2_" + ((i % 6) + 1);
                    String mid = "m_d2_" + ((i % 6) + 1);
                    String st = shipStates[i % shipStates.length];
                    String method = "READY".equals(st) ? "PICKUP" : "SHIP";
                    LocalDateTime createdAt = (i % 3 == 0)
                            ? nowUtc.minusDays(20).minusHours(i)
                            : nowUtc.minusDays(3).plusMinutes(i);
                    LocalDateTime pickupExp = "PICKUP".equals(method)
                            ? (((i / 4) % 2 == 0) ? nowUtc.minusHours(i) : nowUtc.plusDays(2).plusHours(i))
                            : null;
                    shipPs.setString(1, sid);
                    shipPs.setString(2, uid);
                    shipPs.setString(3, mid);
                    shipPs.setString(4, oid);
                    shipPs.setString(5, method);
                    shipPs.setObject(6, pickupExp);
                    shipPs.setString(7, st);
                    shipPs.setObject(8, createdAt);
                    shipPs.addBatch();

                    if (i <= 90) {
                        syncPs.setString(1, "wxship_" + sid);
                        syncPs.setString(2, uid);
                        syncPs.setString(3, mid);
                        syncPs.setString(4, oid);
                        syncPs.setString(5, sid);
                        syncPs.setString(6, syncStates[i % syncStates.length]);
                        LocalDateTime nextAt = (i % 3 == 0)
                                ? nowUtc.minusMinutes(i)
                                : nowUtc.plusHours(i);
                        syncPs.setObject(7, nextAt);
                        syncPs.setObject(8, nowUtc);
                        syncPs.addBatch();
                    }
                }
                shipPs.executeBatch();
                syncPs.executeBatch();

                // 支付单与退款单（精确可控计数供 P1-5 端到端断言 + 高基数 EXPLAIN）
                // 1..40: BANK PENDING; 41..52: WECHAT PENDING (12); 53..120: SUCCEEDED (WECHAT/BANK/TEST);
                // 121..180: CLOSED (WECHAT/BANK)
                for (int i = 1; i <= 180; i++) {
                    String oid = String.format(Locale.ROOT, "ord_d2_%04d", i);
                    String pid = "pay_" + oid;
                    String uid = "u_d2_" + ((i % 6) + 1);
                    String mid = "m_d2_" + ((i % 6) + 1);
                    String channel;
                    String state;
                    if (i <= 40) {
                        channel = "BANK";
                        state = "PENDING";
                    } else if (i <= 52) {
                        channel = "WECHAT";
                        state = "PENDING";
                    } else if (i <= 120) {
                        channel = (i <= 90) ? "WECHAT" : (i <= 110 ? "BANK" : "TEST");
                        state = "SUCCEEDED";
                    } else {
                        channel = (i % 2 == 0) ? "WECHAT" : "BANK";
                        state = "CLOSED";
                    }
                    payPs.setString(1, pid);
                    payPs.setString(2, uid);
                    payPs.setString(3, mid);
                    payPs.setString(4, oid);
                    payPs.setString(5, channel);
                    payPs.setString(6, state);
                    payPs.setObject(7, ("WECHAT".equals(channel) && "PENDING".equals(state))
                            ? nowUtc.minusHours(i)
                            : null);
                    payPs.setObject(8, nowUtc.minusHours(i));
                    payPs.setObject(9, nowUtc.minusHours(i));
                    payPs.addBatch();
                }
                payPs.executeBatch();

                // 退款单：
                // - WECHAT EXECUTING: 8 (ord 53..60)
                // - WECHAT UNKNOWN:   8 (ord 61..68)
                // - WECHAT ABNORMAL:  6 (ord 69..74)
                // - WECHAT SUCCEEDED: 16 (ord 75..90)
                // - BANK EXECUTING:   10 (ord 91..100)
                // - BANK ABNORMAL:    10 (ord 101..110)
                // - TEST SUCCEEDED:   10 (ord 111..120)
                for (int i = 53; i <= 120; i++) {
                    String oid = String.format(Locale.ROOT, "ord_d2_%04d", i);
                    String pid = "pay_" + oid;
                    String rid = String.format(Locale.ROOT, "ref_d2_%04d", i);
                    String uid = "u_d2_" + ((i % 6) + 1);
                    String mid = "m_d2_" + ((i % 6) + 1);
                    String refState;
                    String ch;
                    if (i <= 60) {
                        refState = "EXECUTING";
                        ch = "WECHAT";
                    } else if (i <= 68) {
                        refState = "UNKNOWN";
                        ch = "WECHAT";
                    } else if (i <= 74) {
                        refState = "ABNORMAL";
                        ch = "WECHAT";
                    } else if (i <= 90) {
                        refState = "SUCCEEDED";
                        ch = "WECHAT";
                    } else if (i <= 100) {
                        refState = "EXECUTING";
                        ch = "BANK";
                    } else if (i <= 110) {
                        refState = "ABNORMAL";
                        ch = "BANK";
                    } else {
                        refState = "SUCCEEDED";
                        ch = "TEST";
                    }
                    refPs.setString(1, rid);
                    refPs.setString(2, uid);
                    refPs.setString(3, mid);
                    refPs.setString(4, oid);
                    refPs.setString(5, pid);
                    refPs.setString(6, refState);
                    refPs.setString(7, ch);
                    refPs.setString(8, refState);
                    refPs.setObject(9, nowUtc.minusMinutes(i));
                    refPs.setObject(10, nowUtc.minusMinutes(i));
                    refPs.addBatch();
                }
                // 补充 100 条历史已完结 SUCCEEDED 退款单以提升基数与选择性（不影响 EXECUTING/UNKNOWN/ABNORMAL 精确计数）
                for (int i = 1; i <= 100; i++) {
                    int baseOrd = 75 + (i % 16);
                    String oid = String.format(Locale.ROOT, "ord_d2_%04d", baseOrd);
                    String pid = "pay_" + oid;
                    String rid = String.format(Locale.ROOT, "ref_d2_hist_%04d", i);
                    refPs.setString(1, rid);
                    refPs.setString(2, "u_d2_" + ((baseOrd % 6) + 1));
                    refPs.setString(3, "m_d2_" + ((baseOrd % 6) + 1));
                    refPs.setString(4, oid);
                    refPs.setString(5, pid);
                    refPs.setString(6, "SUCCEEDED");
                    refPs.setString(7, "WECHAT");
                    refPs.setString(8, "SUCCESS");
                    refPs.setObject(9, nowUtc.minusDays(5).minusMinutes(i));
                    refPs.setObject(10, nowUtc.minusDays(5).minusMinutes(i));
                    refPs.addBatch();
                }
                refPs.executeBatch();

                // P1-7 高频表 user_session：1,120 条过期 + 40 条未过期（含精确边界 expires_at == nowUtc）
                for (int i = 0; i < 1_120; i++) {
                    sessPs.setString(1, String.format(Locale.ROOT, "%064x", i + 1));
                    sessPs.setString(2, "u_d2_" + ((i % 6) + 1));
                    sessPs.setObject(3, nowUtc.minusSeconds(1 + i));
                    sessPs.setObject(4, nowUtc.minusDays(7));
                    sessPs.setObject(5, nowUtc.minusDays(7));
                    sessPs.addBatch();
                }
                for (int i = 0; i < 40; i++) {
                    sessPs.setString(1, String.format(Locale.ROOT, "%064x", 500_000 + i));
                    sessPs.setString(2, "u_d2_" + ((i % 6) + 1));
                    sessPs.setObject(3, i == 0 ? nowUtc : nowUtc.plusMinutes(10L * i));
                    sessPs.setObject(4, nowUtc.minusHours(1));
                    sessPs.setObject(5, nowUtc.minusHours(1));
                    sessPs.addBatch();
                }
                sessPs.executeBatch();

                // P1-7 高频表 command_receipt：1,110 条超过 30 天 + 30 条 30 天内（含精确边界 created_at == receiptCutoffUtc）
                String fp = "a".repeat(64);
                for (int i = 0; i < 1_110; i++) {
                    rcptPs.setString(1, String.format(Locale.ROOT, "rcpt_d2_old_%04d", i));
                    rcptPs.setString(2, "u_d2_" + ((i % 6) + 1));
                    rcptPs.setString(3, fp);
                    rcptPs.setObject(4, receiptCutoffUtc.minusSeconds(1 + i));
                    rcptPs.addBatch();
                }
                for (int i = 0; i < 30; i++) {
                    rcptPs.setString(1, String.format(Locale.ROOT, "rcpt_d2_fresh_%04d", i));
                    rcptPs.setString(2, "u_d2_" + ((i % 6) + 1));
                    rcptPs.setString(3, fp);
                    rcptPs.setObject(4, i == 0 ? receiptCutoffUtc : receiptCutoffUtc.plusHours(i));
                    rcptPs.addBatch();
                }
                rcptPs.executeBatch();

                conn.commit();
            }
        }
    }

    private static void analyzeAllTargetTables(DataSource dataSource) throws SQLException {
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String tbl : List.of(
                    "trade_order",
                    "after_sales_case",
                    "shipment",
                    "wechat_shipping_sync",
                    "payment_order",
                    "refund_order",
                    "user_session",
                    "command_receipt")) {
                stmt.execute("ANALYZE TABLE `" + tbl + "`");
            }
        }
    }

    private static String runExplainJson(
            Connection conn,
            org.apache.ibatis.mapping.MappedStatement statement,
            org.apache.ibatis.mapping.BoundSql boundSql,
            Object paramObj) throws SQLException {
        String explainSql = "EXPLAIN FORMAT=JSON " + boundSql.getSql().strip();
        try (PreparedStatement prepared = conn.prepareStatement(explainSql)) {
            var handler = new org.apache.ibatis.scripting.defaults.DefaultParameterHandler(
                    statement, paramObj, boundSql);
            handler.setParameters(prepared);
            try (ResultSet rs = prepared.executeQuery()) {
                assertTrue(rs.next(), "EXPLAIN FORMAT=JSON returned no rows for " + statement.getId());
                return rs.getString(1);
            }
        }
    }

    private static int countRows(DataSource dataSource, String table) throws SQLException {
        try (Connection conn = dataSource.getConnection();
                Statement st = conn.createStatement();
                ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM `" + table + "`")) {
            assertTrue(rs.next());
            return rs.getInt(1);
        }
    }

    private static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("Refusing non-ephemeral test DB: " + dbName);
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

    private static LocalDateTime utc(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }
}
