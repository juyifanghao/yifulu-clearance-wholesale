package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 对公银行转账水单表（{@code payment_voucher}）受控原生 MyBatis Mapper（附件已内聚为 {@code evidence_ids_json}）。
 */
public interface PaymentVoucherMapper {

    /** 按水单主键点查（命中 PRIMARY）。 */
    PaymentVoucherRow selectById(@Param("id") String id);

    /** 按水单主键执行悲观行锁当前读（命中 PRIMARY）。 */
    PaymentVoucherRow selectByIdForUpdate(@Param("id") String id);

    /** 按水单主键与归属商家 ID 点查（命中 PRIMARY，防跨商家越权）。 */
    PaymentVoucherRow selectByIdAndMerchantId(
            @Param("id") String id, @Param("merchantId") String merchantId);

    /** 按水单主键与买方用户 ID 点查（命中 PRIMARY，防跨买家越权）。 */
    PaymentVoucherRow selectByIdAndOwnerId(
            @Param("id") String id, @Param("ownerId") String ownerId);

    /** 按关联支付单 ID 倒序查询全部水单（命中 ix_payment_voucher_payment）。 */
    List<PaymentVoucherRow> selectByPaymentId(@Param("paymentId") String paymentId);

    /** 商家视角按状态分页首页（命中 ix_payment_voucher_merchant_state）。 */
    List<PaymentVoucherRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标翻页（命中 ix_payment_voucher_merchant_state）。 */
    List<PaymentVoucherRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorSubmittedAt") LocalDateTime cursorSubmittedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按银行流水参考号索引检索水单（命中 ix_payment_voucher_bank_ref）。 */
    List<PaymentVoucherRow> selectByBankReference(@Param("bankReference") String bankReference);

    /** 写入新水单主表记录。 */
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
