package com.yifulu.market.app.spring;

import java.lang.reflect.Proxy;
import java.net.URL;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Behavior-locking unit tests for {@link MarketFlywayMigrator} primary-key inspection and V2 packaging rules. */
class MarketFlywayMigratorPrimaryKeyTest {

    @Test
    void resolvesV2MigrationsFromProductionMainClasspath() {
        String location = MarketFlywayMigrator.resolveDefaultV2Location();
        assertEquals("classpath:db/migration-v2", location, "V2 迁移默认路径必须直接命中生产主类路径而非文件系统回退");
        assertFalse(location.startsWith("filesystem:"), "V2 迁移不得退化为 filesystem 回退路径");

        ClassLoader loader = MarketFlywayMigrator.class.getClassLoader();
        for (String script : List.of(
                "V1__identity_and_merchant.sql",
                "V2__catalog_inventory_and_quote.sql",
                "V3__trade_payment_fulfillment_aftersales_invoice.sql",
                "V4__operations_receipt_outbox_audit_claims.sql",
                "V5__query_pushdown_indexes.sql")) {
            URL resource = loader.getResource("db/migration-v2/" + script);
            assertNotNull(resource, "生产主类路径缺少 V2 迁移脚本: " + script);
            assertFalse(
                    resource.toString().contains("test-classes"),
                    "V2 迁移脚本必须打包进生产主类路径 target/classes，不得仅存在 test-classes: " + resource);
        }
    }

    @Test
    void skipsNullPrimaryKeyColumnRowAndAdoptsValidV1Schema() {
        var pkRows = validV1PrimaryKeys();
        pkRows.put("aggregate_snapshot", List.of(
                new Object[]{null, null, "A"},
                new Object[]{"AGGREGATE_TYPE", null, "A"},
                new Object[]{"AGGREGATE_ID", null, "A"}));
        assertEquals(new MarketFlywayMigrator.BaselinePlan(true, 1),
                MarketFlywayMigrator.inspectSchema(dataSource(pkRows)));
    }

    @Test
    void rejectsPrefixSubPartAndDescendingPrimaryKeyCollation() {
        var prefixPk = validV1PrimaryKeys();
        prefixPk.put("unique_claim",
                List.of(new Object[]{"claim_namespace", null, "A"}, new Object[]{"claim_key", 16, "A"}));
        FlywayException prefixEx = assertThrows(
                FlywayException.class, () -> MarketFlywayMigrator.inspectSchema(dataSource(prefixPk)));
        assertTrue(prefixEx.getMessage().contains("incompatible primary key unique_claim"), prefixEx.getMessage());

        var descPk = validV1PrimaryKeys();
        descPk.put("aggregate_snapshot",
                List.of(new Object[]{"aggregate_type", null, "A"}, new Object[]{"aggregate_id", null, "D"}));
        FlywayException descEx = assertThrows(
                FlywayException.class, () -> MarketFlywayMigrator.inspectSchema(dataSource(descPk)));
        assertTrue(descEx.getMessage().contains("incompatible primary key aggregate_snapshot"), descEx.getMessage());
    }

    private static Map<String, List<Object[]>> validV1PrimaryKeys() {
        var map = new LinkedHashMap<String, List<Object[]>>();
        map.put("aggregate_snapshot",
                List.of(new Object[]{"aggregate_type", null, "A"}, new Object[]{"aggregate_id", null, "A"}));
        map.put("unique_claim",
                List.of(new Object[]{"claim_namespace", null, "A"}, new Object[]{"claim_key", null, "A"}));
        map.put("market_schema_history", List.<Object[]>of(new Object[]{"version", null, "A"}));
        return map;
    }

    private static DataSource dataSource(Map<String, List<Object[]>> pkRowsByTable) {
        Connection conn = proxy(Connection.class, (p, m, a) -> switch (m.getName()) {
            case "prepareStatement" -> preparedStatement((String) a[0], pkRowsByTable);
            case "close" -> null;
            default -> throw new UnsupportedOperationException(m.getName());
        });
        return proxy(DataSource.class, (p, m, a) -> "getConnection".equals(m.getName()) ? conn : null);
    }

    private static PreparedStatement preparedStatement(String sql, Map<String, List<Object[]>> pkRows) {
        String[] param1 = {null};
        return proxy(PreparedStatement.class, (p, m, a) -> switch (m.getName()) {
            case "setString" -> {
                if ((Integer) a[0] == 1)
                    param1[0] = (String) a[1];
                yield null;
            }
            case "executeQuery" -> resultSet(rowsFor(sql, param1[0], pkRows));
            case "close" -> null;
            default -> throw new UnsupportedOperationException(m.getName());
        });
    }

    private static List<Object[]> rowsFor(String sql, String table, Map<String, List<Object[]>> pkRows) {
        if (sql.contains("information_schema.TABLES"))
            return List.of(new Object[]{"aggregate_snapshot"}, new Object[]{"unique_claim"},
                    new Object[]{"market_schema_history"});
        if (sql.contains("market_schema_history"))
            return List.<Object[]>of(new Object[]{1, 1, 1L});
        if (sql.contains("DATA_TYPE, IS_NULLABLE"))
            return List.of();
        if (sql.contains("information_schema.COLUMNS")) {
            return (switch (table) {
                case "aggregate_snapshot" -> List.of("aggregate_type", "aggregate_id", "owner_id", "merchant_id",
                        "aggregate_state", "version", "payload");
                case "unique_claim" -> List.of("claim_namespace", "claim_key", "owner_id");
                default -> List.of("version", "description", "installed_at");
            }).stream().map(c -> new Object[]{c}).toList();
        }
        if (sql.contains("INDEX_NAME = 'PRIMARY'"))
            return pkRows.getOrDefault(table, List.of());
        if (!"aggregate_snapshot".equals(table))
            return List.<Object[]>of(new Object[]{"PRIMARY", "id", "A", null, 0, "BTREE", "YES"});
        var rows = new java.util.ArrayList<Object[]>();
        rows.add(new Object[]{"PRIMARY", "aggregate_type", "A", null, 0, "BTREE", "YES"});
        for (var spec : List.of("ix_owner:owner_id", "ix_merchant:merchant_id", "ix_state:aggregate_state")) {
            String[] parts = spec.split(":");
            for (String col : List.of("aggregate_type", parts[1], "aggregate_id"))
                rows.add(new Object[]{parts[0], col, "A", null, 1, "BTREE", "YES"});
        }
        return rows;
    }

    private static ResultSet resultSet(List<Object[]> rows) {
        int[] idx = {-1};
        return proxy(ResultSet.class, (p, m, a) -> switch (m.getName()) {
            case "next" -> ++idx[0] < rows.size();
            case "getObject" -> rows.get(idx[0])[(Integer) a[0] - 1];
            case "getString" -> (String) rows.get(idx[0])[(Integer) a[0] - 1];
            case "getInt" -> ((Number) rows.get(idx[0])[(Integer) a[0] - 1]).intValue();
            case "getLong" -> ((Number) rows.get(idx[0])[(Integer) a[0] - 1]).longValue();
            case "close" -> null;
            default -> throw new UnsupportedOperationException(m.getName());
        });
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(Class<T> iface, java.lang.reflect.InvocationHandler handler) {
        return (T) Proxy.newProxyInstance(iface.getClassLoader(), new Class<?>[]{iface}, handler);
    }
}
