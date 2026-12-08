package com.yifulu.market.domain.merchant.adapter.repository;

import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import java.util.List;
import java.util.Optional;

/**
 * 代发供应商（{@link Supplier}）关系型仓储端口。
 *
 * <p>维护 {@code supplier} 主表与 {@code supplier_member} 成员子表原子一致性，
 * 提供跨商家隔离查询、基于唯一盲索引与常量时间校验的 API Key 鉴权反查，
 * 以及面向 {@code /api/me} 的用户归属启用供应商 O(1) 索引反查。
 */
public interface SupplierRelationalRepository {

    /** 按供应商主键查询完整聚合（含成员用户 ID 集合）。 */
    Optional<Supplier> findById(String supplierId);

    /** 按供应商主键与所属商家 ID 联合查询，跨商家访问显式返回空结果。 */
    Optional<Supplier> findByIdAndMerchantId(String supplierId, String merchantId);

    /**
     * 按 API 密钥哈希查找处于 {@code ACTIVE} 状态且密钥未吊销的供应商。
     *
     * <p>通过 {@code uk_supplier_api_key_bidx} 精确定位后解密 {@code api_key_hash_enc} 并做常量时间比对，
     * 已停用（{@code DISABLED}）或已吊销密钥的供应商一律返回空。
     */
    Optional<Supplier> findActiveByApiKeyHash(String apiKeyHash);

    /** 新增供应商及其成员关系子表。 */
    void insert(Supplier supplier);

    /** 基于显式预期版本执行乐观锁更新，并原子同步 {@code supplier_member} 成员子表。 */
    void updateWithOptimisticLock(Supplier supplier, long expectedVersion);

    /** 按商家与可选状态查询供应商列表（{@code state} 为空时返回该商家全部状态供应商）。 */
    List<Supplier> listByMerchant(String merchantId, String state, int limit);

    /** 按成员用户 ID 反查其归属的全部 {@code ACTIVE} 供应商（命中 {@code ix_supplier_member_user}）。 */
    List<Supplier> listActiveByMemberUserId(String userId);
}
