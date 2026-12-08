package com.yifulu.market.infrastructure.mybatis.engine;

import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.SelectProvider;
import org.apache.ibatis.annotations.Update;
import org.apache.ibatis.annotations.UpdateProvider;

/**
 * V1–V4 关系表字段级 PII 加密状态审计与在线分批密钥轮换受控 MyBatis Mapper。
 */
public interface RelationalEnginePiiMapper {

    /** 统计单个加密列的明文/非法密文数与陈旧密钥版本数（命中 PRIMARY 范围索引）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "countPiiColumnStatus")
    PiiStatusCountRow countPiiColumnStatus(
            @Param("column") PiiEncryptedColumn column,
            @Param("activePrefixPattern") String activePrefixPattern);

    /** 扫描单个字符串主键表中待重加密的加密列批次（命中 PRIMARY 范围索引）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectStalePiiColumnBatch")
    List<PiiColumnRow> selectStalePiiColumnBatch(
            @Param("column") PiiEncryptedColumn column,
            @Param("activePrefixPattern") String activePrefixPattern,
            @Param("afterPk") String afterPk,
            @Param("limit") int limit);

    /** CAS 原地更新单个字符串主键表的加密列密文（命中 PRIMARY）。 */
    @UpdateProvider(type = RelationalEngineSqlProvider.class, method = "updatePiiColumnValue")
    int updatePiiColumnValue(
            @Param("column") PiiEncryptedColumn column,
            @Param("primaryKey") String primaryKey,
            @Param("newValue") String newValue,
            @Param("previousValue") String previousValue);

    /** 扫描对账差异明细表（数值主键）待重加密批次（命中 PRIMARY 范围索引）。 */
    @Select("""
            SELECT id AS row_id,
                   reconciliation_id,
                   seq_no,
                   detail_enc AS encrypted_value
            FROM reconciliation_mismatch
            WHERE id > #{afterId}
              AND (detail_enc COLLATE utf8mb4_bin NOT LIKE 'v1:%:%'
                   OR detail_enc COLLATE utf8mb4_bin NOT LIKE #{activePrefixPattern} ESCAPE '!')
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<PiiMismatchColumnRow> selectStaleReconciliationMismatchBatch(
            @Param("activePrefixPattern") String activePrefixPattern,
            @Param("afterId") long afterId,
            @Param("limit") int limit);

    /** CAS 原地更新对账差异明细表密文列（命中 PRIMARY）。 */
    @Update("""
            UPDATE reconciliation_mismatch
            SET detail_enc = #{newValue}
            WHERE id = #{rowId}
              AND detail_enc COLLATE utf8mb4_bin = #{previousValue}
            """)
    int updateReconciliationMismatchCiphertext(
            @Param("rowId") long rowId,
            @Param("newValue") String newValue,
            @Param("previousValue") String previousValue);
}
