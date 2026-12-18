package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 自营开票申请主表（{@code invoice_request}）与税务文档表（{@code invoice_document}）受控 MyBatis Mapper。 */
public interface InvoiceRequestMapper {

    /** 按开票申请主键点查（命中 PRIMARY）。 */
    InvoiceRequestRow selectById(@Param("id") String id);

    /** 按开票申请主键悲观当前读锁定（命中 PRIMARY）。 */
    InvoiceRequestRow selectByIdForUpdate(@Param("id") String id);

    /** 按开票申请主键与自营商家联合点查（命中 PRIMARY）。 */
    InvoiceRequestRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按开票申请主键与申请买家联合点查（命中 PRIMARY）。 */
    InvoiceRequestRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按订单 ID 唯一反查开票申请（命中 uk_invoice_request_order）。 */
    InvoiceRequestRow selectByOrderId(@Param("orderId") String orderId);

    /** 按税务票号 O(1) 反查归档文档（命中 uk_invoice_doc_no）。 */
    InvoiceDocumentRow selectDocumentByNo(@Param("documentNo") String documentNo);

    /** 按税务票号点查关联开票申请 ID（命中 uk_invoice_doc_no）。 */
    String selectRequestIdByDocumentNo(@Param("documentNo") String documentNo);

    /** 按归档文档主键悲观当前读锁定单行（命中 PRIMARY）。 */
    InvoiceDocumentRow selectDocumentByIdForUpdate(@Param("id") long id);

    /** 按税务票号悲观当前读锁定单行（命中 uk_invoice_doc_no）。 */
    InvoiceDocumentRow selectDocumentByNoForUpdate(@Param("documentNo") String documentNo);

    /** 按 PDF 凭证 ID O(1) 反查归档文档（命中 uk_invoice_doc_evidence）。 */
    InvoiceDocumentRow selectDocumentByEvidenceId(@Param("evidenceId") String evidenceId);

    /** 按 PDF 凭证 ID 点查关联开票申请 ID（命中 uk_invoice_doc_evidence）。 */
    String selectRequestIdByDocumentEvidenceId(@Param("evidenceId") String evidenceId);

    /** 按 PDF SHA-256 指纹 O(1) 反查归档文档（命中 uk_invoice_doc_sha256）。 */
    InvoiceDocumentRow selectDocumentBySha256(@Param("fileSha256") String fileSha256);

    /** 按 PDF SHA-256 指纹点查关联开票申请 ID（命中 uk_invoice_doc_sha256）。 */
    String selectRequestIdByDocumentSha256(@Param("fileSha256") String fileSha256);

    /** 商家视角指定状态首页查询（命中 ix_invoice_request_merchant_state）。 */
    List<InvoiceRequestRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_invoice_request_merchant_state）。 */
    List<InvoiceRequestRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_invoice_request_merchant_state 前缀）。 */
    List<InvoiceRequestRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId, @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_invoice_request_merchant_state 前缀）。 */
    List<InvoiceRequestRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角指定状态首页查询（命中 ix_invoice_request_owner_state）。 */
    List<InvoiceRequestRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角指定状态游标翻页（命中 ix_invoice_request_owner_state）。 */
    List<InvoiceRequestRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角全状态首页查询（命中 ix_invoice_request_owner_state 前缀）。 */
    List<InvoiceRequestRow> selectByOwnerAllStatesFirstPage(
            @Param("ownerId") String ownerId, @Param("limit") int limit);

    /** 买家视角全状态游标翻页（命中 ix_invoice_request_owner_state 前缀）。 */
    List<InvoiceRequestRow> selectByOwnerAllStatesAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 查询单个开票申请的全部蓝/红票归档文档（命中 ix_invoice_doc_request）。 */
    List<InvoiceDocumentRow> selectDocumentsByRequestId(@Param("invoiceRequestId") String invoiceRequestId);

