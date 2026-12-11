package com.yifulu.market.infrastructure.mybatis.tx;

import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 通用聚合游标分页与主键行锁受控动态 SQL 生成器（配合 {@link AggregateCursorQueryMapper}）。
 *
 * <p>全部表名与列名均取自 {@link RelationalAggregateTable} 编译期常量枚举，所有业务值统一经 MyBatis
 * {@code #{...}} 预编译占位符绑定，且强制生成命中主键或二级索引的查询条件（零 {@code ALL}、零 {@code index}）。
 */
public final class AggregateCursorSqlProvider {
    private AggregateCursorSqlProvider() {
    }

    /** 按可选 owner/merchant/state 与主键游标查询聚合 ID 列表（始终命中 PRIMARY 或二级索引）。 */
    public static String selectAggregateIdsByFilter(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        var sql = new StringBuilder();
        sql.append("SELECT ").append(table.pkColumn())
                .append(" FROM ").append(table.tableName())
                .append(" WHERE ").append(table.pkColumn()).append(" > #{afterId}");
        appendScopePredicates(sql, table, params);
        sql.append(" ORDER BY ").append(table.pkColumn()).append(" ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 按最新时间戳倒序 + 主键升序游标分页查询 (id, sortTime)。 */
    public static String selectAggregateNewestKeysByFilter(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        boolean hasCursor = Boolean.TRUE.equals(params.get("hasCursor"));
        var sql = new StringBuilder();
        sql.append("SELECT ").append(table.pkColumn()).append(" AS id, ")
                .append(table.sortTimeColumn()).append(" AS sort_time")
                .append(" FROM ").append(table.tableName())
                .append(" WHERE ");
        var scopePredicates = new StringBuilder();
        appendScopePredicates(scopePredicates, table, params);
        if (scopePredicates.isEmpty()) {
            sql.append(table.pkColumn()).append(" > ''");
        } else {
            sql.append(scopePredicates.substring(5));
        }
        appendNewestCursorPredicate(sql, table.sortTimeColumn(), table.pkColumn(), hasCursor);
        sql.append(" ORDER BY ").append(table.sortTimeColumn()).append(" DESC, ")
                .append(table.pkColumn()).append(" ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 按关联订单 ID 下推筛选并按最新时间戳倒序 + 主键升序分页查询 (id, sortTime)。 */
    public static String selectAggregateNewestKeysByOrderId(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        if (!table.supportsOrderIdPushdown()) {
            throw new IllegalArgumentException("表不支持 order_id 下推: " + table.tableName());
        }
        boolean hasCursor = Boolean.TRUE.equals(params.get("hasCursor"));
        var sql = new StringBuilder();
        sql.append("SELECT ").append(table.pkColumn()).append(" AS id, ")
                .append(table.sortTimeColumn()).append(" AS sort_time")
                .append(" FROM ").append(table.tableName())
                .append(" WHERE order_id = #{orderId}");
        appendScopePredicates(sql, table, params);
        appendNewestCursorPredicate(sql, table.sortTimeColumn(), table.pkColumn(), hasCursor);
        sql.append(" ORDER BY ").append(table.sortTimeColumn()).append(" DESC, ")
                .append(table.pkColumn()).append(" ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 按主键解析单条聚合的排序时间戳（供裸 ID 游标转换，命中 PRIMARY）。 */
    public static String selectAggregateSortTimeById(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        var sql = new StringBuilder();
        sql.append("SELECT ").append(table.sortTimeColumn())
                .append(" FROM ").append(table.tableName())
                .append(" WHERE ").append(table.pkColumn()).append(" = #{id}");
        appendScopePredicates(sql, table, params);
        return sql.toString();
    }

    /** 按主键与关联订单 ID 解析单条聚合的排序时间戳（供裸 ID 游标转换，命中 PRIMARY）。 */
    public static String selectAggregateSortTimeByIdAndOrderId(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        var sql = new StringBuilder();
        sql.append("SELECT ").append(table.sortTimeColumn())
                .append(" FROM ").append(table.tableName())
                .append(" WHERE ").append(table.pkColumn()).append(" = #{id}")
                .append(" AND order_id = #{orderId}");
        appendScopePredicates(sql, table, params);
        return sql.toString();
    }

    /** 按代发供应商集合下推查询代发包裹最新倒序游标分页键（命中 ix_shipment_supplier_mode_*）。 */
    public static String selectSupplierShipmentNewestKeys(Map<String, Object> params) {
        boolean hasCursor = Boolean.TRUE.equals(params.get("hasCursor"));
        var sql = new StringBuilder();
        sql.append("SELECT id AS id, updated_at AS sort_time FROM shipment WHERE ");
        appendInClause(sql, "supplier_id", "supplierIds", requireNonEmptyList(params, "supplierIds"));
        sql.append(" AND fulfillment_mode = 'SUPPLIER_DROPSHIP'");
        if (params.get("orderId") != null) {
            sql.append(" AND order_id = #{orderId}");
        }
        if (params.get("state") != null) {
            sql.append(" AND state = #{state}");
        }
        appendNewestCursorPredicate(sql, "updated_at", "id", hasCursor);
        sql.append(" ORDER BY updated_at DESC, id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 按主键解析单条代发包裹的排序时间戳（命中 PRIMARY）。 */
    public static String selectSupplierShipmentSortTimeById(Map<String, Object> params) {
        var sql = new StringBuilder();
        sql.append("SELECT updated_at FROM shipment WHERE id = #{id} AND ");
        appendInClause(sql, "supplier_id", "supplierIds", requireNonEmptyList(params, "supplierIds"));
        sql.append(" AND fulfillment_mode = 'SUPPLIER_DROPSHIP'");
        if (params.get("orderId") != null) {
            sql.append(" AND order_id = #{orderId}");
        }
        if (params.get("state") != null) {
            sql.append(" AND state = #{state}");
        }
        return sql.toString();
    }

    /** 按代发供应商集合下推查询代发派单最新倒序游标分页键（命中 ix_dispatch_supplier_*）。 */
    public static String selectSupplierDispatchNewestKeys(Map<String, Object> params) {
        boolean hasCursor = Boolean.TRUE.equals(params.get("hasCursor"));
        var sql = new StringBuilder();
        sql.append("SELECT id AS id, updated_at AS sort_time FROM fulfillment_dispatch WHERE ");
        appendInClause(sql, "supplier_id", "supplierIds", requireNonEmptyList(params, "supplierIds"));
        if (params.get("orderId") != null) {
            sql.append(" AND order_id = #{orderId}");
        }
        if (params.get("state") != null) {
            sql.append(" AND state = #{state}");
        }
        appendNewestCursorPredicate(sql, "updated_at", "id", hasCursor);
        sql.append(" ORDER BY updated_at DESC, id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 按主键解析单条代发派单的排序时间戳（命中 PRIMARY）。 */
    public static String selectSupplierDispatchSortTimeById(Map<String, Object> params) {
        var sql = new StringBuilder();
        sql.append("SELECT updated_at FROM fulfillment_dispatch WHERE id = #{id} AND ");
        appendInClause(sql, "supplier_id", "supplierIds", requireNonEmptyList(params, "supplierIds"));
        if (params.get("orderId") != null) {
            sql.append(" AND order_id = #{orderId}");
        }
        if (params.get("state") != null) {
            sql.append(" AND state = #{state}");
        }
        return sql.toString();
    }

    /** 按主键显式加排他行锁（SELECT ... FOR UPDATE，命中 PRIMARY）。 */
    public static String lockRowById(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        return "SELECT " + table.pkColumn()
                + " FROM " + table.tableName()
                + " WHERE " + table.pkColumn() + " = #{id} FOR UPDATE";
    }

    public static void appendStatePredicate(
            StringBuilder sql, RelationalAggregateTable table, Object rawState) {
        if (rawState == null) {
            return;
        }
        String state = rawState.toString();
        switch (table.stateMode()) {
            case TEXT_COLUMN -> sql.append(" AND ").append(table.stateColumn()).append(" = #{state}");
            case ENABLED_FLAG -> sql.append(" AND ").append(table.stateColumn())
                    .append("ACTIVE".equals(state) ? " = 1" : " = 0");
            case LEASE_EXPR -> sql.append("LEASED".equals(state)
                    ? " AND leased_until > updated_at"
                    : " AND leased_until <= updated_at");
            case NONE -> {
                // 常量空状态已在调用前静态校验
            }
        }
    }

    private static RelationalAggregateTable requireTable(Map<String, Object> params) {
        return Objects.requireNonNull((RelationalAggregateTable) params.get("table"), "table");
    }

    @SuppressWarnings("unchecked")
    private static List<String> requireNonEmptyList(Map<String, Object> params, String key) {
        List<String> values = (List<String>) Objects.requireNonNull(params.get(key), key);
        if (values.isEmpty()) {
            throw new IllegalArgumentException(key + " 不能为空");
        }
        return values;
    }

    private static void appendInClause(
            StringBuilder sql, String column, String paramName, List<String> values) {
        if (values.size() == 1) {
            sql.append(column).append(" = #{").append(paramName).append("[0]}");
            return;
        }
        sql.append(column).append(" IN (");
        for (int index = 0; index < values.size(); index++) {
            if (index > 0) {
                sql.append(", ");
            }
            sql.append("#{").append(paramName).append("[").append(index).append("]}");
        }
        sql.append(")");
    }

    private static void appendNewestCursorPredicate(
            StringBuilder sql, String sortCol, String pkCol, boolean hasCursor) {
        if (!hasCursor) {
            return;
        }
        sql.append(" AND ").append(sortCol).append(" <= #{cursorTime}")
                .append(" AND (").append(sortCol).append(" < #{cursorTime}")
                .append(" OR (").append(sortCol).append(" = #{cursorTime}")
                .append(" AND ").append(pkCol).append(" > #{cursorId}))");
    }

    private static void appendScopePredicates(
            StringBuilder sql, RelationalAggregateTable table, Map<String, Object> params) {
        Object ownerId = params.get("ownerId");
        if (ownerId != null && table.ownerColumn() != null) {
            sql.append(" AND ").append(table.ownerColumn()).append(" = #{ownerId}");
        }
        String merchantId = (String) params.get("merchantId");
        if (merchantId != null && table.merchantColumn() != null) {
            sql.append(" AND ").append(table.merchantColumn()).append(" = #{merchantId}");
        }
        appendStatePredicate(sql, table, params.get("state"));
    }
}
