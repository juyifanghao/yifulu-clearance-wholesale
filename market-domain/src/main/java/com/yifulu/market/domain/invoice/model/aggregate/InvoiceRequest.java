package com.yifulu.market.domain.invoice.model.aggregate;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.invoice.model.valobj.InvoiceBuyerKind;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceIssuerMode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * 订单开票申请与开具/红冲记录（支持 Mode-A 平台自营 PLATFORM_SELF_OPERATED 与 Mode-C 商家直收 MERCHANT_DIRECT）。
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
        Instant updatedAt,
        List<TaxInvoiceDocument> history,
        boolean tracksDocumentsFromCreation,
        String issuerMode) implements Aggregate {
    public InvoiceRequest {
        history = history == null ? List.of() : List.copyOf(history);
        Checks.text(id, "ID", 80);
        Checks.text(ownerId, "OWNER", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(orderId, "ORDER", 80);
        require(amountCents > 0, InvoiceErrorCode.INVOICE_AMOUNT_INVALID);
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
        InvoiceRequestState parsedState = InvoiceRequestState.parse(state);
        state = parsedState.name();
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
        issuerMode = (issuerMode == null || issuerMode.isBlank())
                ? InvoiceIssuerMode.PLATFORM_SELF_OPERATED.name()
                : InvoiceIssuerMode.parse(issuerMode).name();
        if (parsedState.hasIssuedBlueInvoice()) {
            Checks.text(invoiceNo, "INVOICE_NO", 80);
            Checks.text(evidenceId, "INVOICE_EVIDENCE", 80);
            Checks.text(issuedBy, "ISSUED_BY", 80);
            Checks.notNull(issuedAt, "ISSUED_AT");
        }
        if (parsedState.isRedFlushPhase()) {
            Checks.text(redFlushReason, "RED_FLUSH_REASON", 500);
        }
        if (parsedState.hasRedFlushDocument()) {
            Checks.text(redFlushInvoiceNo, "RED_FLUSH_INVOICE_NO", 80);
            require(!redFlushInvoiceNo.equals(invoiceNo), InvoiceErrorCode.RED_FLUSH_INVOICE_NO_DUPLICATE);
            Checks.text(redFlushedBy, "RED_FLUSHED_BY", 80);
            Checks.notNull(redFlushedAt, "RED_FLUSHED_AT");
        }
    }

    public InvoiceRequest(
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
            Instant updatedAt,
            List<TaxInvoiceDocument> history,
            boolean tracksDocumentsFromCreation) {
        this(id, version, ownerId, merchantId, orderId, amountCents, invoiceType, buyerKind, title, taxId, email,
                bankName, bankAccount, registerAddress, registerPhone, state, invoiceNo, evidenceId, issuedBy,
                issuedAt, rejectReason, redFlushReason, redFlushInvoiceNo, redFlushEvidenceId, redFlushedBy,
                redFlushedAt, createdAt, updatedAt, history, tracksDocumentsFromCreation,
                InvoiceIssuerMode.PLATFORM_SELF_OPERATED.name());
    }

    public InvoiceRequestState stateEnum() {
        return InvoiceRequestState.parse(state);
    }

    public InvoiceType invoiceTypeEnum() {
        return InvoiceType.parse(invoiceType);
    }

    public InvoiceBuyerKind buyerKindEnum() {
        return InvoiceBuyerKind.parse(buyerKind);
    }

    public InvoiceIssuerMode issuerModeEnum() {
        return InvoiceIssuerMode.parse(issuerMode);
    }

    public boolean isMerchantDirect() {
        return issuerModeEnum().isMerchantDirect();
    }

    /** 账号注销前检查：存在待开票、待红冲或未完成红冲金额核验记录时阻止注销。 */
    public boolean hasPendingObligation() {
        return !stateEnum().isTerminal() || requiresRedAmountVerification();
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
        return create(
                id, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                InvoiceIssuerMode.PLATFORM_SELF_OPERATED.name(), now);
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
            String issuerMode,
            Instant now) {
        return new InvoiceRequest(
                id, 0, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                InvoiceRequestState.REQUESTED.name(), "", "", "", null, "", "", "", "", "", null, now, now, List.of(),
                true, issuerMode);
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
        return resubmit(
                nextAmountCents, nextType, nextBuyerKind, nextTitle, nextTaxId, nextEmail,
                nextBankName, nextBankAccount, nextRegisterAddress, nextRegisterPhone, issuerMode, now);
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
            String nextIssuerMode,
            Instant now) {
        InvoiceRequestState currentState = stateEnum();
        require(currentState.isRejected() || (currentState.isRedFlushed() && nextAmountCents > 0),
                InvoiceErrorCode.INVOICE_ALREADY_EXISTS);
        boolean fromRedFlushed = currentState.isRedFlushed();
        if (fromRedFlushed) {
            require(verifiedFullRed(), InvoiceErrorCode.RED_FLUSH_AMOUNT_VERIFICATION_REQUIRED);
        }
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, nextAmountCents,
                nextType, nextBuyerKind, nextTitle, nextTaxId, nextEmail, nextBankName, nextBankAccount,
                nextRegisterAddress, nextRegisterPhone,
                InvoiceRequestState.REQUESTED.name(), "", "", "", null, "",
                fromRedFlushed ? redFlushReason : "",
                fromRedFlushed ? redFlushInvoiceNo : "",
                fromRedFlushed ? redFlushEvidenceId : "",
                fromRedFlushed ? redFlushedBy : "",
                fromRedFlushed ? redFlushedAt : null,
                createdAt, now, history, tracksDocumentsFromCreation, nextIssuerMode);
    }

    public InvoiceRequest issue(String number, String fileId, String financeUserId, Instant now) {
        return issue(number, fileId, null, financeUserId, now);
    }

    public InvoiceRequest issue(
            String number, String fileId, String fileSha256, String financeUserId, Instant now) {
        require(stateEnum().isRequested(), InvoiceErrorCode.INVOICE_NOT_REQUESTED);
        Checks.text(number, "INVOICE_NO", 80);
        Checks.text(fileId, "INVOICE_EVIDENCE", 80);
        Checks.text(financeUserId, "ISSUED_BY", 80);
        require(redFlushInvoiceNo.isEmpty() || !redFlushInvoiceNo.equals(number.strip()),
                InvoiceErrorCode.RED_FLUSH_INVOICE_NO_DUPLICATE);
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                InvoiceRequestState.ISSUED.name(), number.strip(), fileId.strip(), financeUserId, now, "",
                redFlushReason, redFlushInvoiceNo, redFlushEvidenceId, redFlushedBy, redFlushedAt, createdAt, now,
                recordDocument(new TaxInvoiceDocument(number.strip(), number.strip(), fileId.strip(), fileSha256,
                        amountCents, financeUserId, now, null, null)),
                tracksDocumentsFromCreation, issuerMode);
    }

    public InvoiceRequest reject(String reason, Instant now) {
        require(stateEnum().isRequested(), InvoiceErrorCode.INVOICE_NOT_REQUESTED);
        Checks.text(reason, "REJECT_REASON", 500);
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                InvoiceRequestState.REJECTED.name(), "", "", "", null, reason.strip(),
                redFlushReason, redFlushInvoiceNo, redFlushEvidenceId, redFlushedBy, redFlushedAt, createdAt, now,
                history, tracksDocumentsFromCreation, issuerMode);
    }

    public InvoiceRequest requireRedFlush(String reason, Instant now) {
        InvoiceRequestState currentState = stateEnum();
        require(currentState.canRequireRedFlush(), InvoiceErrorCode.INVOICE_NOT_ISSUED);
        Checks.text(reason, "RED_FLUSH_REASON", 500);
        String nextReason = currentState.isIssued() || redFlushReason.isEmpty()
                ? reason.strip()
                : (redFlushReason.contains(reason.strip()) ? redFlushReason : (redFlushReason + "; " + reason.strip()));
        if (nextReason.length() > 500) {
            nextReason = nextReason.substring(0, 500);
        }
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                InvoiceRequestState.RED_FLUSH_REQUIRED.name(), invoiceNo, evidenceId, issuedBy, issuedAt, rejectReason,
                nextReason, "", "", "", null, createdAt, now, history, tracksDocumentsFromCreation, issuerMode);
    }

    public InvoiceRequest withHistoricalDocuments(List<TaxInvoiceDocument> documents) {
        return new InvoiceRequest(id, version, ownerId, merchantId, orderId, amountCents, invoiceType, buyerKind,
                title, taxId, email, bankName, bankAccount, registerAddress, registerPhone, state, invoiceNo,
                evidenceId, issuedBy, issuedAt, rejectReason, redFlushReason, redFlushInvoiceNo, redFlushEvidenceId,
                redFlushedBy, redFlushedAt, createdAt, updatedAt, documents, tracksDocumentsFromCreation, issuerMode);
    }

    public boolean requiresRedAmountVerification() {
        InvoiceRequestState currentState = stateEnum();
        return currentState.isRedFlushPendingVerification() || (currentState.isRedFlushed() && !verifiedFullRed());
    }

    private boolean verifiedFullRed() {
        return history.stream().anyMatch(doc -> doc.isRed() && doc.blueInvoiceNo().equals(invoiceNo)
                && doc.number().equals(redFlushInvoiceNo) && doc.verifiedAt() != null
                && Long.valueOf(amountCents).equals(doc.amountCents()));
    }

    private List<TaxInvoiceDocument> recordDocument(TaxInvoiceDocument entry) {
        var documents = new ArrayList<>(history);
        documents.removeIf(
                doc -> doc.number().equals(entry.number()) && doc.blueInvoiceNo().equals(entry.blueInvoiceNo())
                        && doc.registeredAt().equals(entry.registeredAt()));
        documents.add(entry);
        return documents;
    }

    public InvoiceRequest markRedFlushed(String redNo, String redFileId, Long actualRedAmountCents,
            String financeUserId, Instant now) {
        return markRedFlushed(redNo, redFileId, null, actualRedAmountCents, financeUserId, now);
    }

    public InvoiceRequest markRedFlushed(String redNo, String redFileId, String redFileSha256,
            Long actualRedAmountCents, String financeUserId, Instant now) {
        boolean confirming = requiresRedAmountVerification();
        require(stateEnum().isRedFlushRequired() || confirming, InvoiceErrorCode.INVOICE_NOT_RED_FLUSH_REQUIRED);
        Checks.text(redNo, "RED_FLUSH_INVOICE_NO", 80);
        Checks.text(financeUserId, "RED_FLUSHED_BY", 80);
        String normalizedFile = redFileId == null ? "" : redFileId.strip();
        if (!normalizedFile.isEmpty()) {
            Checks.text(normalizedFile, "RED_FLUSH_EVIDENCE", 80);
        }
        String effectiveSha256 = redFileSha256;
        if (confirming) {
            require(redFlushInvoiceNo.equals(redNo.strip())
                    && (normalizedFile.isEmpty() || redFlushEvidenceId.equals(normalizedFile)),
                    InvoiceErrorCode.RED_FLUSH_DOCUMENT_MISMATCH);
            require(actualRedAmountCents != null, InvoiceErrorCode.RED_FLUSH_AMOUNT_VERIFICATION_REQUIRED);
            normalizedFile = redFlushEvidenceId;
            if (effectiveSha256 == null || effectiveSha256.isBlank()) {
                effectiveSha256 = history.stream()
                        .filter(doc -> doc.number().equals(redNo.strip()) && doc.blueInvoiceNo().equals(invoiceNo))
                        .map(TaxInvoiceDocument::fileSha256)
                        .filter(v -> v != null && !v.isBlank())
                        .findFirst()
                        .orElse(null);
            }
        }
        require(actualRedAmountCents == null || actualRedAmountCents == amountCents,
                InvoiceErrorCode.RED_FLUSH_AMOUNT_MISMATCH);
        String registeredBy = confirming ? redFlushedBy : financeUserId;
        Instant registeredAt = confirming ? redFlushedAt : now;
        InvoiceRequestState nextState = actualRedAmountCents == null
                ? InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION
                : InvoiceRequestState.RED_FLUSHED;
        var document = new TaxInvoiceDocument(redNo.strip(), invoiceNo, normalizedFile, effectiveSha256,
                actualRedAmountCents, registeredBy, registeredAt, actualRedAmountCents == null ? null : financeUserId,
                actualRedAmountCents == null ? null : now);
        return new InvoiceRequest(
                id, version + 1, ownerId, merchantId, orderId, amountCents,
                invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress, registerPhone,
                nextState.name(), invoiceNo, evidenceId, issuedBy, issuedAt, rejectReason, redFlushReason,
                redNo.strip(), normalizedFile, registeredBy, registeredAt, createdAt, now, recordDocument(document),
                tracksDocumentsFromCreation, issuerMode);
    }
}