    /** 悲观当前读锁定单个开票申请的全部蓝/红票归档文档（命中 ix_invoice_doc_request）。 */
    List<InvoiceDocumentRow> selectDocumentsByRequestIdForUpdate(@Param("invoiceRequestId") String invoiceRequestId);

    /** 批量查询归档文档，消除 N+1（命中 ix_invoice_doc_request）。 */
    List<InvoiceDocumentRow> selectDocumentsByRequestIds(@Param("invoiceRequestIds") List<String> invoiceRequestIds);

    /** 写入开票申请主表记录。 */
    int insertRequest(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("amountCents") long amountCents,
            @Param("invoiceType") String invoiceType,
            @Param("buyerKind") String buyerKind,
            @Param("title") String title,
            @Param("taxId") String taxId,
            @Param("email") String email,
            @Param("bankName") String bankName,
            @Param("bankAccountEnc") String bankAccountEnc,
            @Param("registerAddress") String registerAddress,
            @Param("registerPhone") String registerPhone,
            @Param("state") String state,
            @Param("invoiceNo") String invoiceNo,
            @Param("evidenceId") String evidenceId,
            @Param("issuedBy") String issuedBy,
            @Param("issuedAt") LocalDateTime issuedAt,
            @Param("rejectReason") String rejectReason,
            @Param("redFlushReason") String redFlushReason,
            @Param("redFlushInvoiceNo") String redFlushInvoiceNo,
            @Param("redFlushEvidenceId") String redFlushEvidenceId,
            @Param("redFlushedBy") String redFlushedBy,
            @Param("redFlushedAt") LocalDateTime redFlushedAt,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("issuerMode") String issuerMode);

    /** 写入单条蓝/红票归档文档记录。 */
    int insertDocument(
            @Param("invoiceRequestId") String invoiceRequestId,
            @Param("documentNo") String documentNo,
            @Param("blueInvoiceNo") String blueInvoiceNo,
            @Param("evidenceId") String evidenceId,
            @Param("fileSha256") String fileSha256,
            @Param("amountCents") Long amountCents,
            @Param("registeredBy") String registeredBy,
            @Param("registeredAt") LocalDateTime registeredAt,
            @Param("verifiedBy") String verifiedBy,
            @Param("verifiedAt") LocalDateTime verifiedAt);

    /** 基于主键、所属自营商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    int updateRequestOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("amountCents") long amountCents,
            @Param("invoiceType") String invoiceType,
            @Param("buyerKind") String buyerKind,
            @Param("title") String title,
            @Param("taxId") String taxId,
            @Param("email") String email,
            @Param("bankName") String bankName,
            @Param("bankAccountEnc") String bankAccountEnc,
            @Param("registerAddress") String registerAddress,
            @Param("registerPhone") String registerPhone,
            @Param("state") String state,
            @Param("invoiceNo") String invoiceNo,
            @Param("evidenceId") String evidenceId,
            @Param("issuedBy") String issuedBy,
            @Param("issuedAt") LocalDateTime issuedAt,
            @Param("rejectReason") String rejectReason,
            @Param("redFlushReason") String redFlushReason,
            @Param("redFlushInvoiceNo") String redFlushInvoiceNo,
            @Param("redFlushEvidenceId") String redFlushEvidenceId,
            @Param("redFlushedBy") String redFlushedBy,
            @Param("redFlushedAt") LocalDateTime redFlushedAt,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("issuerMode") String issuerMode,
            @Param("expectedVersion") long expectedVersion);

    /** 补录红冲金额复核或文档指纹（命中 PRIMARY，受所属申请校验与 COALESCE 指纹保护）。 */
    int updateDocumentVerification(
            @Param("id") long id,
            @Param("invoiceRequestId") String invoiceRequestId,
            @Param("evidenceId") String evidenceId,
            @Param("fileSha256") String fileSha256,
            @Param("amountCents") Long amountCents,
            @Param("verifiedBy") String verifiedBy,
            @Param("verifiedAt") LocalDateTime verifiedAt);
}
