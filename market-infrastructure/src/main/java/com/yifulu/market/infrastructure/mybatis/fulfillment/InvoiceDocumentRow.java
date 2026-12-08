package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 税务蓝/红票归档明细表（{@code invoice_document}）持久化映射行对象。 */
public record InvoiceDocumentRow(
        long id,
        String invoiceRequestId,
        String documentNo,
        String blueInvoiceNo,
        String evidenceId,
        String fileSha256,
        Long amountCents,
        String registeredBy,
        LocalDateTime registeredAt,
        String verifiedBy,
        LocalDateTime verifiedAt) {}
