package com.yifulu.market.infrastructure.mybatis.merchant;

import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 代发供应商表（{@code supplier}）与成员子表（{@code supplier_member}）受控 MyBatis Mapper。 */
public interface SupplierMapper {

    /** 按供应商主键点查（命中 PRIMARY）。 */
    SupplierRow selectById(@Param("id") String id);

    /** 按供应商主键与所属商家 ID 联合点查，阻断跨商家越权（命中 PRIMARY）。 */
    SupplierRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按 API 密钥 SHA-256 摘要定位启用且未吊销密钥的供应商（命中 uk_supplier_api_key_hash）。 */
    SupplierRow selectActiveByApiKeyHash(@Param("apiKeyHash") String apiKeyHash);

    /** 按商家与指定状态查询供应商列表（命中 ix_supplier_merchant_state）。 */
    List<SupplierRow> selectByMerchantAndState(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按商家查询全部状态供应商列表（命中 ix_supplier_merchant_state 前缀）。 */
    List<SupplierRow> selectByMerchantAllStates(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按成员用户 ID 反查其归属的全部启用供应商（命中 ix_supplier_member_user + PRIMARY）。 */
    List<SupplierRow> selectActiveByMemberUserId(@Param("userId") String userId);

    /** 查询单个供应商的全部成员用户 ID（覆盖索引 PRIMARY）。 */
    List<String> selectMemberUserIdsBySupplierId(@Param("supplierId") String supplierId);

    /** 按供应商 ID 集合批量查询成员列表，消除 N+1（覆盖索引 PRIMARY）。 */
    List<SupplierMemberRow> selectMembersBySupplierIds(@Param("supplierIds") List<String> supplierIds);

    /** 写入新供应商主表记录。 */
    int insertSupplier(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("contactName") String contactName,
            @Param("contactPhone") String contactPhone,
            @Param("state") String state,
            @Param("apiKeyHash") String apiKeyHash,
            @Param("apiKeyPrefix") String apiKeyPrefix,
            @Param("note") String note);

    /** 基于主键、所属商家与显式预期版本执行乐观锁更新（命中 PRIMARY）。 */
    int updateSupplierOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("contactName") String contactName,
            @Param("contactPhone") String contactPhone,
            @Param("state") String state,
            @Param("apiKeyHash") String apiKeyHash,
            @Param("apiKeyPrefix") String apiKeyPrefix,
            @Param("note") String note,
            @Param("expectedVersion") long expectedVersion);

    /** 批量写入供应商成员绑定关系。 */
    int insertMembers(@Param("supplierId") String supplierId, @Param("userIds") List<String> userIds);

    /** 按复合主键批量删除被移除的供应商成员绑定关系（命中 PRIMARY (supplier_id, user_id)）。 */
    int deleteMembers(@Param("supplierId") String supplierId, @Param("userIds") List<String> userIds);
}
