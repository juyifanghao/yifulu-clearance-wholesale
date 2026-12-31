package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.catalog.CatalogInventoryMysqlFixture;
import com.yifulu.market.app.mybatis.engine.RelationalEngineExplainFixtures;
import com.yifulu.market.app.mybatis.trade.TradeExplainSampleFactory;
import com.yifulu.market.app.mybatis.trade.TradeMysqlTestSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.catalog.CatalogInventoryMappers;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.InventoryItemMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.ReviewRecordMapper;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryMapper;
import com.yifulu.market.infrastructure.mybatis.operations.query.ReconciliationQueryMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeMyBatisSupport;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisMapperRegistry;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.SqlCommandType;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;

/**
 * 离线 MyBatis MappedStatement 与 EXPLAIN 门禁样例参数严格对账单测：
 * 验证所有拆分与新增 Mapper 的 SELECT/UPDATE/DELETE 语句数与对应 {@code *MySqlIT} 期望计数 100% 一致，
 * 且全部动态 {@code @SelectProvider} / {@code @UpdateProvider} / {@code <script>} 可零报错渲染 {@link BoundSql}。
 */
class ExplainFixtureStatementParityTest {
    private static final Instant NOW = Instant.parse("2026-12-11T09:00:00Z");
    private static final LocalDateTime NOW_UTC = LocalDateTime.ofInstant(NOW, ZoneOffset.UTC);

    @Test
    void allExplainableStatementsMatchFixtureParametersAndExpectedCounts() {
        DataSource stubDs = stubDataSource();

        // 1) 全量注册表（42 张 V1 表 + 6 个跨聚合/CQRS/批量/PII Mapper）零冲突装载
        SqlSessionFactory allFactory = MyBatisMapperRegistry.buildSpringSessionFactory(stubDs);
        MyBatisConfigurationGuard.verify(allFactory);

        // 2) Core Query/Cursor/Batch/PII Mappers (83 explainable statements)
        SqlSessionFactory coreFactory = MyBatisMapperRegistry.buildCoreOnlySessionFactory(stubDs);
        Map<String, MappedStatement> coreStmts = explainableStatements(coreFactory);
        Map<String, Object> coreParams = RelationalEngineExplainFixtures.buildSampleParameters(
                "m_1", "ord_1", "off_1", "u_1", NOW_UTC.minusHours(1), NOW_UTC.plusHours(1));
        assertEquals(83, coreStmts.size(), "Core query/cursor/batch/PII mappers must have exactly 83 explainable SQLs");
        assertExactKeysAndBoundSql(coreStmts, coreParams);
        assertBuyerDashboardSqlForcesOwnerIndexes(coreStmts, coreParams);

        // 3) Catalog & Inventory Mappers (30 explainable statements after batch optimistic inventory update)
        SqlSessionFactory catalogFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, CatalogInventoryMappers.all());
        Map<String, MappedStatement> catalogStmts = explainableStatements(catalogFactory);
        var catalogAnchor = new CatalogInventoryMysqlFixture.SeedAnchor(
                "u_001", "u_002", "m_001", "m_002", "m_020", "sup_001", "CAT_001",
                "inv_lot_001", "inv_lot_002", "inv_ws_001", "lot_001", "offer_001",
                "mp_001", "lst_ws_001", "res_0001", "res_0002", NOW, NOW_UTC);
        Map<String, Object> catalogParams = CatalogInventoryMysqlFixture.buildExplainSampleParameters(catalogAnchor);
        assertEquals(30, catalogStmts.size(), "Catalog/Inventory mappers must have exactly 30 explainable SQLs");
        assertExactKeysAndBoundSql(catalogStmts, catalogParams);

