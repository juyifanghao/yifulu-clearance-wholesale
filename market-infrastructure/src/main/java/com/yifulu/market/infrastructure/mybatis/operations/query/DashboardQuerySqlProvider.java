package com.yifulu.market.infrastructure.mybatis.operations.query;

import com.yifulu.market.infrastructure.mybatis.tx.AggregateCursorSqlProvider;
import com.yifulu.market.infrastructure.mybatis.tx.RelationalAggregateTable;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 经营看板与聚合状态分组计数受控动态 SQL 生成器（配合 {@link DashboardQueryMapper}）。
 *
 * <p>表名与列名全部取自 {@link RelationalAggregateTable} 编译期常量枚举，确保命中主键或二级覆盖索引（零 ALL / 零 index）。
 */
public final class DashboardQuerySqlProvider {
    private DashboardQuerySqlProvider() {
    }

    /** 按商家集合与状态分组统计数量（命中商家维度索引）。 */
    public static String countByMerchantFiltered(Map<String, Object> params) {
        RelationalAggregateTable table = Objects.requireNonNull(
                (RelationalAggregateTable) params.get("table"), "table");
        @SuppressWarnings("unchecked")
        List<String> merchantIds = (List<String>) Objects.requireNonNull(params.get("merchantIds"), "merchantIds");
        String merchantCol = Objects.requireNonNull(table.merchantColumn(), "merchantColumn");
        var sql = new StringBuilder();
        sql.append("SELECT ").append(merchantCol).append(" AS merchant_id, COUNT(*) AS row_count")
                .append(" FROM ").append(table.tableName())
                .append(" WHERE ").append(merchantCol).append(" IN (");
        for (int index = 0; index < merchantIds.size(); index++) {
            if (index > 0) {
                sql.append(", ");
            }
            sql.append("#{merchantIds[").append(index).append("]}");
        }
        sql.append(")");
        AggregateCursorSqlProvider.appendStatePredicate(sql, table, params.get("state"));
        sql.append(" GROUP BY ").append(merchantCol);
        return sql.toString();
    }

    /** 按聚合状态分组统计数量（支持可选商家范围，命中主键或商家二级索引）。 */
    public static String countByStateFiltered(Map<String, Object> params) {
        RelationalAggregateTable table = Objects.requireNonNull(
                (RelationalAggregateTable) params.get("table"), "table");
        String merchantId = (String) params.get("merchantId");
        String stateExpr = buildStateSelectExpr(table);
        var sql = new StringBuilder();
        sql.append("SELECT ").append(stateExpr).append(" AS state_key, COUNT(*) AS row_count")
                .append(" FROM ").append(table.tableName());
        if (merchantId != null && table.merchantColumn() != null) {
            sql.append(" WHERE ").append(table.merchantColumn()).append(" = #{merchantId}");
        } else if (table.hasLeadingStateIndex()
                && table.stateMode() == RelationalAggregateTable.StateMode.TEXT_COLUMN) {
            sql.append(" WHERE ").append(table.stateColumn()).append(" > ''");
        } else {
            sql.append(" WHERE ").append(table.pkColumn()).append(" > ''");
        }
        sql.append(" GROUP BY ").append(stateExpr);
        return sql.toString();
    }

    private static String buildStateSelectExpr(RelationalAggregateTable table) {
        return switch (table.stateMode()) {
            case TEXT_COLUMN -> table.stateColumn();
            case ENABLED_FLAG -> "CASE WHEN " + table.stateColumn() + " = 1 THEN 'ACTIVE' ELSE 'DISABLED' END";
            case LEASE_EXPR -> "CASE WHEN leased_until > updated_at THEN 'LEASED' ELSE 'IDLE' END";
            case NONE -> "''";
        };
    }
}
