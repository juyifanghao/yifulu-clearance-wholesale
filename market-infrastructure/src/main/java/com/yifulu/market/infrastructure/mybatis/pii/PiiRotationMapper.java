package com.yifulu.market.infrastructure.mybatis.pii;

import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.SelectProvider;
import org.apache.ibatis.annotations.UpdateProvider;

/**
 * V1 关系表字段级 PII 加密状态审计与在线分批密钥轮换受控 MyBatis Mapper。
 */
public interface PiiRotationMapper {

    /** 统计单个加密列的明文/非法密文数与陈旧密钥版本数（命中 PRIMARY 范围索引）。 */
    @SelectProvider(type = PiiRotationSqlProvider.class, method = "countPiiColumnStatus")
    PiiStatusCountRow countPiiColumnStatus(
            @Param("column") PiiEncryptedColumn column,
            @Param("activePrefixPattern") String activePrefixPattern);

    /** 扫描单个字符串主键表中待重加密的加密列批次（命中 PRIMARY 范围索引）。 */
    @SelectProvider(type = PiiRotationSqlProvider.class, method = "selectStalePiiColumnBatch")
    List<PiiColumnRow> selectStalePiiColumnBatch(
            @Param("column") PiiEncryptedColumn column,
            @Param("activePrefixPattern") String activePrefixPattern,
            @Param("afterPk") String afterPk,
            @Param("limit") int limit);

    /** CAS 原地更新单个字符串主键表的加密列密文（命中 PRIMARY）。 */
    @UpdateProvider(type = PiiRotationSqlProvider.class, method = "updatePiiColumnValue")
    int updatePiiColumnValue(
            @Param("column") PiiEncryptedColumn column,
            @Param("primaryKey") String primaryKey,
            @Param("newValue") String newValue,
            @Param("previousValue") String previousValue);
}
