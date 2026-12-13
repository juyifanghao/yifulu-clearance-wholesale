package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 开票申请主表（{@code invoice_request}）持久化映射行对象（仅 bank_account_enc 加密）。 */
public record InvoiceRequestRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        long amountCents,
        String invoiceType,
        String buyerKind,
        String title,
        String taxId,
        String email,
        String bankName,
        String bankAccountEnc,
        String registerAddress,
        String registerPhone,
        String state,
        String invoiceNo,
        String evidenceId,
        String issuedBy,
        LocalDateTime issuedAt,
        String rejectReason,
        String redFlushReason,
        String redFlushInvoiceNo,
        String redFlushEvidenceId,
        String redFlushedBy,
        LocalDateTime redFlushedAt,
        LocalDateTime createdAt,
        LocalDateTime updatedAt,
        String issuerMode) {}
