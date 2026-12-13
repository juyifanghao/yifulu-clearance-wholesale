package com.yifulu.market.infrastructure.mybatis.merchant;

import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 商家主表（{@code merchant}）受控 MyBatis Mapper。
 *
 * <p>经营类目已内聚为 {@code categories_json} 列，店主唯一性与合法收款主体唯一性由
 * {@code uk_merchant_owner} 与 {@code uk_merchant_payee_ref} 原生唯一索引保障。
 */
public interface MerchantMapper {

    /** 按主键点查商家记录（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name,
                   qualification_ref,
                   categories_json,
                   state,
                   reason,
                   payee_ref,
                   seller_type,
                   supported_invoice_types,
                   price_tax_inclusive,
                   freight_invoicable,
                   invoice_lead_days
            FROM merchant
            WHERE id = #{id}
            """)
    MerchantRow selectById(@Param("id") String id);

    /** 按店主用户 ID 查询归属商家（命中 uk_merchant_owner）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name,
                   qualification_ref,
                   categories_json,
                   state,
                   reason,
                   payee_ref,
                   seller_type,
                   supported_invoice_types,
                   price_tax_inclusive,
                   freight_invoicable,
                   invoice_lead_days
            FROM merchant
            WHERE owner_id = #{ownerId}
            LIMIT 1
            """)
    MerchantRow selectByOwnerId(@Param("ownerId") String ownerId);

    /** 按合法收款主体引用点查匹配商家（命中 uk_merchant_payee_ref）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name,
                   qualification_ref,
                   categories_json,
                   state,
                   reason,
                   payee_ref,
                   seller_type,
                   supported_invoice_types,
                   price_tax_inclusive,
                   freight_invoicable,
                   invoice_lead_days
            FROM merchant
            WHERE payee_ref = #{payeeRef}
            LIMIT 1
            """)
    MerchantRow selectByPayeeRef(@Param("payeeRef") String payeeRef);

    /** 按商家状态执行主键游标分页查询（命中 ix_merchant_state_updated 或 PRIMARY 范围扫描）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   legal_name,
                   qualification_ref,
                   categories_json,
                   state,
                   reason,
                   payee_ref,
                   seller_type,
                   supported_invoice_types,
                   price_tax_inclusive,
                   freight_invoicable,
                   invoice_lead_days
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
                legal_name,
                qualification_ref,
                categories_json,
                state,
                reason,
                payee_ref,
                seller_type,
                supported_invoice_types,
                price_tax_inclusive,
                freight_invoicable,
                invoice_lead_days
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{legalName},
                #{qualificationRef},
                #{categoriesJson},
                #{state},
                #{reason},
                #{payeeRef},
                #{sellerType},
                #{supportedInvoiceTypes},
                #{priceTaxInclusive},
                #{freightInvoicable},
                #{invoiceLeadDays}
            )
            """)
    int insertMerchant(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("legalName") String legalName,
            @Param("qualificationRef") String qualificationRef,
            @Param("categoriesJson") String categoriesJson,
            @Param("state") String state,
            @Param("reason") String reason,
            @Param("payeeRef") String payeeRef,
            @Param("sellerType") String sellerType,
            @Param("supportedInvoiceTypes") String supportedInvoiceTypes,
            @Param("priceTaxInclusive") boolean priceTaxInclusive,
            @Param("freightInvoicable") boolean freightInvoicable,
            @Param("invoiceLeadDays") int invoiceLeadDays);

    /** 基于显式预期版本执行商家乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE merchant
            SET version = version + 1,
                legal_name = #{legalName},
                qualification_ref = #{qualificationRef},
                categories_json = #{categoriesJson},
                state = #{state},
                reason = #{reason},
                payee_ref = #{payeeRef},
                seller_type = #{sellerType},
                supported_invoice_types = #{supportedInvoiceTypes},
                price_tax_inclusive = #{priceTaxInclusive},
                freight_invoicable = #{freightInvoicable},
                invoice_lead_days = #{invoiceLeadDays}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateMerchantOptimistic(
            @Param("id") String id,
            @Param("legalName") String legalName,
            @Param("qualificationRef") String qualificationRef,
            @Param("categoriesJson") String categoriesJson,
            @Param("state") String state,
            @Param("reason") String reason,
            @Param("payeeRef") String payeeRef,
            @Param("sellerType") String sellerType,
            @Param("supportedInvoiceTypes") String supportedInvoiceTypes,
            @Param("priceTaxInclusive") boolean priceTaxInclusive,
            @Param("freightInvoicable") boolean freightInvoicable,
            @Param("invoiceLeadDays") int invoiceLeadDays,
            @Param("expectedVersion") long expectedVersion);
}
