package com.yifulu.market.cases.invoice;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Optional;

/** 电子发票票号与 PDF 附件唯一性前置校验及归属查询（由 {@code invoice_document} 原生 UNIQUE KEY 兜底防重）。 */
public final class InvoiceDocumentBindings {

    public static void ensureNumberAvailable(ReadRepository tx, String number) {
        require(tx.findInvoiceRequestIdByDocumentNo(number).isEmpty(), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
    }

    public static void validateDocument(Evidence document) {
        require(document.purposeEnum() == EvidencePurpose.INVOICE, OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
        require("application/pdf".equals(document.mediaType()), OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
    }

    public static Optional<InvoiceRequest> deliveredInvoice(ReadRepository tx, Evidence file) {
        return tx.findInvoiceRequestIdByDocumentEvidence(file.id(), file.sha256())
                .flatMap(id -> tx.find(InvoiceRequest.class, id));
    }

    private InvoiceDocumentBindings() {
    }
}
