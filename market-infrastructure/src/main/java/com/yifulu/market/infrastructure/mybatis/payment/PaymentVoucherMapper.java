package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Options.FlushCachePolicy;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 对公银行转账水单主表（{@code payment_voucher}）与凭证附件子表（{@code payment_voucher_evidence}）受控原生 MyBatis Mapper。
 *
 * <p>严格落实主子表双 {@code FOR UPDATE} 当前读，消除 {@code REPEATABLE READ} 隔离级别下主表可见而附件子表快照滞后问题。
 */
public interface PaymentVoucherMapper {

    /** 按水单主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE id = #{id}
            """)
    PaymentVoucherRow selectById(@Param("id") String id);

    /** 按水单主键执行悲观行锁当前读（命中 PRIMARY）。 */
    @Options(flushCache = FlushCachePolicy.TRUE)
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE id = #{id}
            FOR UPDATE
            """)
    PaymentVoucherRow selectByIdForUpdate(@Param("id") String id);

    /** 按水单主键与归属商家 ID 点查（命中 PRIMARY，防跨商家越权）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    PaymentVoucherRow selectByIdAndMerchantId(
            @Param("id") String id, @Param("merchantId") String merchantId);

    /** 按水单主键与买方用户 ID 点查（命中 PRIMARY，防跨买家越权）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    PaymentVoucherRow selectByIdAndOwnerId(
            @Param("id") String id, @Param("ownerId") String ownerId);

    /** 按关联支付单 ID 倒序查询全部水单（命中 ix_payment_voucher_payment）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE payment_id = #{paymentId}
            ORDER BY submitted_at DESC, id DESC
            """)
    List<PaymentVoucherRow> selectByPaymentId(@Param("paymentId") String paymentId);

    /** 商家视角按状态分页首页（命中 ix_payment_voucher_merchant_state）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY submitted_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<PaymentVoucherRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标翻页（命中 ix_payment_voucher_merchant_state）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND (submitted_at < #{cursorSubmittedAt}
                   OR (submitted_at = #{cursorSubmittedAt} AND id < #{cursorId}))
            ORDER BY submitted_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<PaymentVoucherRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorSubmittedAt") LocalDateTime cursorSubmittedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按银行流水参考号盲索引检索水单（命中 ix_payment_voucher_bank_ref_bidx）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   payer_note_enc,
                   state,
                   reviewed_by,
                   bank_reference_enc,
                   bank_reference_bidx,
                   submitted_at
            FROM payment_voucher
            WHERE bank_reference_bidx = #{bankReferenceBidx}
            ORDER BY submitted_at DESC, id DESC
            """)
    List<PaymentVoucherRow> selectByBankReferenceBidx(@Param("bankReferenceBidx") String bankReferenceBidx);

    /** 写入新水单主表记录。 */
    @Insert("""
            INSERT INTO payment_voucher (
                id,
                version,
                owner_id,
                merchant_id,
                payment_id,
                payer_note_enc,
                state,
                reviewed_by,
                bank_reference_enc,
                bank_reference_bidx,
                submitted_at,
                updated_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{paymentId},
                #{payerNoteEnc},
                #{state},
                #{reviewedBy},
                #{bankReferenceEnc},
                #{bankReferenceBidx},
                #{submittedAt},
                UTC_TIMESTAMP(3)
            )
            """)
    int insertVoucher(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("paymentId") String paymentId,
            @Param("payerNoteEnc") String payerNoteEnc,
            @Param("state") String state,
            @Param("reviewedBy") String reviewedBy,
            @Param("bankReferenceEnc") String bankReferenceEnc,
            @Param("bankReferenceBidx") String bankReferenceBidx,
            @Param("submittedAt") LocalDateTime submittedAt);

    /** 基于显式预期版本执行水单乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE payment_voucher
            SET version = version + 1,
                payer_note_enc = #{payerNoteEnc},
                state = #{state},
                reviewed_by = #{reviewedBy},
                bank_reference_enc = #{bankReferenceEnc},
                bank_reference_bidx = #{bankReferenceBidx},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND CAST(id AS BINARY) = CAST(#{id} AS BINARY)
              AND version = #{expectedVersion}
            """)
    int updateVoucherOptimistic(
            @Param("id") String id,
            @Param("payerNoteEnc") String payerNoteEnc,
            @Param("state") String state,
            @Param("reviewedBy") String reviewedBy,
            @Param("bankReferenceEnc") String bankReferenceEnc,
            @Param("bankReferenceBidx") String bankReferenceBidx,
            @Param("expectedVersion") long expectedVersion);

    /** 按水单主键查询有序附件 ID 列表（命中 PRIMARY）。 */
    @Select("""
            SELECT evidence_id
            FROM payment_voucher_evidence
            WHERE voucher_id = #{voucherId}
            ORDER BY seq_no ASC
            """)
    List<String> selectEvidenceIdsByVoucherId(@Param("voucherId") String voucherId);

    /** 按水单主键执行附件子表 FOR UPDATE 当前读（命中 PRIMARY，确保与主表 FOR UPDATE 视图一致）。 */
    @Options(flushCache = FlushCachePolicy.TRUE)
    @Select("""
            SELECT evidence_id
            FROM payment_voucher_evidence
            WHERE voucher_id = #{voucherId}
            ORDER BY seq_no ASC
            FOR UPDATE
            """)
    List<String> selectEvidenceIdsByVoucherIdForUpdate(@Param("voucherId") String voucherId);

    /** 按水单 ID 集合批量加载附件明细，消除分页与列表查询 N+1（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT voucher_id, seq_no, evidence_id
            FROM payment_voucher_evidence
            WHERE voucher_id IN
            <foreach collection="voucherIds" item="vid" open="(" separator="," close=")">
                #{vid}
            </foreach>
            ORDER BY voucher_id ASC, seq_no ASC
            </script>
            """)
    List<PaymentVoucherEvidenceRow> selectEvidencesByVoucherIds(@Param("voucherIds") List<String> voucherIds);

    /** 写入单条水单凭证附件记录。 */
    @Insert("""
            INSERT INTO payment_voucher_evidence (voucher_id, seq_no, evidence_id)
            VALUES (#{voucherId}, #{seqNo}, #{evidenceId})
            """)
    int insertEvidence(
            @Param("voucherId") String voucherId,
            @Param("seqNo") int seqNo,
            @Param("evidenceId") String evidenceId);

    /** 按水单主键清理旧附件明细（命中 PRIMARY）。 */
    @Delete("""
            DELETE FROM payment_voucher_evidence
            WHERE voucher_id = #{voucherId}
              AND CAST(voucher_id AS BINARY) = CAST(#{voucherId} AS BINARY)
            """)
    int deleteEvidencesByVoucherId(@Param("voucherId") String voucherId);
}
