package com.yifulu.market.domain.merchant.adapter.repository;

import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import java.util.Optional;

/**
 * 经营主体商家（{@link Merchant}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层负责字段级 AAD 加解密、
 * {@code merchant_category} 子表原子维护以及在营/暂停态收款主体 {@code payeeRef} 的盲索引防重。
 */
public interface MerchantRelationalRepository {

    /** 按商家主键查询完整聚合（含经营类目集合）。 */
    Optional<Merchant> findById(String merchantId);

    /** 按店主用户 ID 查询归属商家（命中 {@code ix_merchant_owner_state}）。 */
    Optional<Merchant> findByOwnerUserId(String ownerUserId);

    /** 按规范化收款主体引用经盲索引 {@code payee_ref_bidx} 精确检索商家。 */
    Optional<Merchant> findByPayeeRef(String normalizedPayeeRef);

    /** 新增商家聚合（原子写入 {@code merchant}、{@code merchant_category} 及在营收款主体唯一占位）。 */
    void insert(Merchant merchant);

    /** 基于显式版本号执行乐观锁更新，版本不匹配时抛出 {@code VERSION_CONFLICT}。 */
    void updateWithOptimisticLock(Merchant merchant, long expectedVersion);

    /** 按商家状态执行主键游标分页查询，返回当前页与下一页游标。 */
    KeysetPage<Merchant> listByState(MerchantState state, String cursorId, int limit);

    /** 按状态字符串执行主键游标分页查询（委托强类型 {@link MerchantState} 校验）。 */
    default KeysetPage<Merchant> listByState(String state, String cursorId, int limit) {
        return listByState(MerchantState.parse(state), cursorId, limit);
    }
}
