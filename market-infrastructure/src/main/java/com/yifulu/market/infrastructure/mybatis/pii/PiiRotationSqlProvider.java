package com.yifulu.market.infrastructure.mybatis.pii;

import java.util.Map;
import java.util.Objects;

/**
 * PII 加密列状态审计与 CAS 原地密钥轮换受控动态 SQL 生成器（配合 {@link PiiRotationMapper}）。
 *
 * <p>全部表名、主键列名与密文列名均取自 {@link PiiEncryptedColumn} 编译期白名单枚举，所有业务值走预编译参数绑定。
 */
public final class PiiRotationSqlProvider {
    private PiiRotationSqlProvider() {
    }

    /** 统计单张表单个加密列的未加密与陈旧密钥行数（命中 PRIMARY 范围索引）。 */
    public static String countPiiColumnStatus(Map<String, Object> params) {
        PiiEncryptedColumn column = requirePiiColumn(params);
        return "SELECT"
                + " COALESCE(SUM(CASE WHEN " + column.encColumn()
                + " COLLATE utf8mb4_bin NOT LIKE 'v1:%:%' THEN 1 ELSE 0 END), 0)"
                + " AS unencrypted_count,"
                + " COALESCE(SUM(CASE WHEN " + column.encColumn() + " COLLATE utf8mb4_bin LIKE 'v1:%:%'"
                + " AND " + column.encColumn() + " COLLATE utf8mb4_bin NOT LIKE #{activePrefixPattern} ESCAPE '!'"
                + " THEN 1 ELSE 0 END), 0) AS stale_key_count"
                + " FROM " + column.tableName()
                + " WHERE " + column.pkColumn() + " > ''"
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

    private static PiiEncryptedColumn requirePiiColumn(Map<String, Object> params) {
        return Objects.requireNonNull((PiiEncryptedColumn) params.get("column"), "column");
    }
}
