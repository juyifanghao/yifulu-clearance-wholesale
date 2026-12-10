package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 买家发票抬头档案表（{@code invoice_profile}）受控 MyBatis Mapper（仅 bank_account_enc + bank_account_bidx 加密）。 */
public interface InvoiceProfileMapper {

    /** 按抬头主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title, tax_id, email, bank_name, bank_account_enc, bank_account_bidx,
                   register_address, register_phone, state, updated_at
            FROM invoice_profile
            WHERE id = #{id}
            """)
    InvoiceProfileRow selectById(@Param("id") String id);

    /** 按抬头主键与归属买家联合点查，阻断跨买家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title, tax_id, email, bank_name, bank_account_enc, bank_account_bidx,
                   register_address, register_phone, state, updated_at
            FROM invoice_profile
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    InvoiceProfileRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按税号索引反查抬头档案（命中 ix_invoice_profile_tax_id）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title, tax_id, email, bank_name, bank_account_enc, bank_account_bidx,
                   register_address, register_phone, state, updated_at
            FROM invoice_profile USE INDEX (ix_invoice_profile_tax_id)
            WHERE tax_id = #{taxId}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceProfileRow> selectByTaxId(
            @Param("taxId") String taxId,
            @Param("limit") int limit);

    /** 按买家查询有效抬头档案首页（命中 ix_invoice_profile_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title, tax_id, email, bank_name, bank_account_enc, bank_account_bidx,
                   register_address, register_phone, state, updated_at
            FROM invoice_profile USE INDEX (ix_invoice_profile_owner_state)
            WHERE owner_id = #{ownerId}
              AND state = 'ACTIVE'
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceProfileRow> selectActiveByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 按买家查询有效抬头档案游标翻页（命中 ix_invoice_profile_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title, tax_id, email, bank_name, bank_account_enc, bank_account_bidx,
                   register_address, register_phone, state, updated_at
            FROM invoice_profile USE INDEX (ix_invoice_profile_owner_state)
            WHERE owner_id = #{ownerId}
              AND state = 'ACTIVE'
              AND updated_at <= #{cursorUpdatedAt}
              AND (updated_at < #{cursorUpdatedAt} OR id < #{cursorId})
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceProfileRow> selectActiveByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 写入新买家发票抬头档案。 */
    @Insert("""
            INSERT INTO invoice_profile (
                id, version, owner_id, invoice_type, buyer_kind,
                title, tax_id, email, bank_name, bank_account_enc, bank_account_bidx,
                register_address, register_phone, state, updated_at
            ) VALUES (
                #{id}, #{version}, #{ownerId}, #{invoiceType}, #{buyerKind},
                #{title}, #{taxId}, #{email}, #{bankName}, #{bankAccountEnc}, #{bankAccountBidx},
                #{registerAddress}, #{registerPhone}, #{state}, #{updatedAt}
            )
            """)
    int insertProfile(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("invoiceType") String invoiceType,
            @Param("buyerKind") String buyerKind,
            @Param("title") String title,
            @Param("taxId") String taxId,
            @Param("email") String email,
            @Param("bankName") String bankName,
            @Param("bankAccountEnc") String bankAccountEnc,
            @Param("bankAccountBidx") String bankAccountBidx,
            @Param("registerAddress") String registerAddress,
            @Param("registerPhone") String registerPhone,
            @Param("state") String state,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 基于主键、归属买家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE invoice_profile
            SET version = version + 1,
                invoice_type = #{invoiceType},
                buyer_kind = #{buyerKind},
                title = #{title},
                tax_id = #{taxId},
                email = #{email},
                bank_name = #{bankName},
                bank_account_enc = #{bankAccountEnc},
                bank_account_bidx = #{bankAccountBidx},
                register_address = #{registerAddress},
                register_phone = #{registerPhone},
                state = #{state},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND owner_id = #{ownerId}
              AND version = #{expectedVersion}
            """)
    int updateProfileOptimistic(
            @Param("id") String id,
            @Param("ownerId") String ownerId,
            @Param("invoiceType") String invoiceType,
            @Param("buyerKind") String buyerKind,
            @Param("title") String title,
            @Param("taxId") String taxId,
            @Param("email") String email,
            @Param("bankName") String bankName,
            @Param("bankAccountEnc") String bankAccountEnc,
            @Param("bankAccountBidx") String bankAccountBidx,
            @Param("registerAddress") String registerAddress,
            @Param("registerPhone") String registerPhone,
            @Param("state") String state,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);
}
