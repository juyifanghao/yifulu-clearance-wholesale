package com.yifulu.market.cases;

import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Optional;
import static com.yifulu.market.types.BusinessException.require;

/** 电子发票票号与 PDF 附件唯一绑定及归属查询（仅走唯一占位索引，无全表回溯）。 */
final class InvoiceDocumentBindings {
    private static final String FILE = "taxInvoiceFile";
    private static final String CONTENT = "taxInvoiceContent";

    static void claimNumber(Repository tx, String number, InvoiceRequest invoice) {
        require(tx.claimOwner("invoiceNo", number).isEmpty() && tx.claimOwner("redFlushInvoiceNo", number).isEmpty()
                && tx.claimOwner("taxInvoiceNo", number).isEmpty(), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        tx.claim("taxInvoiceNo", number, invoice.id() + ":" + invoice.version());
    }

    static void bind(Repository tx, Evidence document, InvoiceRequest invoice) {
        require(document.purposeEnum() == EvidencePurpose.INVOICE, OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
        require(document.mediaType().equals("application/pdf"), OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        tx.claim(FILE, document.id(), invoice.id());
        tx.claim(CONTENT, document.sha256(), invoice.id());
    }

    static Optional<InvoiceRequest> deliveredInvoice(ReadRepository tx, Evidence file) {
        return tx.claimOwner(FILE, file.id())
                .filter(id -> tx.claimOwner(CONTENT, file.sha256()).filter(id::equals).isPresent())
                .flatMap(id -> tx.find(InvoiceRequest.class, id));
    }

    private InvoiceDocumentBindings() {
    }
}
