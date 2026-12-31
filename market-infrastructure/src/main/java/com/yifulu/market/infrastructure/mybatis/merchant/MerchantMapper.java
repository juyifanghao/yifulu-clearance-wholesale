package com.yifulu.market.infrastructure.mybatis.merchant;

import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 商家主表（{@code merchant}）受控 MyBatis Mapper。
 *
 * <p>经营类目已内聚为 {@code categories_json} 列，店主唯一性与合法收款主体唯一性由
 * {@code uk_merchant_owner} 与 {@code uk_merchant_payee_ref} 原生唯一索引保障。
 */
public interface MerchantMapper {

    /** 按主键点查商家记录（命中 PRIMARY）。 */
    MerchantRow selectById(@Param("id") String id);

    /** 按主键悲观行锁查询商家记录（命中 PRIMARY）。 */
    MerchantRow selectByIdForUpdate(@Param("id") String id);

    /** 按店主用户 ID 查询归属商家（命中 uk_merchant_owner）。 */
    MerchantRow selectByOwnerId(@Param("ownerId") String ownerId);

    /** 按合法收款主体引用点查匹配商家（命中 uk_merchant_payee_ref）。 */
    MerchantRow selectByPayeeRef(@Param("payeeRef") String payeeRef);

    /** 按商家状态执行主键游标分页查询（命中 ix_merchant_state_updated 或 PRIMARY 范围扫描）。 */
    List<MerchantRow> selectByStateKeyset(
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 写入新商家主表记录。 */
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
