package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 资金流水对账报告主表（{@code reconciliation}）与差异明细子表（{@code reconciliation_mismatch}）
 * 原生受控 MyBatis Mapper。
 */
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
                   payee_ref_enc,
                   payee_ref_bidx,
                   compared_payments,
                   compared_refunds,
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
                   payee_ref_enc,
                   payee_ref_bidx,
                   compared_payments,
                   compared_refunds,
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
                   payee_ref_enc,
                   payee_ref_bidx,
                   compared_payments,
                   compared_refunds,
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
                   payee_ref_enc,
                   payee_ref_bidx,
                   compared_payments,
                   compared_refunds,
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
                   payee_ref_enc,
                   payee_ref_bidx,
                   compared_payments,
                   compared_refunds,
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
                   payee_ref_enc,
                   payee_ref_bidx,
                   compared_payments,
                   compared_refunds,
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

    /** 无锁快照读取单份对账报告的差异明细（按 seq_no 升序还原，命中 uk_reconciliation_mismatch_seq）。 */
    @Select("""
            SELECT reconciliation_id,
                   seq_no,
                   detail_enc
            FROM reconciliation_mismatch
            WHERE reconciliation_id = #{reconciliationId}
            ORDER BY seq_no ASC
            """)
    List<ReconciliationMismatchRow> selectMismatchesByReconciliationId(
            @Param("reconciliationId") String reconciliationId);

    /** 批量加载多份对账报告的差异明细以消除 N+1（命中 uk_reconciliation_mismatch_seq）。 */
    @Select("""
            <script>
            SELECT reconciliation_id,
                   seq_no,
                   detail_enc
            FROM reconciliation_mismatch
            WHERE reconciliation_id IN
            <foreach collection="reconciliationIds" item="rid" open="(" separator="," close=")">
                #{rid}
            </foreach>
            ORDER BY reconciliation_id ASC, seq_no ASC
            </script>
            """)
    List<ReconciliationMismatchRow> selectMismatchesByReconciliationIds(
            @Param("reconciliationIds") List<String> reconciliationIds);

    /** 写入对账报告主表记录。 */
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
                payee_ref_enc,
                payee_ref_bidx,
                compared_payments,
                compared_refunds,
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
                #{payeeRefEnc},
                #{payeeRefBidx},
                #{comparedPayments},
                #{comparedRefunds},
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
            @Param("payeeRefEnc") String payeeRefEnc,
            @Param("payeeRefBidx") String payeeRefBidx,
            @Param("comparedPayments") int comparedPayments,
            @Param("comparedRefunds") int comparedRefunds,
            @Param("status") String status);

    /** 写入单条对账差异明细记录。 */
    @Insert("""
            INSERT INTO reconciliation_mismatch (
                reconciliation_id,
                seq_no,
                detail_enc
            ) VALUES (
                #{reconciliationId},
                #{seqNo},
                #{detailEnc}
            )
            """)
    int insertMismatch(
            @Param("reconciliationId") String reconciliationId,
            @Param("seqNo") int seqNo,
            @Param("detailEnc") String detailEnc);
}
