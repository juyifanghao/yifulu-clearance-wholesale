package com.yifulu.market.domain.invoice.adapter.repository;

import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import java.util.Objects;

/**
 * 税务发票归档文档只读视图（关联所属开票申请 ID 与电子发票 PDF SHA-256 防重指纹）。
 */
public record ArchivedInvoiceDocument(
        String invoiceRequestId,
        TaxInvoiceDocument document,
        String fileSha256) {
    public ArchivedInvoiceDocument {
        Objects.requireNonNull(invoiceRequestId, "invoiceRequestId");
        Objects.requireNonNull(document, "document");
        if (invoiceRequestId.isBlank()) {
            throw new IllegalArgumentException("invoiceRequestId 不能为空白");
        }
        fileSha256 = (fileSha256 == null || fileSha256.isBlank()) ? null : fileSha256.strip();
    }
}
