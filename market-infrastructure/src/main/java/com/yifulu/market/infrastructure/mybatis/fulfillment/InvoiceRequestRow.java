package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 自营开票申请主表（{@code invoice_request}）持久化映射行对象。 */
public record InvoiceRequestRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        long amountCents,
        String invoiceType,
        String buyerKind,
        String titleEnc,
        String taxIdEnc,
        String taxIdBidx,
        String emailEnc,
        String bankNameEnc,
        String bankAccountEnc,
        String registerAddressEnc,
        String registerPhoneEnc,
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
        LocalDateTime updatedAt) {}
