package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 自营开票申请主表（{@code invoice_request}）与税务文档表（{@code invoice_document}）受控 MyBatis Mapper。 */
public interface InvoiceRequestMapper {

    /** 按开票申请主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request
            WHERE id = #{id}
            """)
    InvoiceRequestRow selectById(@Param("id") String id);

    /** 按开票申请主键悲观当前读锁定（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request
            WHERE id = #{id}
            FOR UPDATE
            """)
    InvoiceRequestRow selectByIdForUpdate(@Param("id") String id);

    /** 按开票申请主键与自营商家联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    InvoiceRequestRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按开票申请主键与申请买家联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    InvoiceRequestRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按订单 ID 唯一反查开票申请（命中 uk_invoice_request_order）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request
            WHERE order_id = #{orderId}
            """)
    InvoiceRequestRow selectByOrderId(@Param("orderId") String orderId);

    /** 按税务票号 O(1) 反查归档文档（命中 uk_invoice_doc_no）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document
            WHERE document_no = #{documentNo}
            """)
    InvoiceDocumentRow selectDocumentByNo(@Param("documentNo") String documentNo);

    /** 按税务票号点查关联开票申请 ID（命中 uk_invoice_doc_no）。 */
    @Select("""
            SELECT invoice_request_id
            FROM invoice_document
            WHERE document_no = #{documentNo}
            """)
    String selectRequestIdByDocumentNo(@Param("documentNo") String documentNo);

    /** 按归档文档主键悲观当前读锁定单行（命中 PRIMARY）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document
            WHERE id = #{id}
            FOR UPDATE
            """)
    InvoiceDocumentRow selectDocumentByIdForUpdate(@Param("id") long id);

    /** 按税务票号悲观当前读锁定单行（命中 uk_invoice_doc_no）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document
            WHERE document_no = #{documentNo}
            FOR UPDATE
            """)
    InvoiceDocumentRow selectDocumentByNoForUpdate(@Param("documentNo") String documentNo);

    /** 按 PDF 凭证 ID O(1) 反查归档文档（命中 uk_invoice_doc_evidence）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document
            WHERE evidence_id = #{evidenceId}
            """)
    InvoiceDocumentRow selectDocumentByEvidenceId(@Param("evidenceId") String evidenceId);

    /** 按 PDF 凭证 ID 点查关联开票申请 ID（命中 uk_invoice_doc_evidence）。 */
    @Select("""
            SELECT invoice_request_id
            FROM invoice_document
            WHERE evidence_id = #{evidenceId}
            """)
    String selectRequestIdByDocumentEvidenceId(@Param("evidenceId") String evidenceId);

    /** 按 PDF SHA-256 指纹 O(1) 反查归档文档（命中 uk_invoice_doc_sha256）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document
            WHERE file_sha256 = #{fileSha256}
            """)
    InvoiceDocumentRow selectDocumentBySha256(@Param("fileSha256") String fileSha256);

    /** 按 PDF SHA-256 指纹点查关联开票申请 ID（命中 uk_invoice_doc_sha256）。 */
    @Select("""
            SELECT invoice_request_id
            FROM invoice_document
            WHERE file_sha256 = #{fileSha256}
            """)
    String selectRequestIdByDocumentSha256(@Param("fileSha256") String fileSha256);

    /** 商家视角指定状态首页查询（命中 ix_invoice_request_merchant_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_merchant_state)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_invoice_request_merchant_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_merchant_state)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_invoice_request_merchant_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_merchant_state)
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId, @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_invoice_request_merchant_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_merchant_state)
            WHERE merchant_id = #{merchantId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角指定状态首页查询（命中 ix_invoice_request_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_owner_state)
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角指定状态游标翻页（命中 ix_invoice_request_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_owner_state)
            WHERE owner_id = #{ownerId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角全状态首页查询（命中 ix_invoice_request_owner_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_owner_state)
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByOwnerAllStatesFirstPage(
            @Param("ownerId") String ownerId, @Param("limit") int limit);

    /** 买家视角全状态游标翻页（命中 ix_invoice_request_owner_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request USE INDEX (ix_invoice_request_owner_state)
            WHERE owner_id = #{ownerId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InvoiceRequestRow> selectByOwnerAllStatesAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 查询单个开票申请的全部蓝/红票归档文档（命中 ix_invoice_doc_request）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document USE INDEX (ix_invoice_doc_request)
            WHERE invoice_request_id = #{invoiceRequestId}
            ORDER BY registered_at ASC, id ASC
            """)
    List<InvoiceDocumentRow> selectDocumentsByRequestId(@Param("invoiceRequestId") String invoiceRequestId);

    /** 悲观当前读锁定单个开票申请的全部蓝/红票归档文档（命中 ix_invoice_doc_request）。 */
    @Select("""
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document USE INDEX (ix_invoice_doc_request)
            WHERE invoice_request_id = #{invoiceRequestId}
            ORDER BY registered_at ASC, id ASC
            FOR UPDATE
            """)
    List<InvoiceDocumentRow> selectDocumentsByRequestIdForUpdate(@Param("invoiceRequestId") String invoiceRequestId);

