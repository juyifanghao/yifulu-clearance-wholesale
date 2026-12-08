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
                   contact_name_enc,
                   contact_phone_enc,
                   state,
                   api_key_hash_enc,
                   api_key_hash_bidx,
                   api_key_prefix,
                   note_enc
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
                   contact_name_enc,
                   contact_phone_enc,
                   state,
                   api_key_hash_enc,
                   api_key_hash_bidx,
                   api_key_prefix,
                   note_enc
            FROM supplier
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    SupplierRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按 API 密钥哈希盲索引定位启用且未吊销密钥的供应商（命中 uk_supplier_api_key_bidx）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name_enc,
                   contact_phone_enc,
                   state,
                   api_key_hash_enc,
                   api_key_hash_bidx,
                   api_key_prefix,
                   note_enc
            FROM supplier
            WHERE api_key_hash_bidx = #{apiKeyHashBidx}
              AND state = 'ACTIVE'
              AND api_key_hash_enc IS NOT NULL
            """)
    SupplierRow selectActiveByApiKeyHashBidx(@Param("apiKeyHashBidx") String apiKeyHashBidx);

    /** 按商家与指定状态查询供应商列表（命中 ix_supplier_merchant_state）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   contact_name_enc,
                   contact_phone_enc,
                   state,
                   api_key_hash_enc,
                   api_key_hash_bidx,
                   api_key_prefix,
                   note_enc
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
                   contact_name_enc,
                   contact_phone_enc,
                   state,
                   api_key_hash_enc,
                   api_key_hash_bidx,
                   api_key_prefix,
                   note_enc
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
                   sup.contact_name_enc,
                   sup.contact_phone_enc,
                   sup.state,
                   sup.api_key_hash_enc,
                   sup.api_key_hash_bidx,
                   sup.api_key_prefix,
                   sup.note_enc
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
                contact_name_enc,
                contact_phone_enc,
                state,
                api_key_hash_enc,
                api_key_hash_bidx,
                api_key_prefix,
                note_enc
            ) VALUES (
                #{id},
                #{version},
                #{merchantId},
                #{name},
                #{contactNameEnc},
                #{contactPhoneEnc},
                #{state},
                #{apiKeyHashEnc},
                #{apiKeyHashBidx},
                #{apiKeyPrefix},
                #{noteEnc}
            )
            """)
    int insertSupplier(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("contactNameEnc") String contactNameEnc,
            @Param("contactPhoneEnc") String contactPhoneEnc,
            @Param("state") String state,
            @Param("apiKeyHashEnc") String apiKeyHashEnc,
            @Param("apiKeyHashBidx") String apiKeyHashBidx,
            @Param("apiKeyPrefix") String apiKeyPrefix,
            @Param("noteEnc") String noteEnc);

    /** 基于主键、所属商家与显式预期版本执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE supplier
            SET version = version + 1,
                name = #{name},
                contact_name_enc = #{contactNameEnc},
                contact_phone_enc = #{contactPhoneEnc},
                state = #{state},
                api_key_hash_enc = #{apiKeyHashEnc},
                api_key_hash_bidx = #{apiKeyHashBidx},
                api_key_prefix = #{apiKeyPrefix},
                note_enc = #{noteEnc}
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
    int updateSupplierOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("contactNameEnc") String contactNameEnc,
            @Param("contactPhoneEnc") String contactPhoneEnc,
            @Param("state") String state,
            @Param("apiKeyHashEnc") String apiKeyHashEnc,
            @Param("apiKeyHashBidx") String apiKeyHashBidx,
            @Param("apiKeyPrefix") String apiKeyPrefix,
            @Param("noteEnc") String noteEnc,
            @Param("expectedVersion") long expectedVersion);

    /** 写入单条供应商成员绑定关系。 */
    @Insert("""
            INSERT INTO supplier_member (supplier_id, user_id)
            VALUES (#{supplierId}, #{userId})
            """)
    int insertMember(@Param("supplierId") String supplierId, @Param("userId") String userId);

    /** 清理指定供应商的全部成员绑定关系（命中 PRIMARY）。 */
    @Delete("""
            DELETE FROM supplier_member
            WHERE supplier_id = #{supplierId}
            """)
    int deleteMembersBySupplierId(@Param("supplierId") String supplierId);
}
