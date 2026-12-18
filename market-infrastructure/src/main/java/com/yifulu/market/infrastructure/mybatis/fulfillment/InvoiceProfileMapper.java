package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 买家发票抬头档案表（{@code invoice_profile}）受控 MyBatis Mapper（仅 bank_account_enc + bank_account_bidx 加密）。 */
public interface InvoiceProfileMapper {

    /** 按抬头主键点查（命中 PRIMARY）。 */
    InvoiceProfileRow selectById(@Param("id") String id);

    /** 按抬头主键与归属买家联合点查，阻断跨买家越权（命中 PRIMARY）。 */
    InvoiceProfileRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按税号索引反查抬头档案（命中 ix_invoice_profile_tax_id）。 */
    List<InvoiceProfileRow> selectByTaxId(
            @Param("taxId") String taxId,
            @Param("limit") int limit);

    /** 按买家查询有效抬头档案首页（命中 ix_invoice_profile_owner_state）。 */
    List<InvoiceProfileRow> selectActiveByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 按买家查询有效抬头档案游标翻页（命中 ix_invoice_profile_owner_state）。 */
    List<InvoiceProfileRow> selectActiveByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 写入新买家发票抬头档案。 */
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
