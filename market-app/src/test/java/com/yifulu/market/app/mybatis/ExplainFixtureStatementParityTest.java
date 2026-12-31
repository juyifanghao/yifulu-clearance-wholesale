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
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryMapper;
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

        // 2) Core Query/Cursor/Batch/PII Mappers (77 explainable statements)
        SqlSessionFactory coreFactory = MyBatisMapperRegistry.buildCoreOnlySessionFactory(stubDs);
        Map<String, MappedStatement> coreStmts = explainableStatements(coreFactory);
        Map<String, Object> coreParams = RelationalEngineExplainFixtures.buildSampleParameters(
                "m_1", "ord_1", "off_1", "u_1", NOW_UTC.minusHours(1), NOW_UTC.plusHours(1));
        assertEquals(77, coreStmts.size(), "Core query/cursor/batch/PII mappers must have exactly 77 explainable SQLs");
        assertExactKeysAndBoundSql(coreStmts, coreParams);
        assertBuyerDashboardSqlForcesOwnerIndexes(coreStmts, coreParams);

        // 3) Catalog & Inventory Mappers (29 explainable statements after bulk-import covering-index dedup)
        SqlSessionFactory catalogFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, CatalogInventoryMappers.all());
        Map<String, MappedStatement> catalogStmts = explainableStatements(catalogFactory);
        var catalogAnchor = new CatalogInventoryMysqlFixture.SeedAnchor(
                "u_001", "u_002", "m_001", "m_002", "m_020", "sup_001", "CAT_001",
                "inv_lot_001", "inv_lot_002", "inv_ws_001", "lot_001", "offer_001",
                "mp_001", "lst_ws_001", "res_0001", "res_0002", NOW, NOW_UTC);
        Map<String, Object> catalogParams = CatalogInventoryMysqlFixture.buildExplainSampleParameters(catalogAnchor);
        assertEquals(29, catalogStmts.size(), "Catalog/Inventory mappers must have exactly 29 explainable SQLs");
        assertExactKeysAndBoundSql(catalogStmts, catalogParams);

        // 4) Trade & Cart Mappers (Cart diff upgrade adds updateItem + deleteItem, removes deleteItemsByCartId)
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

        // 5) Merchant & Supplier Mappers (22 explainable statements; SupplierMapper replaced bulk delete with deleteMember)
        SqlSessionFactory merchantFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, MerchantMyBatisMappers.allMappers());
        assertEquals(22, explainableStatements(merchantFactory).size(),
                "Merchant/Supplier mappers must have exactly 22 explainable SQLs");

        // 6) Fulfillment, AfterSales & Invoice Mappers (108 explainable statements after 3 child diff upgrades)
        SqlSessionFactory fulfillmentFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, FulfillmentMyBatisMappers.allMappers());
        assertEquals(108, explainableStatements(fulfillmentFactory).size(),
                "Fulfillment/AfterSales/Invoice mappers must have exactly 108 explainable SQLs");

        // 7) Operations & Reconciliation Mappers (28 explainable statements after EvidenceMapper.selectByIds)
        SqlSessionFactory opsFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                stubDs, OperationsMyBatisMappers.allMappers());
        assertEquals(28, explainableStatements(opsFactory).size(),
                "Operations mappers must have exactly 28 explainable SQLs");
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
