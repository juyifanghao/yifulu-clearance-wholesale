package com.yifulu.market.domain.invoice.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 自营订单开票申请与开具/红冲记录。
 * 金额由服务端按订单净已付金额权威计算；已开具订单若发生退款，系统在退款事实落账同一事务内自动标记为 RED_FLUSH_REQUIRED。
 */
@AggregateCode("InvoiceRequest")
public record InvoiceRequest(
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
        String bankAccount,
        String registerAddress,
        String registerPhone,
        String state,
        String invoiceNo,
        String evidenceId,
        String issuedBy,
        Instant issuedAt,
        String rejectReason,
        String redFlushReason,
        String redFlushInvoiceNo,
        String redFlushEvidenceId,
        String redFlushedBy,
        Instant redFlushedAt,
        Instant createdAt,
        Instant updatedAt) implements Aggregate {
    public static final Set<String> STATES = Set.of("REQUESTED", "ISSUED", "REJECTED", "RED_FLUSH_REQUIRED",
            "RED_FLUSHED");

    public InvoiceRequest {
        Checks.text(id, "ID", 80);
        Checks.text(ownerId, "OWNER", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(orderId, "ORDER", 80);
        require(amountCents > 0, "INVOICE_AMOUNT_INVALID");
        invoiceType = InvoiceProfile.norm(invoiceType);
        buyerKind = InvoiceProfile.norm(buyerKind);
        title = InvoiceProfile.norm(title);
        taxId = InvoiceProfile.norm(taxId);
        email = InvoiceProfile.norm(email);
        bankName = InvoiceProfile.norm(bankName);
        bankAccount = InvoiceProfile.norm(bankAccount);
        registerAddress = InvoiceProfile.norm(registerAddress);
        registerPhone = InvoiceProfile.norm(registerPhone);
        InvoiceProfile.validateHeader(invoiceType, buyerKind, title, taxId, email, bankName, bankAccount,
                registerAddress, registerPhone);
        require(STATES.contains(state), "INVALID_INVOICE_STATE");
        invoiceNo = InvoiceProfile.norm(invoiceNo);
        evidenceId = InvoiceProfile.norm(evidenceId);
        issuedBy = InvoiceProfile.norm(issuedBy);
        rejectReason = InvoiceProfile.norm(rejectReason);
        redFlushReason = InvoiceProfile.norm(redFlushReason);
        redFlushInvoiceNo = InvoiceProfile.norm(redFlushInvoiceNo);
        redFlushEvidenceId = InvoiceProfile.norm(redFlushEvidenceId);
        redFlushedBy = InvoiceProfile.norm(redFlushedBy);
        Checks.notNull(createdAt, "CREATED_AT");
        Checks.notNull(updatedAt, "UPDATED_AT");
        if (Set.of("ISSUED", "RED_FLUSH_REQUIRED", "RED_FLUSHED").contains(state)) {
            Checks.text(invoiceNo, "INVOICE_NO", 80);
            Checks.text(evidenceId, "INVOICE_EVIDENCE", 80);
            Checks.text(issuedBy, "ISSUED_BY", 80);
            Checks.notNull(issuedAt, "ISSUED_AT");
        }
        if (state.equals("RED_FLUSH_REQUIRED") || state.equals("RED_FLUSHED")) {
            Checks.text(redFlushReason, "RED_FLUSH_REASON", 500);
        }
        if (state.equals("RED_FLUSHED")) {
            Checks.text(redFlushInvoiceNo, "RED_FLUSH_INVOICE_NO", 80);
            require(!redFlushInvoiceNo.equals(invoiceNo), "RED_FLUSH_INVOICE_NO_DUPLICATE");
            Checks.text(redFlushedBy, "RED_FLUSHED_BY", 80);
            Checks.notNull(redFlushedAt, "RED_FLUSHED_AT");
        }
    }

    public static InvoiceRequest create(
            String id,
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
            String bankAccount,
            String registerAddress,
            String registerPhone,
            Instant now) {
        return new InvoiceRequest(
                id, 0, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                "REQUESTED", "", "", "", null, "", "", "", "", "", null, now, now);
    }

    public InvoiceRequest resubmit(
            long nextAmountCents,
            String nextType,
            String nextBuyerKind,
            String nextTitle,
            String nextTaxId,
            String nextEmail,
            String nextBankName,
            String nextBankAccount,
            String nextRegisterAddress,
            String nextRegisterPhone,
            Instant now) {
        require(state.equals("REJECTED") || (state.equals("RED_FLUSHED") && nextAmountCents > 0),
                "INVOICE_ALREADY_EXISTS");
        boolean fromRedFlushed = state.equals("RED_FLUSHED");
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, nextAmountCents,
                nextType, nextBuyerKind, nextTitle, nextTaxId, nextEmail, nextBankName, nextBankAccount,
                nextRegisterAddress, nextRegisterPhone,
                "REQUESTED", "", "", "", null, "",
                fromRedFlushed ? redFlushReason : "",
                fromRedFlushed ? redFlushInvoiceNo : "",
                fromRedFlushed ? redFlushEvidenceId : "",
                fromRedFlushed ? redFlushedBy : "",
                fromRedFlushed ? redFlushedAt : null,
                createdAt, now);
    }

    public InvoiceRequest issue(String number, String fileId, String financeUserId, Instant now) {
        require(state.equals("REQUESTED"), "INVOICE_NOT_REQUESTED");
        Checks.text(number, "INVOICE_NO", 80);
        Checks.text(fileId, "INVOICE_EVIDENCE", 80);
        Checks.text(financeUserId, "ISSUED_BY", 80);
        require(redFlushInvoiceNo.isEmpty() || !redFlushInvoiceNo.equals(number.strip()),
                "RED_FLUSH_INVOICE_NO_DUPLICATE");
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                "ISSUED", number.strip(), fileId.strip(), financeUserId, now, "",
                redFlushReason, redFlushInvoiceNo, redFlushEvidenceId, redFlushedBy, redFlushedAt, createdAt, now);
    }

    public InvoiceRequest reject(String reason, Instant now) {
        require(state.equals("REQUESTED"), "INVOICE_NOT_REQUESTED");
        Checks.text(reason, "REJECT_REASON", 500);
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                "REJECTED", "", "", "", null, reason.strip(),
                redFlushReason, redFlushInvoiceNo, redFlushEvidenceId, redFlushedBy, redFlushedAt, createdAt, now);
    }

    public InvoiceRequest requireRedFlush(String reason, Instant now) {
        require(state.equals("ISSUED") || state.equals("RED_FLUSH_REQUIRED"), "INVOICE_NOT_ISSUED");
        Checks.text(reason, "RED_FLUSH_REASON", 500);
        String nextReason = redFlushReason.isEmpty()
                ? reason.strip()
                : (redFlushReason.contains(reason.strip()) ? redFlushReason : (redFlushReason + "; " + reason.strip()));
        if (nextReason.length() > 500) {
            nextReason = nextReason.substring(0, 500);
        }
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                "RED_FLUSH_REQUIRED", invoiceNo, evidenceId, issuedBy, issuedAt, rejectReason, nextReason, "", "", "",
                null, createdAt, now);
    }

    public InvoiceRequest markRedFlushed(String redNo, String redFileId, String financeUserId, Instant now) {
        require(state.equals("RED_FLUSH_REQUIRED"), "INVOICE_NOT_RED_FLUSH_REQUIRED");
        Checks.text(redNo, "RED_FLUSH_INVOICE_NO", 80);
        Checks.text(financeUserId, "RED_FLUSHED_BY", 80);
        String normalizedFile = redFileId == null ? "" : redFileId.strip();
        if (!normalizedFile.isEmpty()) {
            Checks.text(normalizedFile, "RED_FLUSH_EVIDENCE", 80);
        }
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                "RED_FLUSHED", invoiceNo, evidenceId, issuedBy, issuedAt, rejectReason, redFlushReason, redNo.strip(),
                normalizedFile, financeUserId, now, createdAt, now);
    }
}
