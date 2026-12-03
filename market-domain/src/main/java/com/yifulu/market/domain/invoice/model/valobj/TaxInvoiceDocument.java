package com.yifulu.market.domain.invoice.model.valobj;

import java.time.Instant;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** Each entry identifies the issued tax document and the blue invoice to which it belongs. */
public record TaxInvoiceDocument(String number, String blueInvoiceNo, String evidenceId, Long amountCents,
        String registeredBy, Instant registeredAt, String verifiedBy, Instant verifiedAt) {
    public TaxInvoiceDocument {
        Objects.requireNonNull(number);
        Objects.requireNonNull(blueInvoiceNo);
        Objects.requireNonNull(registeredAt);
        require(amountCents == null || amountCents > 0, InvoiceErrorCode.INVOICE_AMOUNT_INVALID);
        require((verifiedBy == null) == (verifiedAt == null), InvoiceErrorCode.INVALID_INVOICE_VERIFICATION);
    }

    public boolean isRed() {
        return !number.equals(blueInvoiceNo);
    }
}
