package com.yifulu.market.infrastructure.mybatis.merchant;

import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 代发供应商表（{@code supplier}）与成员子表（{@code supplier_member}）受控 MyBatis Mapper。 */
public interface SupplierMapper {

    /** 按供应商主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name,
                   contact_phone,
                   state,
                   api_key_hash,
                   api_key_prefix,
                   note
            FROM supplier
            WHERE id = #{id}
            """)
    SupplierRow selectById(@Param("id") String id);

    /** 按供应商主键与所属商家 ID 联合点查，阻断跨商家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name,
                   contact_phone,
                   state,
                   api_key_hash,
                   api_key_prefix,
                   note
            FROM supplier
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    SupplierRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按 API 密钥 SHA-256 摘要定位启用且未吊销密钥的供应商（命中 uk_supplier_api_key_hash）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name,
                   contact_phone,
                   state,
                   api_key_hash,
                   api_key_prefix,
                   note
            FROM supplier
            WHERE api_key_hash = #{apiKeyHash}
              AND state = 'ACTIVE'
            """)
    SupplierRow selectActiveByApiKeyHash(@Param("apiKeyHash") String apiKeyHash);

    /** 按商家与指定状态查询供应商列表（命中 ix_supplier_merchant_state）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name,
                   contact_phone,
                   state,
                   api_key_hash,
                   api_key_prefix,
                   note
            FROM supplier
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<SupplierRow> selectByMerchantAndState(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按商家查询全部状态供应商列表（命中 ix_supplier_merchant_state 前缀）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name,
                   contact_phone,
                   state,
                   api_key_hash,
                   api_key_prefix,
                   note
            FROM supplier
            WHERE merchant_id = #{merchantId}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<SupplierRow> selectByMerchantAllStates(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按成员用户 ID 反查其归属的全部启用供应商（命中 ix_supplier_member_user + PRIMARY）。 */
    @Select("""
            SELECT sup.id,
                   sup.version,
                   sup.merchant_id,
                   sup.name,
                   sup.contact_name,
                   sup.contact_phone,
                   sup.state,
                   sup.api_key_hash,
                   sup.api_key_prefix,
                   sup.note
            FROM supplier_member sm
            INNER JOIN supplier sup ON sup.id = sm.supplier_id
            WHERE sm.user_id = #{userId}
              AND sup.state = 'ACTIVE'
            ORDER BY sm.supplier_id ASC
            """)
    List<SupplierRow> selectActiveByMemberUserId(@Param("userId") String userId);

    /** 查询单个供应商的全部成员用户 ID（覆盖索引 PRIMARY）。 */
    @Select("""
            SELECT user_id
            FROM supplier_member
            WHERE supplier_id = #{supplierId}
            ORDER BY user_id ASC
            """)
    List<String> selectMemberUserIdsBySupplierId(@Param("supplierId") String supplierId);

    /** 按供应商 ID 集合批量查询成员列表，消除 N+1（覆盖索引 PRIMARY）。 */
    @Select("""
            <script>
            SELECT supplier_id, user_id
            FROM supplier_member
            WHERE supplier_id IN
            <foreach collection="supplierIds" item="sid" open="(" separator="," close=")">
                #{sid}
            </foreach>
            ORDER BY supplier_id ASC, user_id ASC
            </script>
            """)
    List<SupplierMemberRow> selectMembersBySupplierIds(@Param("supplierIds") List<String> supplierIds);

    /** 写入新供应商主表记录。 */
    @Insert("""
            INSERT INTO supplier (
                id,
                version,
                merchant_id,
                name,
                contact_name,
                contact_phone,
                state,
                api_key_hash,
                api_key_prefix,
                note
            ) VALUES (
                #{id},
                #{version},
                #{merchantId},
                #{name},
                #{contactName},
                #{contactPhone},
                #{state},
                #{apiKeyHash},
                #{apiKeyPrefix},
                #{note}
            )
            """)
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
    @Update("""
            UPDATE supplier
            SET version = version + 1,
                name = #{name},
                contact_name = #{contactName},
                contact_phone = #{contactPhone},
                state = #{state},
                api_key_hash = #{apiKeyHash},
                api_key_prefix = #{apiKeyPrefix},
                note = #{note}
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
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

    /** 写入单条供应商成员绑定关系。 */
    @Insert("""
            INSERT INTO supplier_member (supplier_id, user_id)
            VALUES (#{supplierId}, #{userId})
            """)
    int insertMember(@Param("supplierId") String supplierId, @Param("userId") String userId);

    /** 按复合主键删除单条被移除的供应商成员绑定关系（命中 PRIMARY (supplier_id, user_id)）。 */
    @Delete("""
            DELETE FROM supplier_member
            WHERE supplier_id = #{supplierId}
              AND user_id = #{userId}
            """)
    int deleteMember(@Param("supplierId") String supplierId, @Param("userId") String userId);
}
