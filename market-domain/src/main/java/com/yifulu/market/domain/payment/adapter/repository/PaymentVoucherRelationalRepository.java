package com.yifulu.market.domain.payment.adapter.repository;

import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import java.util.List;
import java.util.Optional;

/**
 * 对公银行转账水单（{@link PaymentVoucher}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring / MyBatis / SQL 依赖；实现层保障主表 {@code payment_voucher} 与附件子表
 * {@code payment_voucher_evidence} 同快照一致读取、同 {@code FOR UPDATE} 当前读与同事务原子写入。
 */
public interface PaymentVoucherRelationalRepository {

    /** 按水单主键查询完整聚合（单快照加载主表与全部附件 ID）。 */
    Optional<PaymentVoucher> findById(String voucherId);

    /** 按水单主键执行主子表同为 {@code FOR UPDATE} 的当前读，防止 {@code REPEATABLE READ} 幻影缺附件。 */
    Optional<PaymentVoucher> findByIdForUpdate(String voucherId);

    /** 按水单主键与归属商家 ID 点查（防跨商家越权）。 */
    Optional<PaymentVoucher> findByIdAndMerchantId(String voucherId, String merchantId);

    /** 按水单主键与买方用户 ID 点查（防跨买家越权）。 */
    Optional<PaymentVoucher> findByIdAndOwnerId(String voucherId, String ownerId);

    /** 按关联支付单 ID 倒序查询全部水单（命中 {@code ix_payment_voucher_payment}）。 */
    List<PaymentVoucher> listByPaymentId(String paymentId);

    /** 商家视角按状态执行提交时间倒序游标分页（命中 {@code ix_payment_voucher_merchant_state}）。 */
    PaymentKeysetPage<PaymentVoucher> listByMerchantKeyset(
            String merchantId, PaymentVoucherState state, PaymentKeysetCursor cursor, int limit);

    /** 按规范化银行流水参考号经 {@code ix_payment_voucher_bank_ref_bidx} 盲索引精确检索并解密核验。 */
    List<PaymentVoucher> findByBankReference(String normalizedBankRef);

    /** 新增水单聚合及全部凭证附件（同事务原子落库，敏感字段绑定主键 AAD）。 */
    void insert(PaymentVoucher voucher);

    /** 基于显式预期版本执行水单乐观锁更新并原子同步附件子表，版本不匹配抛 {@code VERSION_CONFLICT}。 */
    void updateWithOptimisticLock(PaymentVoucher voucher, long expectedVersion);
}
