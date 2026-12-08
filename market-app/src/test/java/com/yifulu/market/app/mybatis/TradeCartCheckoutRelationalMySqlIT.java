package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.trade.TradeExplainSampleFactory;
import com.yifulu.market.app.mybatis.trade.TradeMysqlTestSupport;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.adapter.repository.CheckoutQuoteEntry;
import com.yifulu.market.domain.trade.adapter.repository.KeysetPage;
import com.yifulu.market.domain.trade.adapter.repository.PaidOrderWindowSummary;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisAppointmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCartRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCheckoutQuoteRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.TradeMyBatisSupport;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeSqlExceptionTranslator;
import com.yifulu.market.infrastructure.mybatis.trade.TradeTransactionManager;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;

/**
 * 交易与下单前链路 5 大聚合关系型 MyBatis 仓储真实本机 MySQL 8.0 集成验证。
 *
 * <p>自动创建专属临时库 {@code yifulu_phase2_trade_<uuid>_test} 并于 {@code finally} 强制清理：
 * <ol>
 *   <li>Flyway V1–V4 迁移与 {@link MyBatisConfigurationGuard#verify}；</li>
 *   <li>5 大聚合全字段往返（满长中文密文、空值边界、多行 OrderLine 与 RefundBudget 全部预算计数列）、
 *       AAD 跨行/跨列密文搬运拦截、手机号盲索引检索与跨租户显式隔离；</li>
 *   <li>CheckoutQuote 8 线程并发消费防重转单压测（1 胜 7 败）；</li>
 *   <li>Quotation 8 线程并发转单消费压测（1 胜 7 败）；</li>
 *   <li>数据库 CHECK 守恒防线（ck_trade_order_amounts / ck_order_line_conservation）；</li>
 *   <li>高基数种子 + ANALYZE TABLE 下的 7 日看板覆盖索引单 SQL 汇总与游标分页（恒定 ≤ 2 SQL）；</li>
 *   <li>全量 {@link MyBatisExplainGate#verifyAll} 零 ALL / 零 index 扫描门禁。</li>
 * </ol>
 */
class TradeCartCheckoutRelationalMySqlIT {

    @Test
    void fullTradeCartCheckoutRelationalSuiteOnRealMysql() throws Exception {
        TradeMysqlTestSupport.MysqlTarget target = TradeMysqlTestSupport.resolveMysqlTarget();
        String tempDb = TradeMysqlTestSupport.newTempDbName();
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();
        Instant baseNow = Instant.parse("2026-12-07T04:00:00.123Z");

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            TradeMysqlTestSupport.recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = TradeMysqlTestSupport.createPool(
                    tempJdbcUrl, target.user(), target.password())) {
                // 1) Flyway V1-V4 迁移 + 受控 MyBatis Configuration Guard 校验
                TradeMysqlTestSupport.migrateV2(rawPool);
                var countingDataSource = new TradeMysqlTestSupport.StatementCountingDataSource(rawPool);
                SqlSessionFactory sessionFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                        countingDataSource, TradeMyBatisSupport.allMappers());
                MyBatisConfigurationGuard.verify(sessionFactory);

                FieldCryptoSupport crypto = TradeMysqlTestSupport.createCryptoSupport();
                Clock fixedClock = Clock.fixed(baseNow, ZoneOffset.UTC);
                var txManager = new TradeTransactionManager(sessionFactory);
                var cartRepo = new MyBatisCartRelationalRepository(txManager, fixedClock);
                var quotationRepo = new MyBatisQuotationRelationalRepository(txManager, crypto, fixedClock);
                var appointmentRepo = new MyBatisAppointmentRelationalRepository(txManager, crypto, fixedClock);
                var quoteRepo = new MyBatisCheckoutQuoteRelationalRepository(txManager, crypto, fixedClock);
                var orderRepo = new MyBatisTradeOrderRelationalRepository(txManager, crypto, fixedClock);

                TradeMysqlTestSupport.SeedRefs refs = TradeMysqlTestSupport.seedMasterEntities(
                        rawPool, crypto, baseNow);

                // 2) 5 大聚合全字段往返、空值边界、AAD 跨行/跨列拦截、盲索引与跨租户隔离
                verifyCartRoundTripAndConstraints(cartRepo, refs);
                verifyQuotationRoundTripCryptoAndIsolation(quotationRepo, rawPool, refs);
                verifyAppointmentRoundTripCryptoAndIsolation(appointmentRepo, rawPool, refs);
                verifyCheckoutQuoteRoundTripCryptoAndLocking(quoteRepo, txManager, rawPool, refs);
                verifyTradeOrderRoundTripLedgerCryptoAndPhoneSearch(orderRepo, rawPool, refs);

                // 3) 并发防重转单压测 A：CheckoutQuote 8 线程并发消费（精确 1 胜 7 败）
                verifyConcurrentCheckoutQuoteConsumption(quoteRepo, orderRepo, txManager, refs);

                // 4) 并发防重消费压测 B：Quotation 8 线程并发转单消费（精确 1 胜 7 败）
                verifyConcurrentQuotationConsumption(quotationRepo, refs);

                // 5) 数据库 CHECK 守恒约束防线验证
                verifyDatabaseCheckConservationConstraints(rawPool, refs, baseNow);

                // 6) 高基数种子 + ANALYZE TABLE + 覆盖索引看板汇总 + 游标分页（≤ 2 SQL/页）
                TradeMysqlTestSupport.HighCardinalityAnchor anchor = TradeMysqlTestSupport
                        .seedHighCardinalityTradeData(
                                cartRepo, quotationRepo, appointmentRepo, quoteRepo, orderRepo, baseNow);
                TradeMysqlTestSupport.analyzeTradeTables(rawPool);
                verifyDashboardSummaryAndKeysetPagination(
                        quoteRepo, orderRepo, countingDataSource, rawPool, anchor, baseNow);

                // 7) 全量 MyBatisExplainGate 零 ALL / 零 index 门禁与覆盖索引强断言
                Map<String, Object> explainParams = TradeExplainSampleFactory.buildAll(anchor, crypto, baseNow);
                MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(
                        sessionFactory, rawPool, explainParams);
                assertEquals(59, report.statements().size(), "全部 59 条非 INSERT 语句必须逐一通过 EXPLAIN");
                assertEquals(explainParams.size(), report.statements().size(), "全部非 INSERT 语句必须逐一通过 EXPLAIN");
                assertCoveringIndexHit(
                        report,
                        TradeOrderMapper.class.getName() + ".selectMerchantPaidOrdersSummary",
                        "ix_trade_order_merchant_state_paid");
                assertCoveringIndexHit(
                        report,
                        TradeOrderMapper.class.getName() + ".selectPlatformPaidOrdersSummary",
                        "ix_trade_order_state_paid");

                // 8) 过期未消费结算快照批量清理验证（级联删除子表且保留未过期/已消费快照）
                verifyExpiredUnconsumedCheckoutQuoteCleanup(quoteRepo, rawPool, baseNow);

                // 9) 红队回归验证：FOR UPDATE 事务守卫、议价单绑定与状态守卫、超时精确边界、useAffectedRows=true 与边界输入
                verifyForUpdateGuardsAndOrderRowLock(quoteRepo, orderRepo, txManager, refs);
                verifyQuotationBindingAndStateGuards(quotationRepo, refs);
                verifyExpiredPendingOrderExactBoundary(orderRepo, refs, baseNow);
                verifyOrderUpdateWithUseAffectedRows(tempJdbcUrl, target, crypto, fixedClock, refs, baseNow);