    /** 批量查询归档文档，消除 N+1（命中 ix_invoice_doc_request）。 */
    @Select("""
            <script>
            SELECT id, invoice_request_id, document_no, blue_invoice_no, evidence_id,
                   file_sha256, amount_cents, registered_by, registered_at, verified_by, verified_at
            FROM invoice_document USE INDEX (ix_invoice_doc_request)
            WHERE invoice_request_id IN
            <foreach collection="invoiceRequestIds" item="rid" open="(" separator="," close=")">
                #{rid}
            </foreach>
            ORDER BY invoice_request_id ASC, registered_at ASC, id ASC
            </script>
            """)
    List<InvoiceDocumentRow> selectDocumentsByRequestIds(@Param("invoiceRequestIds") List<String> invoiceRequestIds);

    /** 写入开票申请主表记录。 */
    @Insert("""
            INSERT INTO invoice_request (
                id, version, owner_id, merchant_id, order_id, amount_cents,
                invoice_type, buyer_kind, title, tax_id, email,
                bank_name, bank_account_enc, register_address, register_phone,
                state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            ) VALUES (
                #{id}, #{version}, #{ownerId}, #{merchantId}, #{orderId}, #{amountCents},
                #{invoiceType}, #{buyerKind}, #{title}, #{taxId}, #{email},
                #{bankName}, #{bankAccountEnc}, #{registerAddress}, #{registerPhone},
                #{state}, #{invoiceNo}, #{evidenceId}, #{issuedBy}, #{issuedAt}, #{rejectReason},
                #{redFlushReason}, #{redFlushInvoiceNo}, #{redFlushEvidenceId},
                #{redFlushedBy}, #{redFlushedAt}, #{createdAt}, #{updatedAt}, #{issuerMode}
            )
            """)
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
    @Insert("""
            INSERT INTO invoice_document (
                invoice_request_id, document_no, blue_invoice_no, evidence_id, file_sha256,
                amount_cents, registered_by, registered_at, verified_by, verified_at
            ) VALUES (
                #{invoiceRequestId}, #{documentNo}, #{blueInvoiceNo}, #{evidenceId}, #{fileSha256},
                #{amountCents}, #{registeredBy}, #{registeredAt}, #{verifiedBy}, #{verifiedAt}
            )
            """)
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
    @Update("""
            UPDATE invoice_request
            SET version = version + 1,
                amount_cents = #{amountCents},
                invoice_type = #{invoiceType},
                buyer_kind = #{buyerKind},
                title = #{title},
                tax_id = #{taxId},
                email = #{email},
                bank_name = #{bankName},
                bank_account_enc = #{bankAccountEnc},
                register_address = #{registerAddress},
                register_phone = #{registerPhone},
                state = #{state},
                invoice_no = #{invoiceNo},
                evidence_id = #{evidenceId},
                issued_by = #{issuedBy},
                issued_at = #{issuedAt},
                reject_reason = #{rejectReason},
                red_flush_reason = #{redFlushReason},
                red_flush_invoice_no = #{redFlushInvoiceNo},
                red_flush_evidence_id = #{redFlushEvidenceId},
                red_flushed_by = #{redFlushedBy},
                red_flushed_at = #{redFlushedAt},
                updated_at = #{updatedAt},
                issuer_mode = #{issuerMode}
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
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
    @Update("""
            UPDATE invoice_document
            SET evidence_id = #{evidenceId},
                file_sha256 = COALESCE(#{fileSha256}, file_sha256),
                amount_cents = #{amountCents},
                verified_by = #{verifiedBy},
                verified_at = #{verifiedAt}
            WHERE id = #{id}
              AND invoice_request_id = #{invoiceRequestId}
            """)
    int updateDocumentVerification(
            @Param("id") long id,
            @Param("invoiceRequestId") String invoiceRequestId,
            @Param("evidenceId") String evidenceId,
            @Param("fileSha256") String fileSha256,
            @Param("amountCents") Long amountCents,
            @Param("verifiedBy") String verifiedBy,
            @Param("verifiedAt") LocalDateTime verifiedAt);
}
