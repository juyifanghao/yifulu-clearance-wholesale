package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 买家发票抬头档案表（{@code invoice_profile}）受控 MyBatis Mapper。 */
public interface InvoiceProfileMapper {

    /** 按抬头主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title_enc, tax_id_enc, tax_id_bidx, email_enc,
                   bank_name_enc, bank_account_enc, bank_account_bidx,
                   register_address_enc, register_phone_enc, state, updated_at
            FROM invoice_profile
            WHERE id = #{id}
            """)
    InvoiceProfileRow selectById(@Param("id") String id);

    /** 按抬头主键与归属买家联合点查，阻断跨买家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title_enc, tax_id_enc, tax_id_bidx, email_enc,
                   bank_name_enc, bank_account_enc, bank_account_bidx,
                   register_address_enc, register_phone_enc, state, updated_at
            FROM invoice_profile
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    InvoiceProfileRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按税号盲索引反查抬头档案（命中 ix_invoice_profile_tax_bidx）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title_enc, tax_id_enc, tax_id_bidx, email_enc,
                   bank_name_enc, bank_account_enc, bank_account_bidx,
                   register_address_enc, register_phone_enc, state, updated_at
            FROM invoice_profile USE INDEX (ix_invoice_profile_tax_bidx)
            WHERE tax_id_bidx = #{taxIdBidx}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceProfileRow> selectByTaxIdBidx(
            @Param("taxIdBidx") String taxIdBidx,
            @Param("limit") int limit);

    /** 按买家查询有效抬头档案首页（命中 ix_invoice_profile_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, invoice_type, buyer_kind,
                   title_enc, tax_id_enc, tax_id_bidx, email_enc,
                   bank_name_enc, bank_account_enc, bank_account_bidx,
                   register_address_enc, register_phone_enc, state, updated_at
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
                   title_enc, tax_id_enc, tax_id_bidx, email_enc,
                   bank_name_enc, bank_account_enc, bank_account_bidx,
                   register_address_enc, register_phone_enc, state, updated_at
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
                title_enc, tax_id_enc, tax_id_bidx, email_enc,
                bank_name_enc, bank_account_enc, bank_account_bidx,
                register_address_enc, register_phone_enc, state, updated_at
            ) VALUES (
                #{id}, #{version}, #{ownerId}, #{invoiceType}, #{buyerKind},
                #{titleEnc}, #{taxIdEnc}, #{taxIdBidx}, #{emailEnc},
                #{bankNameEnc}, #{bankAccountEnc}, #{bankAccountBidx},
                #{registerAddressEnc}, #{registerPhoneEnc}, #{state}, #{updatedAt}
            )
            """)
    int insertProfile(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("invoiceType") String invoiceType,
            @Param("buyerKind") String buyerKind,
            @Param("titleEnc") String titleEnc,
            @Param("taxIdEnc") String taxIdEnc,
            @Param("taxIdBidx") String taxIdBidx,
            @Param("emailEnc") String emailEnc,
            @Param("bankNameEnc") String bankNameEnc,
            @Param("bankAccountEnc") String bankAccountEnc,
            @Param("bankAccountBidx") String bankAccountBidx,
            @Param("registerAddressEnc") String registerAddressEnc,
            @Param("registerPhoneEnc") String registerPhoneEnc,
            @Param("state") String state,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 基于主键、归属买家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE invoice_profile
            SET version = version + 1,
                invoice_type = #{invoiceType},
                buyer_kind = #{buyerKind},
                title_enc = #{titleEnc},
                tax_id_enc = #{taxIdEnc},
                tax_id_bidx = #{taxIdBidx},
                email_enc = #{emailEnc},
                bank_name_enc = #{bankNameEnc},
                bank_account_enc = #{bankAccountEnc},
                bank_account_bidx = #{bankAccountBidx},
                register_address_enc = #{registerAddressEnc},
                register_phone_enc = #{registerPhoneEnc},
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
            @Param("titleEnc") String titleEnc,
            @Param("taxIdEnc") String taxIdEnc,
            @Param("taxIdBidx") String taxIdBidx,
            @Param("emailEnc") String emailEnc,
            @Param("bankNameEnc") String bankNameEnc,
            @Param("bankAccountEnc") String bankAccountEnc,
            @Param("bankAccountBidx") String bankAccountBidx,
            @Param("registerAddressEnc") String registerAddressEnc,
            @Param("registerPhoneEnc") String registerPhoneEnc,
            @Param("state") String state,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);
}
