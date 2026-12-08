package com.yifulu.market.infrastructure.mybatis.engine;

import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 关系型引擎受控动态 SQL 生成器（配合 {@link RelationalEngineQueryMapper} 与 {@link RelationalEngineWriteMapper}）。
 *
 * <p>全部表名与列名均取自 {@link RelationalAggregateTable} 编译期常量枚举，所有业务值统一经 MyBatis
 * {@code #{...}} 预编译占位符绑定，且强制生成命中主键或二级索引的查询条件（零 {@code ALL}、零 {@code index}）。
 */
public final class RelationalEngineSqlProvider {
    private RelationalEngineSqlProvider() {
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

    /** 按商家集合与状态分组统计数量（命中商家维度索引）。 */
    public static String countByMerchantFiltered(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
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
        if (table.scopedMerchantColumn()) {
            sql.append(" AND scope_type = 'MERCHANT'");
        }
        appendStatePredicate(sql, table, params.get("state"));
        sql.append(" GROUP BY ").append(merchantCol);
        return sql.toString();
    }

    /** 按聚合状态分组统计数量（支持可选商家范围，命中主键或商家二级索引）。 */
    public static String countByStateFiltered(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        String merchantId = (String) params.get("merchantId");
        String stateExpr = buildStateSelectExpr(table);
        var sql = new StringBuilder();
        sql.append("SELECT ").append(stateExpr).append(" AS state_key, COUNT(*) AS row_count")
                .append(" FROM ").append(table.tableName());
        if (merchantId != null && table.merchantColumn() != null) {
            sql.append(" WHERE ");
            appendMerchantPredicate(sql, table, merchantId);
        } else if (table.hasLeadingStateIndex()
                && table.stateMode() == RelationalAggregateTable.StateMode.TEXT_COLUMN) {
            sql.append(" WHERE ").append(table.stateColumn()).append(" > ''");
        } else {
            sql.append(" WHERE ").append(table.pkColumn()).append(" > ''");
        }
        sql.append(" GROUP BY ").append(stateExpr);
        return sql.toString();
    }

    /** 公开商品目录关系表直接检索挂牌 ID（listing + merchant + clearance_lot + wholesale_offer）。 */
    public static String searchCatalogIds(Map<String, Object> params) {
        var sql = new StringBuilder();
        sql.append("SELECT l.id FROM listing l")
                .append(" INNER JOIN merchant m ON m.id = l.merchant_id")
                .append(" LEFT JOIN clearance_lot cl ON l.scene = 'CLEARANCE' AND cl.id = l.target_id")
                .append(" LEFT JOIN wholesale_offer wo ON l.scene = 'WHOLESALE' AND wo.id = l.target_id")
                .append(" WHERE l.state = 'PUBLISHED'")
                .append(" AND m.state = 'ACTIVE'")
                .append(" AND (l.scene <> 'CLEARANCE' OR (cl.expires_at IS NOT NULL AND cl.expires_at > #{activeAt}))")
                .append(" AND l.id > #{afterId}");
        if (params.get("scene") != null) {
            sql.append(" AND l.scene = #{scene}");
        }
        if (params.get("category") != null) {
            sql.append(" AND l.category_code = #{category}");
        }
        if (params.get("merchantId") != null) {
            sql.append(" AND l.merchant_id = #{merchantId}");
        }
        if (params.get("spuId") != null) {
            sql.append(" AND l.spu_id = #{spuId}");
        }
        if (params.get("saleMode") != null) {
            sql.append(" AND COALESCE(cl.sale_mode, '') = #{saleMode}");
        }
        if (params.get("keywordLike") != null) {
            sql.append(" AND (l.title LIKE #{keywordLike} ESCAPE '!'")
                    .append(" OR COALESCE(wo.sku_code, '') LIKE #{keywordLike} ESCAPE '!')");
        }
        sql.append(" ORDER BY l.id ASC LIMIT #{limit}");
        return sql.toString();
    }

    /** 按主键显式加排他行锁（SELECT ... FOR UPDATE，命中 PRIMARY）。 */
    public static String lockRowById(Map<String, Object> params) {
        RelationalAggregateTable table = requireTable(params);
        return "SELECT " + table.pkColumn()
                + " FROM " + table.tableName()
                + " WHERE " + table.pkColumn() + " = #{id} FOR UPDATE";
    }

    /** 统计单张表单个加密列的未加密与陈旧密钥行数（命中 PRIMARY 范围索引）。 */
    public static String countPiiColumnStatus(Map<String, Object> params) {
        PiiEncryptedColumn column = requirePiiColumn(params);
        String pkPredicate = column.numericPk() ? column.pkColumn() + " > 0" : column.pkColumn() + " > ''";
        return "SELECT"
                + " COALESCE(SUM(CASE WHEN " + column.encColumn()
                + " COLLATE utf8mb4_bin NOT LIKE 'v1:%:%' THEN 1 ELSE 0 END), 0)"
                + " AS unencrypted_count,"
                + " COALESCE(SUM(CASE WHEN " + column.encColumn() + " COLLATE utf8mb4_bin LIKE 'v1:%:%'"
                + " AND " + column.encColumn() + " COLLATE utf8mb4_bin NOT LIKE #{activePrefixPattern} ESCAPE '!'"
                + " THEN 1 ELSE 0 END), 0) AS stale_key_count"
                + " FROM " + column.tableName()
                + " WHERE " + pkPredicate
                + " AND " + column.encColumn() + " IS NOT NULL";
    }

    /** 分批扫描单张表待重加密的陈旧密钥密文行（命中 PRIMARY 范围索引）。 */
    public static String selectStalePiiColumnBatch(Map<String, Object> params) {
        PiiEncryptedColumn column = requirePiiColumn(params);
        return "SELECT " + column.pkColumn() + " AS primary_key, " + column.encColumn() + " AS encrypted_value"
                + " FROM " + column.tableName()
                + " WHERE " + column.pkColumn() + " > #{afterPk}"
                + " AND " + column.encColumn() + " IS NOT NULL"
                + " AND (" + column.encColumn() + " COLLATE utf8mb4_bin NOT LIKE 'v1:%:%'"
                + " OR " + column.encColumn() + " COLLATE utf8mb4_bin NOT LIKE #{activePrefixPattern} ESCAPE '!')"
                + " ORDER BY " + column.pkColumn() + " ASC LIMIT #{limit}";
    }

    /** 基于 CAS 旧密文比对原地重加密单个 PII 字段（命中 PRIMARY，且不触发 ON UPDATE CURRENT_TIMESTAMP）。 */
    public static String updatePiiColumnValue(Map<String, Object> params) {
        PiiEncryptedColumn column = requirePiiColumn(params);
        String preserveTimestampClause = column.preserveUpdatedAt() ? ", updated_at = updated_at" : "";
        return "UPDATE " + column.tableName()
                + " SET " + column.encColumn() + " = #{newValue}" + preserveTimestampClause
                + " WHERE " + column.pkColumn() + " = #{primaryKey}"
                + " AND " + column.encColumn() + " COLLATE utf8mb4_bin = #{previousValue}";
    }

    private static RelationalAggregateTable requireTable(Map<String, Object> params) {
        return Objects.requireNonNull((RelationalAggregateTable) params.get("table"), "table");
    }

    private static PiiEncryptedColumn requirePiiColumn(Map<String, Object> params) {
        return Objects.requireNonNull((PiiEncryptedColumn) params.get("column"), "column");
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
            sql.append(" AND ");
            appendMerchantPredicate(sql, table, merchantId);
        }
        appendStatePredicate(sql, table, params.get("state"));
    }

    private static void appendMerchantPredicate(
            StringBuilder sql, RelationalAggregateTable table, String merchantId) {
        if (!table.scopedMerchantColumn()) {
            sql.append(table.merchantColumn()).append(" = #{merchantId}");
            return;
        }
        if (merchantId.isEmpty()) {
            sql.append("scope_type = 'PLATFORM' AND scope_id = ''");
        } else {
            sql.append("scope_type = 'MERCHANT' AND scope_id = #{merchantId}");
        }
    }

    private static void appendStatePredicate(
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

    private static String buildStateSelectExpr(RelationalAggregateTable table) {
        return switch (table.stateMode()) {
            case TEXT_COLUMN -> table.stateColumn();
            case ENABLED_FLAG -> "CASE WHEN " + table.stateColumn() + " = 1 THEN 'ACTIVE' ELSE 'DISABLED' END";
            case LEASE_EXPR -> "CASE WHEN leased_until > updated_at THEN 'LEASED' ELSE 'IDLE' END";
            case NONE -> "''";
        };
    }
}