                // 10) 第 2 轮红队回归验证：活跃写事务一级缓存防撕裂/防丢失更新与空白 sourceQuoteId 归一化
                verifyOrderForUpdateNoStaleL1CacheLostUpdate(orderRepo, txManager, refs, baseNow);
                verifyCheckoutQuoteNoStaleL1CacheConsumedRead(quoteRepo, txManager, refs, baseNow);
                verifyCartNoStaleL1CacheCrossLookup(cartRepo, txManager, refs);
                verifyBlankSourceQuoteIdNormalizedToNull(orderRepo, refs, baseNow);
            } finally {
                TradeMysqlTestSupport.dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyCartRoundTripAndConstraints(
            MyBatisCartRelationalRepository cartRepo, TradeMysqlTestSupport.SeedRefs refs) {
        String owner = TradeMysqlTestSupport.userId(13);
        Cart initial = new Cart("cart_rt_01", 0, owner, List.of(
                new Cart.Item("lst_rt_1", refs.merchant1(), 8, 3L, true),
                new Cart.Item("lst_rt_2", refs.merchant2(), 2, 1L, false)));
        cartRepo.insert(initial);

        assertEquals(initial, cartRepo.findByOwnerId(owner).orElseThrow());
        assertEquals(initial, cartRepo.findById("cart_rt_01").orElseThrow());
        assertTrue(cartRepo.findByOwnerId("u_nonexistent").isEmpty());

        // uk_cart_owner 冲突必须映射为受控业务异常且不得泄露原始驱动文本
        BusinessException dupOwnerEx = assertThrows(
                BusinessException.class,
                () -> cartRepo.insert(new Cart("cart_rt_dup", 0, owner, List.of())));
        assertEquals(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code(), dupOwnerEx.code());
        assertNotNull(dupOwnerEx.getCause());
        assertFalse(dupOwnerEx.getCause().getMessage().contains(owner), "异常原因不得泄露业务键值");

        // 乐观锁更新与子表原子替换
        Cart updated = initial
                .change("lst_rt_1", refs.merchant1(), 12, 4L, true)
                .change("lst_rt_2", refs.merchant2(), 0, 1L, null);
        // 两次领域 change 推进 version，先按当前数据库版本 0 更新一次
        Cart singleStep = new Cart(initial.id(), 1, owner, updated.items());
        cartRepo.updateWithOptimisticLock(singleStep, 0L);
        Cart reloaded = cartRepo.findById("cart_rt_01").orElseThrow();
        assertEquals(1L, reloaded.version());
        assertEquals(1, reloaded.items().size());
        assertEquals(12, reloaded.items().get(0).quantity());

        // 过期版本更新抛 VERSION_CONFLICT
        BusinessException versionConflict = assertThrows(
                BusinessException.class,
                () -> cartRepo.updateWithOptimisticLock(singleStep, 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), versionConflict.code());
    }

    private static void verifyQuotationRoundTripCryptoAndIsolation(
            MyBatisQuotationRelationalRepository quotationRepo,
            DataSource rawPool,
            TradeMysqlTestSupport.SeedRefs refs) throws SQLException {
        String maxChineseMsg = "清".repeat(1000);
        Quotation q1 = new Quotation(
                "qt_rt_01", 0, refs.buyer1(), refs.merchant1(), refs.lot1(), 2L,
                "PIECE", 20, 40_000L, maxChineseMsg, QuotationState.REQUESTED.name(), null, null);
        Quotation q2 = new Quotation(
                "qt_rt_02", 0, refs.buyer2(), refs.merchant2(), refs.lot2(), 2L,
                "TAKE_ALL", 5, 80_000L, "第二个议价单留言", QuotationState.REQUESTED.name(), null, null);
        quotationRepo.insert(q1);
        quotationRepo.insert(q2);

        assertEquals(q1, quotationRepo.findById("qt_rt_01").orElseThrow());
        assertTrue(quotationRepo.findByIdAndMerchantId("qt_rt_01", refs.merchant1()).isPresent());
        assertTrue(quotationRepo.findByIdAndMerchantId("qt_rt_01", refs.merchant2()).isEmpty(), "跨商家查询必须返回空");
        assertTrue(quotationRepo.findByIdAndOwnerId("qt_rt_01", refs.buyer1()).isPresent());
        assertTrue(quotationRepo.findByIdAndOwnerId("qt_rt_01", refs.buyer2()).isEmpty(), "跨买家查询必须返回空");

        // 状态推进：REQUESTED -> ISSUED -> ACCEPTED -> CONSUMED
        Quotation issued = q1.issue(36_000L, refs.baseNow().plus(2, ChronoUnit.DAYS), refs.baseNow());
        quotationRepo.updateWithOptimisticLock(issued, 0L);
        Quotation accepted = issued.accept(refs.baseNow());
        quotationRepo.updateWithOptimisticLock(accepted, 1L);
        Quotation consumed = accepted.consume("ord_qt_unique_01");
        quotationRepo.updateWithOptimisticLock(consumed, 2L);
        assertEquals(consumed, quotationRepo.findById("qt_rt_01").orElseThrow());

        // uk_quotation_order_id 冲突必须映射为 QUOTE_ALREADY_USED
        Quotation q2Issued = q2.issue(75_000L, refs.baseNow().plus(2, ChronoUnit.DAYS), refs.baseNow());
        quotationRepo.updateWithOptimisticLock(q2Issued, 0L);
        Quotation q2Accepted = q2Issued.accept(refs.baseNow());
        quotationRepo.updateWithOptimisticLock(q2Accepted, 1L);
        BusinessException dupOrderEx = assertThrows(
                BusinessException.class,
                () -> quotationRepo.updateWithOptimisticLock(q2Accepted.consume("ord_qt_unique_01"), 2L));
        assertEquals(QuotationErrorCode.QUOTE_ALREADY_USED.code(), dupOrderEx.code());

        // 列表查询验证
        assertFalse(quotationRepo.listByOwnerAndState(refs.buyer1(), QuotationState.CONSUMED, 10).isEmpty());
        assertFalse(quotationRepo.listByMerchantAndState(refs.merchant1(), null, 10).isEmpty());
        assertFalse(quotationRepo.listByLotAndState(refs.lot1(), QuotationState.CONSUMED, 10).isEmpty());

        // 跨行密文搬运攻击：将 qt_rt_02.message_enc 搬到 qt_rt_01.message_enc，AAD 必须拦截
        String q2Cipher = readStringColumn(rawPool, "SELECT message_enc FROM quotation WHERE id = ?", "qt_rt_02");
        String q1CipherBackup = readStringColumn(rawPool, "SELECT message_enc FROM quotation WHERE id = ?", "qt_rt_01");
        updateStringColumn(rawPool, "UPDATE quotation SET message_enc = ? WHERE id = ?", q2Cipher, "qt_rt_01");
        try {
            FieldCryptoException aadEx = assertThrows(
                    FieldCryptoException.class, () -> quotationRepo.findById("qt_rt_01"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
        } finally {
            updateStringColumn(rawPool, "UPDATE quotation SET message_enc = ? WHERE id = ?", q1CipherBackup,
                    "qt_rt_01");
        }
    }

    private static void verifyAppointmentRoundTripCryptoAndIsolation(
            MyBatisAppointmentRelationalRepository appointmentRepo,
            DataSource rawPool,
            TradeMysqlTestSupport.SeedRefs refs) throws SQLException {
        String longMessage = "预".repeat(800);
        String longReply = "欢".repeat(1000);
        Appointment a1 = new Appointment(
                "apt_rt_01", 0, refs.buyer1(), refs.merchant1(), refs.lot1(),
                refs.baseNow().plus(4, ChronoUnit.HOURS), longMessage, AppointmentState.REQUESTED.name(), null);
        Appointment a2 = new Appointment(
                "apt_rt_02", 0, refs.buyer2(), refs.merchant2(), refs.lot2(),
                refs.baseNow().plus(5, ChronoUnit.HOURS), "另一条预约留言", AppointmentState.REQUESTED.name(), null);
        appointmentRepo.insert(a1);
        appointmentRepo.insert(a2);

        Appointment loadedInitial = appointmentRepo.findById("apt_rt_01").orElseThrow();
        assertEquals(a1, loadedInitial);
        assertNull(loadedInitial.reply());
        assertTrue(appointmentRepo.findByIdAndMerchantId("apt_rt_01", refs.merchant2()).isEmpty());
        assertTrue(appointmentRepo.findByIdAndOwnerId("apt_rt_01", refs.buyer2()).isEmpty());

        Appointment replied = loadedInitial.respond(true, longReply);
        appointmentRepo.updateWithOptimisticLock(replied, 0L);
        assertEquals(replied, appointmentRepo.findById("apt_rt_01").orElseThrow());
        assertFalse(appointmentRepo.listByMerchantAndState(refs.merchant1(), AppointmentState.ACCEPTED, 10).isEmpty());
        assertFalse(appointmentRepo.listByOwnerAndState(refs.buyer1(), null, 10).isEmpty());

        // 跨列密文搬运攻击：把同行的 message_enc 覆盖到 reply_enc，AAD(columnName) 必须拦截
        String msgEnc = readStringColumn(rawPool, "SELECT message_enc FROM appointment WHERE id = ?", "apt_rt_01");
        String replyBackup = readStringColumn(rawPool, "SELECT reply_enc FROM appointment WHERE id = ?", "apt_rt_01");
        updateStringColumn(rawPool, "UPDATE appointment SET reply_enc = ? WHERE id = ?", msgEnc, "apt_rt_01");
        try {
            FieldCryptoException colSwapEx = assertThrows(
                    FieldCryptoException.class, () -> appointmentRepo.findById("apt_rt_01"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, colSwapEx.errorCode());
        } finally {
            updateStringColumn(rawPool, "UPDATE appointment SET reply_enc = ? WHERE id = ?", replyBackup, "apt_rt_01");
        }
    }

    private static void verifyCheckoutQuoteRoundTripCryptoAndLocking(
            MyBatisCheckoutQuoteRelationalRepository quoteRepo,
            TradeTransactionManager txManager,
            DataSource rawPool,
            TradeMysqlTestSupport.SeedRefs refs) throws Exception {
        // 场景 1：SHIP + 满长中文密文 + 双行（自营仓 + 供应商代发含内部成本）+ 空 pickupPointPhone
        OrderLine warehouseLine = new OrderLine(
                "line_1_w", "lst_w1", "stk_w1", 7L, "公司仓现货棉服",
                5, 25_000L, "SKU_TIER_5", "{\"grade\":\"A\",\"origin\":\"杭州\"}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        OrderLine dropshipLine = new OrderLine(
                "line_2_d", "lst_d2", "stk_d2", 9L, "供应商代发羽绒服",
                3, 30_000L, "MIXED_GROUP_1", "{\"grade\":\"A+\"}", "qt_rt_01",
                FulfillmentMode.SUPPLIER_DROPSHIP, "sup_001", "SUP-SKU-88", 21_500L);
        List<LinePricing> breakdown = List.of(
                new LinePricing("line_1_w", "lst_w1", MarketScene.WHOLESALE.name(), "TIER_5",
                        5, 5, 1, 5, 5_000L, 25_000L, "", false, "满 5 件 50 元"),
                new LinePricing("line_2_d", "lst_d2", MarketScene.WHOLESALE.name(), "MIXED_WAIVE",
                        3, 10, 1, 3, 10_000L, 30_000L, "mix_g1", true, "混批豁免单品起订量"));
        Delivery maxChineseShip = new Delivery(
                DeliveryMethod.SHIP,
                "收".repeat(80),
                "13800138000",
                "地".repeat(500));
        CheckoutQuote shipQuote = new CheckoutQuote(
                "cq_rt_ship", 0, refs.buyer1(), refs.merchant1(), MarketScene.WHOLESALE.name(),
                List.of(warehouseLine, dropshipLine), breakdown, maxChineseShip,
                55_000L, 1_500L, 56_500L,
                Map.of("listing:lst_w1", 7L, "listing:lst_d2", 9L, "mixed:mix_g1", 3L),
                "收款主体-" + "钱".repeat(60),
                refs.baseNow().plus(30, ChronoUnit.MINUTES),
                true,
                "FACTORY");
        quoteRepo.insert(shipQuote, refs.baseNow());

        CheckoutQuote reloadedShip = quoteRepo.findById("cq_rt_ship").orElseThrow();
        assertEquals(shipQuote, reloadedShip);
        assertTrue(quoteRepo.findByIdAndOwnerId("cq_rt_ship", refs.buyer1()).isPresent());
        assertTrue(quoteRepo.findByIdAndOwnerId("cq_rt_ship", refs.buyer2()).isEmpty(), "跨买家查询必须返回空");
        assertTrue(quoteRepo.findConsumedOrderId("cq_rt_ship").isEmpty());

        // 场景 2：PICKUP + 自提点电话密文 + 空地址 + 空 pricingBreakdown 边界往返
        Delivery pickupDelivery = new Delivery(
                DeliveryMethod.PICKUP, "王自提", "13911112222", "",
                "pp_001", "临平总仓自提点", "0571-88889999", "09:00-18:00");
        CheckoutQuote pickupQuote = new CheckoutQuote(
                "cq_rt_pickup", 0, refs.buyer1(), refs.merchant1(), MarketScene.CLEARANCE.name(),
                List.of(warehouseLine), List.of(), pickupDelivery,
                25_000L, 0L, 25_000L, Map.of("clearance:lot_001", 1L),
                "PAYEE_PICKUP_01", refs.baseNow().plus(20, ChronoUnit.MINUTES), false, "SELF_OPERATED");
        quoteRepo.insert(pickupQuote, refs.baseNow().plusSeconds(1));
        assertEquals(pickupQuote, quoteRepo.findById("cq_rt_pickup").orElseThrow());

        // 跨列/跨行 AAD 密文搬运拦截（5 个加密列中的 receiver_enc <-> payee_ref_enc）
        String receiverEnc = readStringColumn(rawPool, "SELECT receiver_enc FROM checkout_quote WHERE id = ?",
                "cq_rt_ship");
        String payeeBackup = readStringColumn(rawPool, "SELECT payee_ref_enc FROM checkout_quote WHERE id = ?",
                "cq_rt_ship");
        updateStringColumn(rawPool, "UPDATE checkout_quote SET payee_ref_enc = ? WHERE id = ?", receiverEnc,
                "cq_rt_ship");
        try {
            FieldCryptoException swapEx = assertThrows(
                    FieldCryptoException.class, () -> quoteRepo.findById("cq_rt_ship"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, swapEx.errorCode());
        } finally {
            updateStringColumn(rawPool, "UPDATE checkout_quote SET payee_ref_enc = ? WHERE id = ?", payeeBackup,
                    "cq_rt_ship");
        }

        // 验证 findByIdForUpdate 在写事务内真实持有 InnoDB 行锁
        var lockAcquired = new CountDownLatch(1);
        var releaseLock = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> holder = executor.submit(() -> txManager.runInWriteTransaction(() -> {
                assertTrue(quoteRepo.findByIdForUpdate("cq_rt_pickup").isPresent());
                lockAcquired.countDown();
                try {
                    assertTrue(releaseLock.await(5, TimeUnit.SECONDS));
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
                quoteRepo.markConsumedWithOptimisticLock("cq_rt_pickup", "ord_for_update_01", 0L);
            }));
            assertTrue(lockAcquired.await(5, TimeUnit.SECONDS));
            Future<CheckoutQuote> waiter = executor.submit(() -> txManager
                    .executeInWriteTransaction(() -> quoteRepo.findByIdForUpdate("cq_rt_pickup").orElseThrow()));
            Thread.sleep(150);
            assertFalse(waiter.isDone(), "线程 2 应被 InnoDB FOR UPDATE 行锁阻塞直至线程 1 提交");
            releaseLock.countDown();
            holder.get(5, TimeUnit.SECONDS);
            CheckoutQuote afterCommit = waiter.get(5, TimeUnit.SECONDS);
            assertEquals(1L, afterCommit.version(), "线程 2 解锁后应立即读到提交后的最新版本 1");
            assertEquals("ord_for_update_01", quoteRepo.findConsumedOrderId("cq_rt_pickup").orElseThrow());
        } finally {
            executor.shutdownNow();
        }

        // uk_checkout_quote_order 唯一约束防重：另一快照绑定相同 consumed_order_id 必须报错
        BusinessException dupConsumedOrder = assertThrows(
                BusinessException.class,
                () -> quoteRepo.markConsumedWithOptimisticLock("cq_rt_ship", "ord_for_update_01", 0L));
        assertEquals(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code(), dupConsumedOrder.code());

        // 空 quoteId / consumedOrderId 必须返回 INVALID_QUOTE_BINDING
        BusinessException blankBindingEx = assertThrows(
                BusinessException.class,
                () -> quoteRepo.markConsumedWithOptimisticLock("cq_rt_ship", "   ", 0L));
        assertEquals(QuotationErrorCode.INVALID_QUOTE_BINDING.code(), blankBindingEx.code());
    }

    private static void verifyTradeOrderRoundTripLedgerCryptoAndPhoneSearch(
            MyBatisTradeOrderRelationalRepository orderRepo,
            DataSource rawPool,
            TradeMysqlTestSupport.SeedRefs refs) throws SQLException {
        OrderLine line1 = new OrderLine(
                "line_a", "lst_a", "stk_a", 4L, "大宗批发纯棉 T 恤",
                10, 100_000L, "SKU_TIER_10", "{\"condition\":\"BRAND_NEW\"}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        OrderLine line2 = new OrderLine(
                "line_b", "lst_b", "stk_b", 5L, "代发工装夹克",
                6, 60_000L, "SKU_TIER_5", "{\"condition\":\"BRAND_NEW\"}", "qt_rt_01",
                FulfillmentMode.SUPPLIER_DROPSHIP, "sup_002", "JK-2026", 42_000L);
        Delivery delivery = new Delivery(
                DeliveryMethod.PICKUP,
                "周老板",
                "138-6666-7777",
                "浙江省义乌市国际商贸城四区",
                "pp_yw_01",
                "义乌四区自提点",
                "0579-85556666",
                "08:30-17:30");
        Instant createdAt = refs.baseNow().minus(2, ChronoUnit.HOURS);
        Instant expiresAt = refs.baseNow().plus(2, ChronoUnit.HOURS);
        TradeOrder order = new TradeOrder(
                "ord_rt_01", 0, refs.buyer1(), refs.merchant1(), MarketScene.WHOLESALE.name(),
                List.of(line1, line2), 160_000L, 2_000L, 162_000L, delivery,
                "PAYEE_ORDER_01", TradeOrderState.PENDING_PAYMENT.name(), OrderPaymentState.UNPAID.name(),
                Map.of(), Map.of(), RefundBudget.empty(), createdAt, expiresAt, "MERCHANT");
        orderRepo.insert(order, "cq_unique_rt_01", null);

        assertEquals(order, orderRepo.findById("ord_rt_01").orElseThrow());
        assertEquals(order, orderRepo.findBySourceQuoteId("cq_unique_rt_01").orElseThrow());
        assertTrue(orderRepo.findByIdAndMerchantId("ord_rt_01", refs.merchant1()).isPresent());
        assertTrue(orderRepo.findByIdAndMerchantId("ord_rt_01", refs.merchant2()).isEmpty(), "跨商家查询必须返回空");
        assertTrue(orderRepo.findByIdAndOwnerId("ord_rt_01", refs.buyer1()).isPresent());
        assertTrue(orderRepo.findByIdAndOwnerId("ord_rt_01", refs.buyer2()).isEmpty(), "跨买家查询必须返回空");

        // 手机号盲索引检索：归一化去连字符/空格后精确命中，纯分隔符输入安全返回空列表
        List<TradeOrder> byPhone = orderRepo.findByReceiverPhone("13866667777", 10);
        assertEquals(1, byPhone.size());
        assertEquals("ord_rt_01", byPhone.get(0).id());
        assertTrue(orderRepo.findByReceiverPhone("13999990000", 10).isEmpty());
        assertTrue(orderRepo.findByReceiverPhone("---", 10).isEmpty());
        assertTrue(orderRepo.findByReceiverPhone(" - - ", 10).isEmpty());

        // uk_trade_order_source_quote 重复转单映射受控异常（不泄露明文 quoteId）
        TradeOrder duplicateSourceOrder = new TradeOrder(
                "ord_rt_dup_src", 0, refs.buyer1(), refs.merchant1(), MarketScene.WHOLESALE.name(),
                List.of(line1), 100_000L, 1_000L, 101_000L, delivery,
                "PAYEE_ORDER_01", TradeOrderState.PENDING_PAYMENT.name(), OrderPaymentState.UNPAID.name(),
                Map.of(), Map.of(), RefundBudget.empty(), createdAt, expiresAt, "MERCHANT");
        BusinessException dupSrcEx = assertThrows(
                BusinessException.class,
                () -> orderRepo.insert(duplicateSourceOrder, "cq_unique_rt_01", null));
        assertEquals(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code(), dupSrcEx.code());
        assertFalse(dupSrcEx.getCause().getMessage().contains("cq_unique_rt_01"), "异常不得透传唯一键明文");

        // 推进支付 -> 发货 -> 部分签收 -> 多池退款预算账本全字段（全部 12 项预算/金额/履约列）完整往返
        TradeOrder paidOrder = order.paid();
        orderRepo.updateWithOptimisticLock(paidOrder, 0L, refs.baseNow().minus(90, ChronoUnit.MINUTES));
        TradeOrder shippedOrder = paidOrder.ship(Map.of("line_a", 7, "line_b", 4));
        orderRepo.updateWithOptimisticLock(shippedOrder, 1L);
        TradeOrder receivedOrder = shippedOrder.receiveDelta(Map.of("line_a", 3, "line_b", 2));
        orderRepo.updateWithOptimisticLock(receivedOrder, 2L);

        // 构造覆盖全部多池退款预算列的非零状态：
        // line_a: qty=10, shipped=7, received=3, unshippedRefunded=2, inTransitRefunded=1, paidQty=3(30000), heldQty=1(10000)
        // line_b: qty=6, shipped=4, received=2, unshippedRefunded=1, inTransitRefunded=1, paidQty=2(20000), heldQty=1(10000)
        // freight: total=2000, freightHeld=500, freightPaid=700
        RefundBudget fullLedger = new RefundBudget(
                Map.of("line_a", 1, "line_b", 1),
                Map.of("line_a", 3, "line_b", 2),
                Map.of("line_a", 10_000L, "line_b", 10_000L),
                Map.of("line_a", 30_000L, "line_b", 20_000L),
                500L,
                700L,
                Map.of("line_a", 2, "line_b", 1),
                Map.of("line_a", 1, "line_b", 1));
        TradeOrder ledgerOrder = receivedOrder.budget(fullLedger);
        orderRepo.updateWithOptimisticLock(ledgerOrder, 3L);

        TradeOrder reloadedLedger = orderRepo.findById("ord_rt_01").orElseThrow();
        assertEquals(ledgerOrder, reloadedLedger, "多行 OrderLine 与全部多池退款预算列必须 100% 无损往返");
        assertEquals(4L, reloadedLedger.version());
        assertEquals(500L, reloadedLedger.refundBudget().freightHeld());
        assertEquals(700L, reloadedLedger.refundBudget().freightPaid());
        assertEquals(2, reloadedLedger.refundBudget().unshippedRefundedQty().get("line_a"));
        assertEquals(1, reloadedLedger.refundBudget().inTransitRefundedQty().get("line_a"));
        assertEquals(1, reloadedLedger.refundBudget().heldQty().get("line_b"));
        assertEquals(20_000L, reloadedLedger.refundBudget().paidCents().get("line_b"));

        // 校验首次写入的 paid_at 未被后续无 paidAt 更新覆盖
        String paidAtDb = readStringColumn(rawPool,
                "SELECT DATE_FORMAT(paid_at, '%Y-%m-%d %H:%i:%s') FROM trade_order WHERE id = ?", "ord_rt_01");
        assertNotNull(paidAtDb);

        // 跨列 AAD 密文搬运攻击：将 phone_enc 搬运到 pickup_point_phone_enc
        String phoneEnc = readStringColumn(rawPool, "SELECT phone_enc FROM trade_order WHERE id = ?", "ord_rt_01");
        String pickupPhoneBackup = readStringColumn(rawPool,
                "SELECT pickup_point_phone_enc FROM trade_order WHERE id = ?", "ord_rt_01");
        updateStringColumn(rawPool, "UPDATE trade_order SET pickup_point_phone_enc = ? WHERE id = ?", phoneEnc,
                "ord_rt_01");
        try {
            FieldCryptoException aadEx = assertThrows(
                    FieldCryptoException.class, () -> orderRepo.findById("ord_rt_01"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
        } finally {
            updateStringColumn(rawPool, "UPDATE trade_order SET pickup_point_phone_enc = ? WHERE id = ?",
                    pickupPhoneBackup, "ord_rt_01");
        }
    }

    private static void verifyConcurrentCheckoutQuoteConsumption(
            MyBatisCheckoutQuoteRelationalRepository quoteRepo,
            MyBatisTradeOrderRelationalRepository orderRepo,
            TradeTransactionManager txManager,
            TradeMysqlTestSupport.SeedRefs refs) throws Exception {
        String quoteId = "cq_race_8t";
        CheckoutQuote quote = TradeMysqlTestSupport.buildSampleQuote(
                quoteId, refs.buyer1(), refs.merchant1(), refs.baseNow().plus(1, ChronoUnit.HOURS), false);
        quoteRepo.insert(quote, refs.baseNow());
        CheckoutQuote snapshotBeforeRace = quoteRepo.findById(quoteId).orElseThrow();
        assertEquals(0L, snapshotBeforeRace.version());

        int threads = 8;
        var barrier = new CyclicBarrier(threads);
        var consumePassedCount = new AtomicInteger();
        var winners = new CopyOnWriteArrayList<String>();
        var failures = new CopyOnWriteArrayList<String>();
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            var futures = new ArrayList<Future<?>>(threads);
            for (int i = 0; i < threads; i++) {
                final String candidateOrderId = "ord_race_cq_" + i;
                futures.add(pool.submit(() -> {
                    try {
                        barrier.await(10, TimeUnit.SECONDS);
                        txManager.runInWriteTransaction(() -> {
                            quoteRepo.markConsumedWithOptimisticLock(
                                    snapshotBeforeRace, candidateOrderId, snapshotBeforeRace.version());
                            consumePassedCount.incrementAndGet();
                            TradeOrder order = TradeMysqlTestSupport.buildSampleOrder(
                                    candidateOrderId,
                                    refs.buyer1(),
                                    refs.merchant1(),
                                    TradeOrderState.PENDING_PAYMENT,
                                    OrderPaymentState.UNPAID,
                                    25_000L,
                                    1_200L,
                                    "13800138999",
                                    refs.baseNow(),
                                    refs.baseNow().plus(2, ChronoUnit.HOURS));
                            orderRepo.insert(order, quoteId, null);
                        });
                        winners.add(candidateOrderId);
                    } catch (BusinessException ex) {
                        failures.add(ex.code());
                    } catch (Exception ex) {
                        throw new RuntimeException(ex);
                    }
                }));
            }
            for (Future<?> f : futures) {
                f.get(15, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertEquals(1, consumePassedCount.get(), "markConsumedWithOptimisticLock 在 8 线程并发下只允许精确 1 次放行");
        assertEquals(1, winners.size(), "8 线程并发转单必须精确 1 胜");
        assertEquals(7, failures.size(), "8 线程并发转单必须精确 7 败");
        for (String code : failures) {
            assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), code, "失败线程应均被乐观锁/未消费守卫拦截");
        }
        String winningOrderId = winners.get(0);
        assertEquals(winningOrderId, quoteRepo.findConsumedOrderId(quoteId).orElseThrow());
        TradeOrder created = orderRepo.findBySourceQuoteId(quoteId).orElseThrow();
        assertEquals(winningOrderId, created.id());
    }

    private static void verifyConcurrentQuotationConsumption(
            MyBatisQuotationRelationalRepository quotationRepo,
            TradeMysqlTestSupport.SeedRefs refs) throws Exception {
        String quotationId = "qt_race_8t";
        Quotation initial = new Quotation(
                quotationId, 0, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 15, 30_000L, "并发防重消费测试议价单", QuotationState.REQUESTED.name(), null, null);
        quotationRepo.insert(initial);
        Quotation issued = initial.issue(28_000L, refs.baseNow().plus(2, ChronoUnit.DAYS), refs.baseNow());
        quotationRepo.updateWithOptimisticLock(issued, 0L);
        Quotation accepted = issued.accept(refs.baseNow());
        quotationRepo.updateWithOptimisticLock(accepted, 1L);

        Quotation snapshotBeforeRace = quotationRepo.findById(quotationId).orElseThrow();
        assertEquals(2L, snapshotBeforeRace.version());

        int threads = 8;
        var barrier = new CyclicBarrier(threads);
        var winners = new CopyOnWriteArrayList<String>();
        var failures = new CopyOnWriteArrayList<String>();
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            var futures = new ArrayList<Future<?>>(threads);
            for (int i = 0; i < threads; i++) {
                final String candidateOrderId = "ord_race_qt_" + i;
                futures.add(pool.submit(() -> {
                    try {
                        barrier.await(10, TimeUnit.SECONDS);
                        Quotation consumed = snapshotBeforeRace.consume(candidateOrderId);
                        quotationRepo.updateWithOptimisticLock(consumed, snapshotBeforeRace.version());
                        winners.add(candidateOrderId);
                    } catch (BusinessException ex) {
                        failures.add(ex.code());
                    } catch (Exception ex) {
                        throw new RuntimeException(ex);
                    }
                }));
            }
            for (Future<?> f : futures) {
                f.get(15, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertEquals(1, winners.size(), "Quotation 8 线程并发转单消费必须精确 1 胜");
        assertEquals(7, failures.size(), "Quotation 8 线程并发转单消费必须精确 7 败");
        for (String code : failures) {
            assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), code);
        }
        Quotation finalState = quotationRepo.findById(quotationId).orElseThrow();
        assertEquals(QuotationState.CONSUMED, finalState.stateEnum());
        assertEquals(3L, finalState.version());
        assertEquals(winners.get(0), finalState.orderId());
    }

    private static void verifyDatabaseCheckConservationConstraints(
            DataSource rawPool, TradeMysqlTestSupport.SeedRefs refs, Instant baseNow) throws SQLException {
        var nowUtc = TradeMyBatisSupport.toUtcDateTime(baseNow);
        var expiresUtc = TradeMyBatisSupport.toUtcDateTime(baseNow.plus(2, ChronoUnit.HOURS));
        try (Connection conn = rawPool.getConnection()) {
            // 1) ck_trade_order_amounts：金额不等式（total != goods + freight）与运费超额退款均被 MySQL 8.0 CHECK 拦截（3819）
            SQLException badOrderTotal = assertThrows(SQLException.class, () -> {
                try (PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO trade_order (
                            id, version, owner_id, merchant_id, scene, seller_type, source_quote_id,
                            goods_cents, freight_cents, total_cents, freight_held_cents, freight_paid_cents,
                            delivery_method, receiver_enc, phone_enc, phone_bidx, address_enc,
                            pickup_point_id, pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                            payee_ref_enc, state, payment_state, paid_at, created_at, expires_at, updated_at
                        ) VALUES (
                            'ord_chk_bad1', 0, ?, ?, 'WHOLESALE', 'MERCHANT', NULL,
                            10000, 500, 99999, 0, 0,
                            'SHIP', 'v1:k2:a', 'v1:k2:b', ?, 'v1:k2:c',
                            '', '', NULL, '', 'v1:k2:d',
                            'PENDING_PAYMENT', 'UNPAID', NULL, ?, ?, ?
                        )
                        """)) {
                    ps.setString(1, refs.buyer1());
                    ps.setString(2, refs.merchant1());
                    ps.setString(3, "a".repeat(64));
                    ps.setObject(4, nowUtc);
                    ps.setObject(5, expiresUtc);
                    ps.setObject(6, nowUtc);
                    ps.executeUpdate();
                }
            });
            assertEquals(3819, badOrderTotal.getErrorCode(), "ck_trade_order_amounts 必须拦截非法总额写入");
            assertEquals(
                    CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code(),
                    ((BusinessException) TradeSqlExceptionTranslator.translate(badOrderTotal)).code());

            SQLException badFreightOverRefund = assertThrows(SQLException.class, () -> {
                try (PreparedStatement ps = conn.prepareStatement("""
                        UPDATE trade_order
                        SET freight_held_cents = 1500, freight_paid_cents = 1000
                        WHERE id = 'ord_rt_01'
                        """)) {
                    ps.executeUpdate();
                }
            });
            assertEquals(3819, badFreightOverRefund.getErrorCode(), "ck_trade_order_amounts 必须拦截超额运费退款冻结");

            // 2) ck_order_line_conservation：超额发货与超额退款金额必须被 MySQL 8.0 CHECK 拦截（3819）
            SQLException badOverShip = assertThrows(SQLException.class, () -> {
                try (PreparedStatement ps = conn.prepareStatement("""
                        UPDATE trade_order_line
                        SET shipped_qty = 9, unshipped_refunded_qty = 2
                        WHERE order_id = 'ord_rt_01' AND line_id = 'line_a'
                        """)) {
                    ps.executeUpdate();
                }
            });
            assertEquals(3819, badOverShip.getErrorCode(),
                    "ck_order_line_conservation 必须拦截 shipped + unshipped_refunded > quantity");

            SQLException badOverRefundCents = assertThrows(SQLException.class, () -> {
                try (PreparedStatement ps = conn.prepareStatement("""
                        UPDATE trade_order_line
                        SET held_cents = 70000, paid_refund_cents = 40000
                        WHERE order_id = 'ord_rt_01' AND line_id = 'line_a'
                        """)) {
                    ps.executeUpdate();
                }
            });
            assertEquals(3819, badOverRefundCents.getErrorCode(),
                    "ck_order_line_conservation 必须拦截 held_cents + paid_refund_cents > goods_cents");
        }
    }

    private static void verifyDashboardSummaryAndKeysetPagination(
            MyBatisCheckoutQuoteRelationalRepository quoteRepo,
            MyBatisTradeOrderRelationalRepository orderRepo,
            TradeMysqlTestSupport.StatementCountingDataSource countingDs,
            DataSource rawPool,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            Instant baseNow) throws SQLException {
        // 1) 7 日看板汇总（商家与平台）：精确值 + 单条 SQL 断言 + 零命中空窗口断言
        countingDs.reset();
        PaidOrderWindowSummary merchantSummary = orderRepo.summarizePaidOrdersByWindow(
                anchor.merchantId(), anchor.windowFrom(), anchor.windowTo());
        assertEquals(1, countingDs.count(), "商家看板汇总必须由单条覆盖索引 SQL 完成");
        // 加上此前 verifyTradeOrderRoundTripLedgerCryptoAndPhoneSearch 中写入的一单 ord_rt_01（total=162000，paidAt 在 7 日内）
        assertEquals(anchor.expectedMerchantPaidCount() + 1L, merchantSummary.paidOrderCount());
        assertEquals(anchor.expectedMerchantPaidGmv() + 162_000L, merchantSummary.paidGmvCents());

        countingDs.reset();
        PaidOrderWindowSummary platformSummary = orderRepo.summarizePaidOrdersByWindow(
                null, anchor.windowFrom(), anchor.windowTo());
        assertEquals(1, countingDs.count(), "平台看板汇总必须由单条覆盖索引 SQL 完成");
        assertEquals(anchor.expectedPlatformPaidCount() + 1L, platformSummary.paidOrderCount());
        assertEquals(anchor.expectedPlatformPaidGmv() + 162_000L, platformSummary.paidGmvCents());

        Instant futureFrom = baseNow.plus(30, ChronoUnit.DAYS);
        Instant futureTo = baseNow.plus(37, ChronoUnit.DAYS);
        assertEquals(
                new PaidOrderWindowSummary(0L, 0L),
                orderRepo.summarizePaidOrdersByWindow(anchor.merchantId(), futureFrom, futureTo));
        assertEquals(
                new PaidOrderWindowSummary(0L, 0L),
                orderRepo.summarizePaidOrdersByWindow(null, futureFrom, futureTo));

        // 2) TradeOrder 商家/买家/状态三套游标分页：全量遍历精确总行数零漏行重行 + 单页恒定 ≤ 2 条 SQL
        int merchantTotal = countRows(rawPool, "SELECT COUNT(*) FROM trade_order WHERE merchant_id = ?",
                anchor.merchantId());
        verifyOrderKeysetTraversal(
                countingDs,
                (beforeTime, beforeId, size) -> orderRepo.listByMerchantKeyset(
                        anchor.merchantId(), null, beforeTime, beforeId, size),
                7,
                merchantTotal);
        int ownerActiveTotal = countRows(
                rawPool,
                "SELECT COUNT(*) FROM trade_order WHERE owner_id = ? AND state = 'ACTIVE'",
                anchor.ownerId());
        verifyOrderKeysetTraversal(
                countingDs,
                (beforeTime, beforeId, size) -> orderRepo.listByOwnerKeyset(
                        anchor.ownerId(), TradeOrderState.ACTIVE, beforeTime, beforeId, size),
                2,
                ownerActiveTotal);
        int ownerTotal = countRows(rawPool, "SELECT COUNT(*) FROM trade_order WHERE owner_id = ?", anchor.ownerId());
        verifyOrderKeysetTraversal(
                countingDs,
                (beforeTime, beforeId, size) -> orderRepo.listByOwnerKeyset(
                        anchor.ownerId(), null, beforeTime, beforeId, size),
                7,
                ownerTotal);
        int pendingTotal = countRows(
                rawPool, "SELECT COUNT(*) FROM trade_order WHERE state = ?", TradeOrderState.PENDING_PAYMENT.name());
        verifyOrderKeysetTraversal(
                countingDs,
                (beforeTime, beforeId, size) -> orderRepo.listByStateKeyset(
                        TradeOrderState.PENDING_PAYMENT, beforeTime, beforeId, size),
                9,
                pendingTotal);

        // 3) CheckoutQuote 买家视角游标分页：全量遍历无漏行重行
        Set<String> seenQuoteIds = new LinkedHashSet<>();
        Instant qCursorTime = null;
        String qCursorId = null;
        int pages = 0;
        while (true) {
            KeysetPage<CheckoutQuoteEntry> page = quoteRepo.listByOwnerKeyset(
                    anchor.ownerId(), qCursorTime, qCursorId, 3);
            pages++;
            for (CheckoutQuoteEntry entry : page.items()) {
                assertTrue(seenQuoteIds.add(entry.quote().id()), "CheckoutQuote 游标分页不得重复: " + entry.quote().id());
            }
            if (!page.hasMore()) {
                assertNull(page.nextCursor());
                break;
            }
            assertNotNull(page.nextCursor());
            qCursorTime = page.nextCursor().createdAt();
            qCursorId = page.nextCursor().id();
        }
        int ownerQuotesTotal = countRows(
                rawPool, "SELECT COUNT(*) FROM checkout_quote WHERE owner_id = ?", anchor.ownerId());
        assertEquals(ownerQuotesTotal, seenQuoteIds.size(), "CheckoutQuote 游标分页必须零漏行");
        assertTrue(pages >= 3, "应跨多页完整遍历买家全部结算快照");

        // 4) 超时待支付订单扫描验证（严格 expiresAt < baseNow）
        List<TradeOrder> expiredPending = orderRepo.listExpiredPendingOrders(baseNow, 50);
        assertFalse(expiredPending.isEmpty(), "应检出已过期的 PENDING_PAYMENT 订单");
        for (TradeOrder expired : expiredPending) {
            assertEquals(TradeOrderState.PENDING_PAYMENT, expired.stateEnum());
            assertTrue(expired.expiresAt().isBefore(baseNow), "超时待支付订单必须严格满足 expiresAt < now");
            assertFalse(expired.acceptsPaymentAt(baseNow), "被判定为超时的订单在 now 时刻不得仍可支付");
        }
    }

    private static void verifyOrderKeysetTraversal(
            TradeMysqlTestSupport.StatementCountingDataSource countingDs,
            OrderPageFetcher fetcher,
            int pageSize,
            int expectedTotalRows) {
        Set<String> seenIds = new LinkedHashSet<>();
        Instant cursorTime = null;
        String cursorId = null;
        Instant prevTime = null;
        String prevId = null;
        int pageCount = 0;

        while (true) {
            countingDs.reset();
            KeysetPage<TradeOrder> page = fetcher.fetch(cursorTime, cursorId, pageSize);
            assertTrue(countingDs.count() <= 2, "订单游标分页单页 SQL 必须恒定 ≤ 2 条，实际=" + countingDs.count());
            pageCount++;
            for (TradeOrder order : page.items()) {
                assertTrue(seenIds.add(order.id()), "订单游标分页不得出现重复行: " + order.id());
                assertFalse(order.lines().isEmpty(), "每笔订单必须同快照完整拼装订单行");
                if (prevTime != null) {
                    boolean strictlyDescending = order.createdAt().isBefore(prevTime)
                            || (order.createdAt().equals(prevTime) && order.id().compareTo(prevId) < 0);
                    assertTrue(strictlyDescending, "订单分页必须严格按 (created_at DESC, id DESC) 单调递减");
                }
                prevTime = order.createdAt();
                prevId = order.id();
            }
            if (!page.hasMore()) {
                assertNull(page.nextCursor());
                break;
            }
            assertNotNull(page.nextCursor());
            cursorTime = page.nextCursor().createdAt();
            cursorId = page.nextCursor().id();
        }
        assertEquals(expectedTotalRows, seenIds.size(), "订单游标分页必须与数据库精确总行数一致（零漏行零重行）");
        assertTrue(pageCount >= 2 && seenIds.size() > pageSize, "应至少跨 2 页验证游标翻页完整性");
    }

    private static void verifyExpiredUnconsumedCheckoutQuoteCleanup(
            MyBatisCheckoutQuoteRelationalRepository quoteRepo,
            DataSource rawPool,
            Instant baseNow) throws SQLException {
        int deleted = quoteRepo.deleteExpiredUnconsumedBefore(baseNow.minus(1, ChronoUnit.HOURS), 50);
        assertEquals(6, deleted, "应精确清理 6 条已过期且未消费的种子结算快照");
        assertTrue(quoteRepo.findById("cq_seed_001").isEmpty(), "过期未消费快照主表应被清理");
        int orphanLines = countRows(rawPool, "SELECT COUNT(*) FROM checkout_quote_line WHERE quote_id = ?",
                "cq_seed_001");
        assertEquals(0, orphanLines, "外键 ON DELETE CASCADE 应同步清除子表明细");
        assertTrue(quoteRepo.findById("cq_seed_010").isPresent(), "未过期快照不得被误删");
        assertTrue(quoteRepo.findById("cq_rt_pickup").isPresent(), "已消费快照不得被误删");
    }

    private static void verifyForUpdateGuardsAndOrderRowLock(
            MyBatisCheckoutQuoteRelationalRepository quoteRepo,
            MyBatisTradeOrderRelationalRepository orderRepo,
            TradeTransactionManager txManager,
            TradeMysqlTestSupport.SeedRefs refs) throws Exception {
        // 1) 无活跃写事务或处于只读快照内调用 findByIdForUpdate 必须 fail-fast 抛出 IllegalStateException
        assertThrows(IllegalStateException.class, () -> quoteRepo.findByIdForUpdate("cq_rt_pickup"));
        assertThrows(IllegalStateException.class, () -> orderRepo.findByIdForUpdate("ord_rt_01"));
        assertThrows(
                IllegalStateException.class,
                () -> txManager.executeInReadSnapshot(() -> quoteRepo.findByIdForUpdate("cq_rt_pickup")));
        assertThrows(
                IllegalStateException.class,
                () -> txManager.executeInReadSnapshot(() -> orderRepo.findByIdForUpdate("ord_rt_01")));

        // 2) orderRepo.findByIdForUpdate 在活跃写事务内真实阻塞并发写线程直至提交
        String lockOrderId = "ord_lock_guard_01";
        TradeOrder lockOrder = TradeMysqlTestSupport.buildSampleOrder(
                lockOrderId, refs.buyer1(), refs.merchant1(),
                TradeOrderState.PENDING_PAYMENT, OrderPaymentState.UNPAID,
                20_000L, 1_000L, "13800138777", refs.baseNow(), refs.baseNow().plus(2, ChronoUnit.HOURS));
        orderRepo.insert(lockOrder, "cq_lock_guard_01", null);

        var lockAcquired = new CountDownLatch(1);
        var releaseLock = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> holder = executor.submit(() -> txManager.runInWriteTransaction(() -> {
                TradeOrder locked = orderRepo.findByIdForUpdate(lockOrderId).orElseThrow();
                lockAcquired.countDown();
                try {
                    assertTrue(releaseLock.await(5, TimeUnit.SECONDS));
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
                orderRepo.updateWithOptimisticLock(locked.paid(), locked.version(), refs.baseNow());
            }));
            assertTrue(lockAcquired.await(5, TimeUnit.SECONDS));
            Future<TradeOrder> waiter = executor.submit(() -> txManager
                    .executeInWriteTransaction(() -> orderRepo.findByIdForUpdate(lockOrderId).orElseThrow()));
            Thread.sleep(150);
            assertFalse(waiter.isDone(), "线程 2 调用 orderRepo.findByIdForUpdate 必须被 InnoDB 行锁阻塞");
            releaseLock.countDown();
            holder.get(5, TimeUnit.SECONDS);
            TradeOrder afterUnlock = waiter.get(5, TimeUnit.SECONDS);
            assertEquals(1L, afterUnlock.version(), "线程 2 解锁后应读到提交后的最新版本 1");
            assertEquals(TradeOrderState.ACTIVE, afterUnlock.stateEnum());
        } finally {
            executor.shutdownNow();
        }
    }

    private static void verifyQuotationBindingAndStateGuards(
            MyBatisQuotationRelationalRepository quotationRepo,
            TradeMysqlTestSupport.SeedRefs refs) {
        // 1) insert 阶段：CONSUMED + 空 orderId 或非 CONSUMED + 非空 orderId 均必抛 INVALID_QUOTE_BINDING
        Quotation badConsumedInsert = new Quotation(
                "qt_bad_ins_1", 0, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 20_000L, "非法空订单消费", QuotationState.CONSUMED.name(),
                refs.baseNow().plus(1, ChronoUnit.DAYS), null);
        assertEquals(
                QuotationErrorCode.INVALID_QUOTE_BINDING.code(),
                assertThrows(BusinessException.class, () -> quotationRepo.insert(badConsumedInsert)).code());
        Quotation badRequestedInsert = new Quotation(
                "qt_bad_ins_2", 0, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 20_000L, "非法非消费带订单", QuotationState.REQUESTED.name(),
                null, "ord_should_not_exist");
        assertEquals(
                QuotationErrorCode.INVALID_QUOTE_BINDING.code(),
                assertThrows(BusinessException.class, () -> quotationRepo.insert(badRequestedInsert)).code());

        // 2) update 阶段：封堵空 orderId 穿透、跳过 ACCEPTED 态消费以及消费后回滚/二次消费
        Quotation q = new Quotation(
                "qt_guard_01", 0, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 20_000L, "状态与绑定守卫议价单", QuotationState.REQUESTED.name(), null, null);
        quotationRepo.insert(q);
        Quotation issued = q.issue(18_000L, refs.baseNow().plus(1, ChronoUnit.DAYS), refs.baseNow());
        quotationRepo.updateWithOptimisticLock(issued, 0L);

        // 尚在 ISSUED 态时直接伪造 CONSUMED 更新必须被 WHERE state = 'ACCEPTED' 拒绝
        Quotation skipAcceptConsume = new Quotation(
                "qt_guard_01", 2, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 18_000L, "跳过接受直接消费", QuotationState.CONSUMED.name(),
                issued.expiresAt(), "ord_skip_accept");
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(BusinessException.class,
                        () -> quotationRepo.updateWithOptimisticLock(skipAcceptConsume, 1L)).code());

        Quotation accepted = issued.accept(refs.baseNow());
        quotationRepo.updateWithOptimisticLock(accepted, 1L);

        // ACCEPTED -> CONSUMED 若 orderId 为 null 或空白，必须拒绝
        assertEquals(
                QuotationErrorCode.INVALID_QUOTE_BINDING.code(),
                assertThrows(BusinessException.class,
                        () -> quotationRepo.updateWithOptimisticLock(accepted.consume(null), 2L)).code());
        assertEquals(
                QuotationErrorCode.INVALID_QUOTE_BINDING.code(),
                assertThrows(BusinessException.class,
                        () -> quotationRepo.updateWithOptimisticLock(accepted.consume("   "), 2L)).code());

        // 非 CONSUMED 态传入非空 orderId 必须拒绝
        Quotation illegalOrderOnAccepted = new Quotation(
                "qt_guard_01", 3, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 18_000L, "非法绑定", QuotationState.ACCEPTED.name(),
                accepted.expiresAt(), "ord_illegal_bind");
        assertEquals(
                QuotationErrorCode.INVALID_QUOTE_BINDING.code(),
                assertThrows(BusinessException.class,
                        () -> quotationRepo.updateWithOptimisticLock(illegalOrderOnAccepted, 2L)).code());

        // 合法消费一次后，禁止再以 updateOptimistic 回滚或以 consumeOptimistic 二次消费
        quotationRepo.updateWithOptimisticLock(accepted.consume("ord_qt_guard_01"), 2L);
        Quotation rollbackToWithdrawn = new Quotation(
                "qt_guard_01", 4, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 18_000L, "试图回滚已消费议价单", QuotationState.WITHDRAWN.name(),
                accepted.expiresAt(), null);
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(BusinessException.class,
                        () -> quotationRepo.updateWithOptimisticLock(rollbackToWithdrawn, 3L)).code());
        Quotation secondConsume = new Quotation(
                "qt_guard_01", 4, refs.buyer1(), refs.merchant1(), refs.lot1(), 1L,
                "PIECE", 10, 18_000L, "试图二次消费", QuotationState.CONSUMED.name(),
                accepted.expiresAt(), "ord_qt_guard_02");
        assertEquals(
                CommonErrorCode.VERSION_CONFLICT.code(),
                assertThrows(BusinessException.class,
                        () -> quotationRepo.updateWithOptimisticLock(secondConsume, 3L)).code());
        assertEquals("ord_qt_guard_01", quotationRepo.findById("qt_guard_01").orElseThrow().orderId());
    }

    private static void verifyExpiredPendingOrderExactBoundary(
            MyBatisTradeOrderRelationalRepository orderRepo,
            TradeMysqlTestSupport.SeedRefs refs,
            Instant baseNow) {
        String exactId = "ord_exp_exact_01";
        String beforeId = "ord_exp_before_01";
        TradeOrder exactBoundary = TradeMysqlTestSupport.buildSampleOrder(
                exactId, refs.buyer1(), refs.merchant1(),
                TradeOrderState.PENDING_PAYMENT, OrderPaymentState.UNPAID,
                15_000L, 500L, "13800138601", baseNow.minus(1, ChronoUnit.HOURS), baseNow);
        TradeOrder strictlyExpired = TradeMysqlTestSupport.buildSampleOrder(
                beforeId, refs.buyer1(), refs.merchant1(),
                TradeOrderState.PENDING_PAYMENT, OrderPaymentState.UNPAID,
                15_000L, 500L, "13800138602", baseNow.minus(1, ChronoUnit.HOURS), baseNow.minusMillis(1));
        assertTrue(exactBoundary.acceptsPaymentAt(baseNow), "领域规则：expiresAt == now 时刻仍允许支付");
        assertFalse(strictlyExpired.acceptsPaymentAt(baseNow), "领域规则：expiresAt < now 时刻不可支付");
        orderRepo.insert(exactBoundary, "cq_exp_exact_01", null);
        orderRepo.insert(strictlyExpired, "cq_exp_before_01", null);

        List<TradeOrder> expiredAtExact = orderRepo.listExpiredPendingOrders(baseNow, 100);
        assertTrue(expiredAtExact.stream().anyMatch(o -> beforeId.equals(o.id())),
                "expires_at < baseNow 的订单必须被检出");
        assertTrue(expiredAtExact.stream().noneMatch(o -> exactId.equals(o.id())),
                "expires_at == baseNow 仍可支付的订单绝不得被判定为已过期");

        List<TradeOrder> expiredOneMsLater = orderRepo.listExpiredPendingOrders(baseNow.plusMillis(1), 100);
        assertTrue(expiredOneMsLater.stream().anyMatch(o -> exactId.equals(o.id())),
                "超过 expires_at 1ms 后应被准确检出");
    }

    private static void verifyOrderUpdateWithUseAffectedRows(
            String tempJdbcUrl,
            TradeMysqlTestSupport.MysqlTarget target,
            FieldCryptoSupport crypto,
            Clock fixedClock,
            TradeMysqlTestSupport.SeedRefs refs,
            Instant baseNow) {
        String affectedRowsUrl = tempJdbcUrl + "&useAffectedRows=true";
        try (HikariDataSource uarPool = TradeMysqlTestSupport.createPool(
                affectedRowsUrl, target.user(), target.password())) {
            SqlSessionFactory uarFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                    uarPool, TradeMyBatisSupport.allMappers());
            var uarOrderRepo = new MyBatisTradeOrderRelationalRepository(
                    new TradeTransactionManager(uarFactory), crypto, fixedClock);

            OrderLine line1 = new OrderLine(
                    "line_u1", "lst_u1", "stk_u1", 1L, "useAffectedRows 测试行 1",
                    5, 25_000L, "SKU_TIER_5", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            OrderLine line2 = new OrderLine(
                    "line_u2", "lst_u2", "stk_u2", 1L, "useAffectedRows 测试行 2",
                    4, 20_000L, "SKU_TIER_1", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            Delivery delivery = new Delivery(DeliveryMethod.SHIP, "李测试", "13800138888", "杭州市临平区");
            TradeOrder uarOrder = new TradeOrder(
                    "ord_uar_01", 0, refs.buyer1(), refs.merchant1(), MarketScene.WHOLESALE.name(),
                    List.of(line1, line2), 45_000L, 1_000L, 46_000L, delivery,
                    "PAYEE_UAR", TradeOrderState.PENDING_PAYMENT.name(), OrderPaymentState.UNPAID.name(),
                    Map.of(), Map.of(), RefundBudget.empty(), baseNow, baseNow.plus(2, ChronoUnit.HOURS), "MERCHANT");
            uarOrderRepo.insert(uarOrder, "cq_uar_01", null);

            // 1) 付款更新：两行账本均无变化，useAffectedRows=true 下必须正常提交而不误抛 VERSION_CONFLICT
            TradeOrder paid = uarOrder.paid();
            uarOrderRepo.updateWithOptimisticLock(paid, 0L, baseNow);
            TradeOrder reloadedPaid = uarOrderRepo.findById("ord_uar_01").orElseThrow();
            assertEquals(1L, reloadedPaid.version());
            assertEquals(TradeOrderState.ACTIVE, reloadedPaid.stateEnum());

            // 2) 仅发 line_u1（line_u2 未变动），useAffectedRows=true 下必须精确更新 line_u1
            TradeOrder partialShipped = reloadedPaid.ship(Map.of("line_u1", 2));
            uarOrderRepo.updateWithOptimisticLock(partialShipped, 1L);
            TradeOrder reloadedShipped = uarOrderRepo.findById("ord_uar_01").orElseThrow();
            assertEquals(2L, reloadedShipped.version());
            assertEquals(2, reloadedShipped.shipped().get("line_u1"));
            assertNull(reloadedShipped.shipped().get("line_u2"));

            // 3) 若传入库内不存在的伪造 lineId，必须显式报错并回滚版本号
            OrderLine fakeLine = new OrderLine(
                    "line_fake", "lst_u1", "stk_u1", 1L, "伪造行",
                    5, 25_000L, "SKU_TIER_5", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            TradeOrder tamperedLines = new TradeOrder(
                    "ord_uar_01", 3, refs.buyer1(), refs.merchant1(), MarketScene.WHOLESALE.name(),
                    List.of(fakeLine, line2), 45_000L, 1_000L, 46_000L, delivery,
                    "PAYEE_UAR", TradeOrderState.ACTIVE.name(), OrderPaymentState.PAID.name(),
                    Map.of(), Map.of(), RefundBudget.empty(), baseNow, baseNow.plus(2, ChronoUnit.HOURS), "MERCHANT");
            assertEquals(
                    TradeErrorCode.INVALID_ORDER_LINES.code(),
                    assertThrows(BusinessException.class,
                            () -> uarOrderRepo.updateWithOptimisticLock(tamperedLines, 2L)).code());
            assertEquals(2L, uarOrderRepo.findById("ord_uar_01").orElseThrow().version(), "行集不匹配时主表版本号必须回滚");
        }
    }

    private static void verifyOrderForUpdateNoStaleL1CacheLostUpdate(
            MyBatisTradeOrderRelationalRepository orderRepo,
            TradeTransactionManager txManager,
            TradeMysqlTestSupport.SeedRefs refs,
            Instant baseNow) {
        String orderId = "ord_l1_ship_01";
        OrderLine line = new OrderLine(
                "line_l1_1", "lst_l1_1", "stk_l1_1", 1L, "一级缓存并发发货测试行",
                10, 50_000L, "SKU_TIER_10", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        Delivery delivery = new Delivery(DeliveryMethod.SHIP, "陈测试", "13800138999", "杭州市余杭区");
        TradeOrder initial = new TradeOrder(
                orderId, 0, refs.buyer1(), refs.merchant1(), MarketScene.WHOLESALE.name(),
                List.of(line), 50_000L, 1_000L, 51_000L, delivery,
                "PAYEE_L1", TradeOrderState.ACTIVE.name(), OrderPaymentState.PAID.name(),
                Map.of(), Map.of(), RefundBudget.empty(), baseNow, baseNow.plus(2, ChronoUnit.HOURS), "MERCHANT");
        orderRepo.insert(initial, null, baseNow);

        txManager.runInWriteTransaction(() -> {
            TradeOrder preCheck = orderRepo.findByIdAndMerchantId(orderId, refs.merchant1()).orElseThrow();
            assertEquals(0L, preCheck.version());
            assertEquals(0, preCheck.shipped().getOrDefault("line_l1_1", 0));

            runOnOtherThread(() -> txManager.runInWriteTransaction(() -> {
                TradeOrder concurrent = orderRepo.findByIdForUpdate(orderId).orElseThrow();
                orderRepo.updateWithOptimisticLock(
                        concurrent.ship(Map.of("line_l1_1", 4)), concurrent.version());
            }));

            TradeOrder locked = orderRepo.findByIdForUpdate(orderId).orElseThrow();
            assertEquals(1L, locked.version(), "加锁重读应看到并发提交后的版本 1");
            assertEquals(4, locked.shipped().getOrDefault("line_l1_1", 0), "加锁重读不得命中陈旧一级缓存拼出撕裂聚合");
            orderRepo.updateWithOptimisticLock(locked.ship(Map.of("line_l1_1", 2)), locked.version());
        });

        TradeOrder finalOrder = orderRepo.findById(orderId).orElseThrow();
        assertEquals(2L, finalOrder.version());
        assertEquals(6, finalOrder.shipped().getOrDefault("line_l1_1", 0), "并发发货 4 件与本事务发货 2 件均不得丢失更新");
    }

    private static void verifyCheckoutQuoteNoStaleL1CacheConsumedRead(
            MyBatisCheckoutQuoteRelationalRepository quoteRepo,
            TradeTransactionManager txManager,
            TradeMysqlTestSupport.SeedRefs refs,
            Instant baseNow) {
        String quoteId = "cq_l1_cache_01";
        CheckoutQuote quote = TradeMysqlTestSupport.buildSampleQuote(
                quoteId, refs.buyer1(), refs.merchant1(), baseNow.plus(2, ChronoUnit.HOURS), false);
        quoteRepo.insert(quote, baseNow);

        txManager.runInWriteTransaction(() -> {
            assertTrue(quoteRepo.findConsumedOrderId(quoteId).isEmpty());
            runOnOtherThread(() -> quoteRepo.markConsumedWithOptimisticLock(quoteId, "ord_winner_l1", 0L));

            CheckoutQuote locked = quoteRepo.findByIdForUpdate(quoteId).orElseThrow();
            assertEquals(1L, locked.version());
            assertEquals(
                    Optional.of("ord_winner_l1"),
                    quoteRepo.findConsumedOrderId(quoteId),
                    "锁后复查 consumed_order_id 不得命中陈旧一级缓存");
        });
    }

    private static void verifyCartNoStaleL1CacheCrossLookup(
            MyBatisCartRelationalRepository cartRepo,
            TradeTransactionManager txManager,
            TradeMysqlTestSupport.SeedRefs refs) {
        String owner = TradeMysqlTestSupport.userId(14);
        String cartId = "cart_l1_cache_01";
        Cart initial = new Cart(cartId, 0, owner, List.of(
                new Cart.Item("lst_l1_1", refs.merchant1(), 5, 1L, true)));
        cartRepo.insert(initial);

        txManager.runInWriteTransaction(() -> {
            Cart pre = cartRepo.findByOwnerId(owner).orElseThrow();
            assertEquals(0L, pre.version());
            assertEquals(5, pre.items().get(0).quantity());

            runOnOtherThread(() -> cartRepo.updateWithOptimisticLock(
                    new Cart(cartId, 1, owner, List.of(new Cart.Item("lst_l1_1", refs.merchant1(), 99, 2L, true))),
                    0L));

            Cart after = cartRepo.findById(cartId).orElseThrow();
            assertEquals(1L, after.version());
            assertEquals(99, after.items().get(0).quantity(), "写事务内跨点查不得命中陈旧一级缓存拼出撕裂进货车");
        });
    }

    private static void verifyBlankSourceQuoteIdNormalizedToNull(
            MyBatisTradeOrderRelationalRepository orderRepo,
            TradeMysqlTestSupport.SeedRefs refs,
            Instant baseNow) {
        TradeOrder first = TradeMysqlTestSupport.buildSampleOrder(
                "ord_blank_sq_01", refs.buyer1(), refs.merchant1(),
                TradeOrderState.PENDING_PAYMENT, OrderPaymentState.UNPAID,
                10_000L, 500L, "13800138661", baseNow, baseNow.plus(2, ChronoUnit.HOURS));
        TradeOrder second = TradeMysqlTestSupport.buildSampleOrder(
                "ord_blank_sq_02", refs.buyer1(), refs.merchant1(),
                TradeOrderState.PENDING_PAYMENT, OrderPaymentState.UNPAID,
                12_000L, 500L, "13800138662", baseNow, baseNow.plus(2, ChronoUnit.HOURS));
        orderRepo.insert(first, "   ", null);
        orderRepo.insert(second, "   ", null);
        assertTrue(orderRepo.findBySourceQuoteId("   ").isEmpty(), "纯空白 sourceQuoteId 必须归一化为 NULL 且查询返回空");
        assertTrue(orderRepo.findById("ord_blank_sq_01").isPresent());
        assertTrue(orderRepo.findById("ord_blank_sq_02").isPresent());
    }

    private static void runOnOtherThread(Runnable action) {
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            executor.submit(action).get(5, TimeUnit.SECONDS);
        } catch (Exception ex) {
            throw new AssertionError("并发子线程执行失败", ex);
        } finally {
            executor.shutdownNow();
        }
    }

    private static void assertCoveringIndexHit(
            MyBatisExplainGate.ExplainReport report, String statementId, String expectedKey) {
        MyBatisExplainGate.StatementExplainResult stmt = report.requireStatement(statementId);
        assertEquals(1, stmt.tablePlans().size());
        MyBatisExplainGate.TableAccessPlan plan = stmt.tablePlans().get(0);
        assertEquals(expectedKey, plan.key(), statementId + " 必须命中覆盖索引 " + expectedKey);
        assertTrue(plan.usingIndex(), statementId + " 必须启用覆盖索引（Using index=true），实际=" + stmt.rawJson());
        assertNotEquals("ALL", plan.accessType());
        assertNotEquals("index", plan.accessType());
    }

    private static String readStringColumn(DataSource ds, String sql, String id) throws SQLException {
        try (Connection conn = ds.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                return rs.getString(1);
            }
        }
    }

    private static void updateStringColumn(DataSource ds, String sql, String value, String id) throws SQLException {
        try (Connection conn = ds.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, value);
            ps.setString(2, id);
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static int countRows(DataSource ds, String sql, String id) throws SQLException {
        try (Connection conn = ds.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                return rs.getInt(1);
            }
        }
    }

    @FunctionalInterface
    private interface OrderPageFetcher {
        KeysetPage<TradeOrder> fetch(Instant beforeCreatedAt, String beforeId, int limit);
    }
}