        // 4) Trade & Cart Mappers
        SqlSessionFactory tradeFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, TradeMyBatisSupport.allMappers());
        Map<String, MappedStatement> tradeStmts = explainableStatements(tradeFactory);
        var tradeAnchor = new TradeMysqlTestSupport.HighCardinalityAnchor(
                "u_001", "m_001", "lot_001", "cart_seed_001", "qt_seed_001", "apt_seed_001",
                "cq_seed_001", "cq_seed_002", "ord_seed_001", "ord_seed_002", "src_q_seed_001",
                "13800138001", NOW.minusSeconds(3600), NOW, 1L, 1000L, 1L, 1000L);
        Map<String, Object> tradeParams = TradeExplainSampleFactory.buildAll(
                tradeAnchor, TradeMysqlTestSupport.createCryptoSupport(), NOW);
        assertExactKeysAndBoundSql(tradeStmts, tradeParams);

        // 5) Merchant & Supplier Mappers (23 explainable statements after Merchant selectByIdForUpdate)
        SqlSessionFactory merchantFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, MerchantMyBatisMappers.allMappers());
        assertEquals(23, explainableStatements(merchantFactory).size(),
                "Merchant/Supplier mappers must have exactly 23 explainable SQLs");

        // 6) Fulfillment, AfterSales & Invoice Mappers (108 explainable statements after batch child DML)
        SqlSessionFactory fulfillmentFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, FulfillmentMyBatisMappers.allMappers());
        assertEquals(108, explainableStatements(fulfillmentFactory).size(),
                "Fulfillment/AfterSales/Invoice mappers must have exactly 108 explainable SQLs");

        // 7) Operations & Reconciliation Mappers (28 explainable statements after EvidenceMapper.selectByIds)
        SqlSessionFactory opsFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, OperationsMyBatisMappers.allMappers());
        Map<String, MappedStatement> opsStmts = explainableStatements(opsFactory);
        assertEquals(28, opsStmts.size(),
                "Operations mappers must have exactly 28 explainable SQLs");

        // 8) V12 虚拟生成列、覆盖索引与审核时间窗 BoundSql 与参数绑定断言
        assertV12VirtualColumnAndIndexBoundSql(coreStmts, coreParams, catalogStmts, catalogParams, opsStmts);
    }

    private static void assertV12VirtualColumnAndIndexBoundSql(
            Map<String, MappedStatement> coreStmts,
            Map<String, Object> coreParams,
            Map<String, MappedStatement> catalogStmts,
            Map<String, Object> catalogParams,
            Map<String, MappedStatement> opsStmts) {
        // DashboardQueryMapper: refund_order 虚拟列 effective_refunded_at + 新覆盖索引
        String dashPrefix = DashboardQueryMapper.class.getName() + ".";
        BoundSql dashRefundPlatform = coreStmts.get(dashPrefix + "sumSucceededRefundsPlatform")
                .getBoundSql(coreParams.get(dashPrefix + "sumSucceededRefundsPlatform"));
        assertTrue(dashRefundPlatform.getSql().contains("ix_refund_state_eff_time"));
        assertTrue(dashRefundPlatform.getSql().contains("r.effective_refunded_at BETWEEN"));
        assertFalse(dashRefundPlatform.getSql().contains("COALESCE(r.provider_refunded_at"));
        assertEquals(List.of("windowStart", "windowEnd"),
                dashRefundPlatform.getParameterMappings().stream().map(pm -> pm.getProperty()).toList());

        BoundSql dashRefundMerchant = coreStmts.get(dashPrefix + "sumSucceededRefundsByMerchant")
                .getBoundSql(coreParams.get(dashPrefix + "sumSucceededRefundsByMerchant"));
        assertTrue(dashRefundMerchant.getSql().contains("ix_refund_merchant_state_eff_time"));
        assertTrue(dashRefundMerchant.getSql().contains("r.effective_refunded_at BETWEEN"));
        assertFalse(dashRefundMerchant.getSql().contains("COALESCE(r.provider_refunded_at"));
        assertEquals(List.of("merchantId", "windowStart", "windowEnd"),
                dashRefundMerchant.getParameterMappings().stream().map(pm -> pm.getProperty()).toList());

        // ReconciliationQueryMapper: refund_order 虚拟列 effective_refunded_at
        String reconPrefix = ReconciliationQueryMapper.class.getName() + ".";
        BoundSql reconInWindow = coreStmts.get(reconPrefix + "selectSucceededRefundIdsInWindow")
                .getBoundSql(coreParams.get(reconPrefix + "selectSucceededRefundIdsInWindow"));
        assertTrue(reconInWindow.getSql().contains("effective_refunded_at BETWEEN"));
        assertFalse(reconInWindow.getSql().contains("COALESCE(provider_refunded_at"));
        assertEquals(List.of("merchantId", "periodStart", "periodEnd"),
                reconInWindow.getParameterMappings().stream().map(pm -> pm.getProperty()).toList());

        BoundSql reconByOrders = coreStmts.get(reconPrefix + "selectSucceededRefundIdsByOrders")
                .getBoundSql(coreParams.get(reconPrefix + "selectSucceededRefundIdsByOrders"));
        assertTrue(reconByOrders.getSql().contains("effective_refunded_at <="));
        assertFalse(reconByOrders.getSql().contains("COALESCE(provider_refunded_at"));

        // InventoryItemMapper: available_qty 虚拟列 + ix_inv_merchant_available_id
        String invStmtId = InventoryItemMapper.class.getName() + ".selectLowStockByMerchant";
        BoundSql lowStock = catalogStmts.get(invStmtId).getBoundSql(catalogParams.get(invStmtId));
        assertTrue(lowStock.getSql().contains("ix_inv_merchant_available_id"));
        assertTrue(lowStock.getSql().contains("available_qty <="));
        assertTrue(lowStock.getSql().contains("ORDER BY available_qty ASC, id ASC"));
        assertFalse(lowStock.getSql().contains("on_hand - reserved"));
        assertEquals(List.of("merchantId", "threshold", "limit"),
                lowStock.getParameterMappings().stream().map(pm -> pm.getProperty()).toList());

        // ReviewRecordMapper: selectAllKeyset 动态按 decision 切换索引，消除 PRIMARY 全扫
        MappedStatement reviewKeysetStmt = opsStmts.get(ReviewRecordMapper.class.getName() + ".selectAllKeyset");
        assertNotNull(reviewKeysetStmt);
        BoundSql withDecision = reviewKeysetStmt.getBoundSql(Map.of(
                "decision", "APPROVED", "cursorReviewedAt", NOW_UTC, "cursorId", "rev_001", "limit", 11));
        assertTrue(withDecision.getSql().contains("FORCE INDEX (ix_review_record_decision_time)"));
        assertFalse(withDecision.getSql().contains("FORCE INDEX (PRIMARY)"));
        assertEquals(List.of("decision", "cursorReviewedAt", "cursorReviewedAt", "cursorId", "limit"),
                withDecision.getParameterMappings().stream().map(pm -> pm.getProperty()).toList());

        var noDecisionParams = new LinkedHashMap<String, Object>();
        noDecisionParams.put("decision", null);
        noDecisionParams.put("cursorReviewedAt", NOW_UTC);
        noDecisionParams.put("cursorId", "rev_001");
        noDecisionParams.put("limit", 11);
        BoundSql withoutDecision = reviewKeysetStmt.getBoundSql(noDecisionParams);
        assertTrue(withoutDecision.getSql().contains("FORCE INDEX (ix_review_record_time)"));
        assertFalse(withoutDecision.getSql().contains("FORCE INDEX (PRIMARY)"));
        assertEquals(List.of("cursorReviewedAt", "cursorReviewedAt", "cursorId", "limit"),
                withoutDecision.getParameterMappings().stream().map(pm -> pm.getProperty()).toList());
    }

    private static void assertBuyerDashboardSqlForcesOwnerIndexes(
            Map<String, MappedStatement> coreStmts, Map<String, Object> coreParams) {
        String prefix = DashboardQueryMapper.class.getName() + ".";
        Map<String, String> expectedIndexes = Map.of(
                prefix + "countOrdersByStateByBuyer", "ix_trade_order_owner_state_created",
                prefix + "countBuyerPendingQuotes", "ix_quotation_owner_state",
                prefix + "countBuyerPendingAppointments", "ix_appointment_owner_state",
                prefix + "countBuyerPendingAfterSales", "ix_after_sales_owner_state_created",
                prefix + "countBuyerActiveOrdersByDelivery", "ix_trade_order_owner_state_created",
                prefix + "countBuyerValidInvoices", "ix_invoice_request_owner_state");
        for (Map.Entry<String, String> entry : expectedIndexes.entrySet()) {
            MappedStatement stmt = coreStmts.get(entry.getKey());
            assertNotNull(stmt, "Missing buyer dashboard MappedStatement: " + entry.getKey());
            String sql = stmt.getBoundSql(coreParams.get(entry.getKey())).getSql();
            assertTrue(
                    sql.contains(entry.getValue()),
                    () -> entry.getKey() + " must force buyer index " + entry.getValue() + ", actual SQL: " + sql);
        }
    }

    private static void assertExactKeysAndBoundSql(
            Map<String, MappedStatement> statements, Map<String, Object> sampleParams) {
        Set<String> expectedIds = statements.keySet();
        Set<String> actualIds = sampleParams.keySet();
        assertEquals(expectedIds, actualIds, "EXPLAIN sample parameter keys must match explainable statements 1:1");
        for (Map.Entry<String, MappedStatement> entry : statements.entrySet()) {
            BoundSql boundSql = entry.getValue().getBoundSql(sampleParams.get(entry.getKey()));
            assertNotNull(boundSql);
            assertFalse(boundSql.getSql().isBlank(), "BoundSql must not be blank for " + entry.getKey());
        }
    }

    private static Map<String, MappedStatement> explainableStatements(SqlSessionFactory factory) {
        var map = new LinkedHashMap<String, MappedStatement>();
        Collection<?> raw = factory.getConfiguration().getMappedStatements();
        for (Object item : raw) {
            if (!(item instanceof MappedStatement ms)) {
                continue;
            }
            SqlCommandType type = ms.getSqlCommandType();
            if (type == SqlCommandType.SELECT || type == SqlCommandType.UPDATE || type == SqlCommandType.DELETE) {
                map.putIfAbsent(ms.getId(), ms);
            }
        }
        return map;
    }

    private static DataSource stubDataSource() {
        return (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "ExplainParityStubDataSource";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    throw new UnsupportedOperationException("Unexpected DataSource call: " + method.getName());
                });
    }
}
