package com.yifulu.market.domain.invoice.model.aggregate;

import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceBuyerKind;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceProfileState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.regex.Pattern;
import static com.yifulu.market.types.BusinessException.require;

/** 买家发票抬头档案，仅归属买家本人；开票申请时会固化抬头快照而不受后续抬头修改影响。 */
@AggregateCode("InvoiceProfile")
public record InvoiceProfile(
        String id,
        long version,
        String ownerId,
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
        Instant updatedAt) implements Aggregate {
    private static final Pattern STRICT_EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s.]+(?:\\.[^@\\s.]+)+$");

    public InvoiceProfile {
        Checks.text(id, "ID", 80);
        Checks.text(ownerId, "OWNER", 80);
        invoiceType = norm(invoiceType);
        buyerKind = norm(buyerKind);
        title = norm(title);
        taxId = norm(taxId);
        email = norm(email);
        bankName = norm(bankName);
        bankAccount = norm(bankAccount);
        registerAddress = norm(registerAddress);
        registerPhone = norm(registerPhone);
        validateHeader(invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress,
                registerPhone);
        state = InvoiceProfileState.parse(state).name();
        Checks.notNull(updatedAt, "UPDATED_AT");
    }

    public static String norm(String value) {
        return value == null ? "" : value.strip();
    }

    public static void validateHeader(
            String invoiceType,
            String buyerKind,
            String title,
            String taxId,
            String email,
            String bankName,
            String bankAccount,
            String registerAddress,
            String registerPhone) {
        InvoiceType parsedType = InvoiceType.parse(invoiceType);
        InvoiceBuyerKind parsedBuyerKind = InvoiceBuyerKind.parse(buyerKind);
        require(!(parsedType.isSpecial() && parsedBuyerKind.isPersonal()),
                InvoiceErrorCode.SPECIAL_INVOICE_REQUIRES_ENTERPRISE);
        Checks.text(title, "INVOICE_TITLE", 120);
        if (parsedBuyerKind.isEnterprise() || parsedType.isSpecial()) {
            require(taxId.matches("^[0-9A-Za-z]{15,20}$"), InvoiceErrorCode.INVALID_TAX_ID);
        } else if (!taxId.isEmpty()) {
            require(taxId.matches("^[0-9A-Za-z]{15,20}$"), InvoiceErrorCode.INVALID_TAX_ID);
        }
        if (!email.isEmpty()) {
            require(email.length() <= 120 && STRICT_EMAIL.matcher(email).matches(),
                    InvoiceErrorCode.INVALID_INVOICE_EMAIL);
        }
        require(bankName.length() <= 120, InvoiceErrorCode.INVALID_BANK_NAME);
        require(bankAccount.length() <= 60, InvoiceErrorCode.INVALID_BANK_ACCOUNT);
        require(registerAddress.length() <= 200, InvoiceErrorCode.INVALID_REGISTER_ADDRESS);
        require(registerPhone.length() <= 40, InvoiceErrorCode.INVALID_REGISTER_PHONE);
        if (parsedType.isSpecial()) {
            require(
                    !bankName.isEmpty()
                            && !bankAccount.isEmpty()
                            && !registerAddress.isEmpty()
                            && !registerPhone.isEmpty(),
                    InvoiceErrorCode.SPECIAL_INVOICE_FIELDS_REQUIRED);
        }
    }

    public InvoiceProfileState stateEnum() {
        return InvoiceProfileState.parse(state);
    }

    public InvoiceType invoiceTypeEnum() {
        return InvoiceType.parse(invoiceType);
    }

    public InvoiceBuyerKind buyerKindEnum() {
        return InvoiceBuyerKind.parse(buyerKind);
    }

    public boolean isActive() {
        return stateEnum().isActive();
    }

    @Override
    public String merchantId() {
        return "";
    }

    public InvoiceProfile update(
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
        require(isActive(), InvoiceErrorCode.INVOICE_PROFILE_DELETED);
        return new InvoiceProfile(
                id,
                version + 1,
                ownerId,
                nextType,
                nextBuyerKind,
                nextTitle,
                nextTaxId,
                nextEmail,
                nextBankName,
                nextBankAccount,
                nextRegisterAddress,
                nextRegisterPhone,
                InvoiceProfileState.ACTIVE.name(),
                now);
    }

    public InvoiceProfile delete(Instant now) {
        require(isActive(), InvoiceErrorCode.INVOICE_PROFILE_DELETED);
        return new InvoiceProfile(
                id,
                version + 1,
                ownerId,
                invoiceType,
                buyerKind,
                title,
                taxId,
                email,
                bankName,
                bankAccount,
                registerAddress,
                registerPhone,
                InvoiceProfileState.DELETED.name(),
                now);
    }
}
