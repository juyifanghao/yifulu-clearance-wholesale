package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Options.FlushCachePolicy;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 对公银行转账水单表（{@code payment_voucher}）受控原生 MyBatis Mapper（附件已内聚为 {@code evidence_ids_json}）。
 */
public interface PaymentVoucherMapper {

    /** 按水单主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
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

    /** 按银行流水参考号索引检索水单（命中 ix_payment_voucher_bank_ref）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   payment_id,
                   evidence_ids_json,
                   payer_note,
                   state,
                   reviewed_by,
                   bank_reference,
                   submitted_at,
                   pre_verified_by,
                   pre_verified_amount_cents,
                   pre_verified_received_at
            FROM payment_voucher
            WHERE bank_reference = #{bankReference}
            ORDER BY submitted_at DESC, id DESC
            """)
    List<PaymentVoucherRow> selectByBankReference(@Param("bankReference") String bankReference);

    /** 写入新水单主表记录。 */
    @Insert("""
            INSERT INTO payment_voucher (
                id,
                version,
                owner_id,
                merchant_id,
                payment_id,
                evidence_ids_json,
                payer_note,
                state,
                reviewed_by,
                bank_reference,
                submitted_at,
                pre_verified_by,
                pre_verified_amount_cents,
                pre_verified_received_at,
                updated_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{paymentId},
                #{evidenceIdsJson},
                #{payerNote},
                #{state},
                #{reviewedBy},
                #{bankReference},
                #{submittedAt},
                #{preVerifiedBy},
                #{preVerifiedAmountCents},
                #{preVerifiedReceivedAt},
                UTC_TIMESTAMP(3)
            )
            """)
    int insertVoucher(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("paymentId") String paymentId,
            @Param("evidenceIdsJson") String evidenceIdsJson,
            @Param("payerNote") String payerNote,
            @Param("state") String state,
            @Param("reviewedBy") String reviewedBy,
            @Param("bankReference") String bankReference,
            @Param("submittedAt") LocalDateTime submittedAt,
            @Param("preVerifiedBy") String preVerifiedBy,
            @Param("preVerifiedAmountCents") Long preVerifiedAmountCents,
            @Param("preVerifiedReceivedAt") LocalDateTime preVerifiedReceivedAt);

    /** 基于显式预期版本执行水单乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE payment_voucher
            SET version = version + 1,
                evidence_ids_json = #{evidenceIdsJson},
                payer_note = #{payerNote},
                state = #{state},
                reviewed_by = #{reviewedBy},
                bank_reference = #{bankReference},
                pre_verified_by = #{preVerifiedBy},
                pre_verified_amount_cents = #{preVerifiedAmountCents},
                pre_verified_received_at = #{preVerifiedReceivedAt},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND CAST(id AS BINARY) = CAST(#{id} AS BINARY)
              AND version = #{expectedVersion}
            """)
    int updateVoucherOptimistic(
            @Param("id") String id,
            @Param("evidenceIdsJson") String evidenceIdsJson,
            @Param("payerNote") String payerNote,
            @Param("state") String state,
            @Param("reviewedBy") String reviewedBy,
            @Param("bankReference") String bankReference,
            @Param("preVerifiedBy") String preVerifiedBy,
            @Param("preVerifiedAmountCents") Long preVerifiedAmountCents,
            @Param("preVerifiedReceivedAt") LocalDateTime preVerifiedReceivedAt,
            @Param("expectedVersion") long expectedVersion);
}
