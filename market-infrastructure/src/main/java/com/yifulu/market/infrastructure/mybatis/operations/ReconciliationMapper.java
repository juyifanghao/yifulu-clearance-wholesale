package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 资金流水对账报告表（{@code reconciliation}）原生受控 MyBatis Mapper。 */
public interface ReconciliationMapper {

    /** 按主键点查对账报告主记录（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   created_at,
                   source_reference,
                   compared_rows,
                   period_start,
                   period_end,
                   channel,
                   payee_ref,
                   compared_payments,
                   compared_refunds,
                   mismatches_json,
                   status
            FROM reconciliation
            WHERE id = #{id}
            """)
    ReconciliationRow selectById(@Param("id") String id);

    /** 按主键与商家 ID 隔离点查对账报告主记录（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   created_at,
                   source_reference,
                   compared_rows,
                   period_start,
                   period_end,
                   channel,
                   payee_ref,
                   compared_payments,
                   compared_refunds,
                   mismatches_json,
                   status
            FROM reconciliation
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    ReconciliationRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按对账状态倒序查询首页（命中 ix_reconciliation_status_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   created_at,
                   source_reference,
                   compared_rows,
                   period_start,
                   period_end,
                   channel,
                   payee_ref,
                   compared_payments,
                   compared_refunds,
                   mismatches_json,
                   status
            FROM reconciliation
            WHERE status = #{status}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReconciliationRow> selectByStatusFirstPage(
            @Param("status") String status,
            @Param("limit") int limit);

    /** 按对账状态执行复合游标下一页查询（命中 ix_reconciliation_status_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   created_at,
                   source_reference,
                   compared_rows,
                   period_start,
                   period_end,
                   channel,
                   payee_ref,
                   compared_payments,
                   compared_refunds,
                   mismatches_json,
                   status
            FROM reconciliation
            WHERE status = #{status}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReconciliationRow> selectByStatusNextPage(
            @Param("status") String status,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按商家 ID 倒序查询首页（命中 ix_reconciliation_merchant_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   created_at,
                   source_reference,
                   compared_rows,
                   period_start,
                   period_end,
                   channel,
                   payee_ref,
                   compared_payments,
                   compared_refunds,
                   mismatches_json,
                   status
            FROM reconciliation
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReconciliationRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按商家 ID 执行复合游标下一页查询（命中 ix_reconciliation_merchant_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   created_at,
                   source_reference,
                   compared_rows,
                   period_start,
                   period_end,
                   channel,
                   payee_ref,
                   compared_payments,
                   compared_refunds,
                   mismatches_json,
                   status
            FROM reconciliation
            WHERE merchant_id = #{merchantId}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReconciliationRow> selectByMerchantNextPage(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 写入对账报告记录（差异明细以 mismatches_json 单表原子落库）。 */
    @Insert("""
            INSERT INTO reconciliation (
                id,
                version,
                owner_id,
                merchant_id,
                created_at,
                source_reference,
                compared_rows,
                period_start,
                period_end,
                channel,
                payee_ref,
                compared_payments,
                compared_refunds,
                mismatches_json,
                status
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{createdAt},
                #{sourceReference},
                #{comparedRows},
                #{periodStart},
                #{periodEnd},
                #{channel},
                #{payeeRef},
                #{comparedPayments},
                #{comparedRefunds},
                #{mismatchesJson},
                #{status}
            )
            """)
    int insertReconciliation(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("sourceReference") String sourceReference,
            @Param("comparedRows") int comparedRows,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd,
            @Param("channel") String channel,
            @Param("payeeRef") String payeeRef,
            @Param("comparedPayments") int comparedPayments,
            @Param("comparedRefunds") int comparedRefunds,
            @Param("mismatchesJson") String mismatchesJson,
            @Param("status") String status);
}
