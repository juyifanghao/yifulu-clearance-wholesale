package com.yifulu.market.infrastructure.mybatis.merchant;

import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 商家主表（{@code merchant}）、经营类目子表（{@code merchant_category}）与收款主体唯一占位
 * （{@code unique_claim}）受控 MyBatis Mapper。
 */
public interface MerchantMapper {

    /** 按主键点查商家记录（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name_enc,
                   qualification_ref_enc,
                   state,
                   reason,
                   payee_ref_enc,
                   payee_ref_bidx,
                   seller_type
            FROM merchant
            WHERE id = #{id}
            """)
    MerchantRow selectById(@Param("id") String id);

    /** 按店主用户 ID 查询归属商家（命中 ix_merchant_owner_state）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name_enc,
                   qualification_ref_enc,
                   state,
                   reason,
                   payee_ref_enc,
                   payee_ref_bidx,
                   seller_type
            FROM merchant
            WHERE owner_id = #{ownerId}
            ORDER BY id ASC
            LIMIT 1
            """)
    MerchantRow selectByOwnerId(@Param("ownerId") String ownerId);

    /** 按收款主体归一化盲索引查询匹配商家（命中 ix_merchant_payee_bidx）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name_enc,
                   qualification_ref_enc,
                   state,
                   reason,
                   payee_ref_enc,
                   payee_ref_bidx,
                   seller_type
            FROM merchant
            WHERE payee_ref_bidx = #{payeeRefBidx}
            ORDER BY id ASC
            """)
    List<MerchantRow> selectByPayeeRefBidx(@Param("payeeRefBidx") String payeeRefBidx);

    /** 按商家状态执行主键游标分页查询（命中 ix_merchant_state_updated 或 PRIMARY 范围扫描）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name_enc,
                   qualification_ref_enc,
                   state,
                   reason,
                   payee_ref_enc,
                   payee_ref_bidx,
                   seller_type
            FROM merchant
            WHERE state = #{state}
              AND id > #{afterId}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<MerchantRow> selectByStateKeyset(
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 写入新商家主表记录。 */
    @Insert("""
            INSERT INTO merchant (
                id,
                version,
                owner_id,
                legal_name_enc,
                qualification_ref_enc,
                state,
                reason,
                payee_ref_enc,
                payee_ref_bidx,
                seller_type
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{legalNameEnc},
                #{qualificationRefEnc},
                #{state},
                #{reason},
                #{payeeRefEnc},
                #{payeeRefBidx},
                #{sellerType}
            )
            """)
    int insertMerchant(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("legalNameEnc") String legalNameEnc,
            @Param("qualificationRefEnc") String qualificationRefEnc,
            @Param("state") String state,
            @Param("reason") String reason,
            @Param("payeeRefEnc") String payeeRefEnc,
            @Param("payeeRefBidx") String payeeRefBidx,
            @Param("sellerType") String sellerType);

    /** 基于显式预期版本执行商家乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE merchant
            SET version = version + 1,
                legal_name_enc = #{legalNameEnc},
                qualification_ref_enc = #{qualificationRefEnc},
                state = #{state},
                reason = #{reason},
                payee_ref_enc = #{payeeRefEnc},
                payee_ref_bidx = #{payeeRefBidx},
                seller_type = #{sellerType}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateMerchantOptimistic(
            @Param("id") String id,
            @Param("legalNameEnc") String legalNameEnc,
            @Param("qualificationRefEnc") String qualificationRefEnc,
            @Param("state") String state,
            @Param("reason") String reason,
            @Param("payeeRefEnc") String payeeRefEnc,
            @Param("payeeRefBidx") String payeeRefBidx,
            @Param("sellerType") String sellerType,
            @Param("expectedVersion") long expectedVersion);

    /** 按商家 ID 查询允许经营的类目编码集合（覆盖索引 PRIMARY）。 */
    @Select("""
            SELECT category_code
            FROM merchant_category
            WHERE merchant_id = #{merchantId}
            ORDER BY category_code ASC
            """)
    List<String> selectCategoriesByMerchantId(@Param("merchantId") String merchantId);

    /** 按商家 ID 集合批量加载经营类目，消除分页列表 N+1 查询（覆盖索引 PRIMARY）。 */
    @Select("""
            <script>
            SELECT merchant_id, category_code
            FROM merchant_category
            WHERE merchant_id IN
            <foreach collection="merchantIds" item="mid" open="(" separator="," close=")">
                #{mid}
            </foreach>
            ORDER BY merchant_id ASC, category_code ASC
            </script>
            """)
    List<MerchantCategoryRow> selectCategoriesByMerchantIds(@Param("merchantIds") List<String> merchantIds);

    /** 写入单条商家经营类目许可记录。 */
    @Insert("""
            INSERT INTO merchant_category (merchant_id, category_code)
            VALUES (#{merchantId}, #{categoryCode})
            """)
    int insertCategory(@Param("merchantId") String merchantId, @Param("categoryCode") String categoryCode);

    /** 清理指定商家的旧经营类目许可记录（命中 PRIMARY）。 */
    @Delete("""
            DELETE FROM merchant_category
            WHERE merchant_id = #{merchantId}
            """)
    int deleteCategoriesByMerchantId(@Param("merchantId") String merchantId);

    /** 查询指定命名空间与唯一键的占位归属者（命中 PRIMARY）。 */
    @Select("""
            SELECT owner_id
            FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND claim_key = #{claimKey}
            """)
    String selectUniqueClaimOwner(@Param("namespace") String namespace, @Param("claimKey") String claimKey);

    /** 写入业务唯一占位记录，重复键由数据库主键唯一约束拦截。 */
    @Insert("""
            INSERT INTO unique_claim (claim_namespace, claim_key, owner_id)
            VALUES (#{namespace}, #{claimKey}, #{ownerId})
            """)
    int insertUniqueClaim(
            @Param("namespace") String namespace,
            @Param("claimKey") String claimKey,
            @Param("ownerId") String ownerId);

    /** 按命名空间与归属对象查询已有唯一占位键（覆盖索引 ix_unique_claim_owner，零间隙锁）。 */
    @Select("""
            SELECT claim_key
            FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND owner_id = #{ownerId}
            """)
    List<String> selectUniqueClaimKeysByOwner(
            @Param("namespace") String namespace, @Param("ownerId") String ownerId);

    /** 按主键与归属对象精确清理旧唯一占位（命中 PRIMARY，避免二级索引空删间隙锁死锁）。 */
    @Delete("""
            DELETE FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND claim_key = #{claimKey}
              AND owner_id = #{ownerId}
            """)
    int deleteUniqueClaimByKeyAndOwner(
            @Param("namespace") String namespace,
            @Param("claimKey") String claimKey,
            @Param("ownerId") String ownerId);
}
