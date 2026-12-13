package com.yifulu.market.domain.merchant.model.valobj;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 商家店铺级税票政策与开票承诺：支持票种集合（空集代表未开通线上开票，仅限合规豁免第三方商家；或包含 NORMAL / SPECIAL）、
 * 报价是否含税、运费是否一并开票及承诺开票工作日数。
 */
public record MerchantTaxPolicy(
        Set<String> supportedInvoiceTypes,
        boolean priceTaxInclusive,
        boolean freightInvoicable,
        int issueLeadDays) {
    private static final List<String> CANONICAL_ORDER = List.of(
            InvoiceType.NORMAL.name(),
            InvoiceType.SPECIAL.name());
    public static final int DEFAULT_ISSUE_LEAD_DAYS = 7;
    public static final int MAX_ISSUE_LEAD_DAYS = 90;

    public MerchantTaxPolicy {
        var parsed = new LinkedHashSet<String>();
        if (supportedInvoiceTypes != null) {
            for (String raw : supportedInvoiceTypes) {
                InvoiceType type = InvoiceType.parse(raw);
                parsed.add(type.name());
            }
        }
        var ordered = new LinkedHashSet<String>();
        for (String candidate : CANONICAL_ORDER) {
            if (parsed.contains(candidate)) {
                ordered.add(candidate);
            }
        }
        supportedInvoiceTypes = Collections.unmodifiableSet(ordered);
        require(issueLeadDays >= 1 && issueLeadDays <= MAX_ISSUE_LEAD_DAYS,
                MerchantErrorCode.INVALID_INVOICE_LEAD_DAYS);
    }

    public static MerchantTaxPolicy defaultFor(SellerType sellerType) {
        if (sellerType == SellerType.SELF_OPERATED) {
            return new MerchantTaxPolicy(
                    Set.of(InvoiceType.NORMAL.name(), InvoiceType.SPECIAL.name()),
                    true,
                    true,
                    DEFAULT_ISSUE_LEAD_DAYS);
        }
        return new MerchantTaxPolicy(Set.of(), true, true, DEFAULT_ISSUE_LEAD_DAYS);
    }

    public static MerchantTaxPolicy fromColumns(
            SellerType sellerType,
            String supportedTypesCsv,
            boolean priceTaxInclusive,
            boolean freightInvoicable,
            int issueLeadDays) {
        int resolvedLeadDays = issueLeadDays <= 0 ? DEFAULT_ISSUE_LEAD_DAYS : issueLeadDays;
        if (supportedTypesCsv == null || supportedTypesCsv.isBlank()) {
            if (sellerType == SellerType.SELF_OPERATED) {
                return new MerchantTaxPolicy(
                        Set.of(InvoiceType.NORMAL.name(), InvoiceType.SPECIAL.name()),
                        priceTaxInclusive,
                        freightInvoicable,
                        resolvedLeadDays);
            }
            return new MerchantTaxPolicy(Set.of(), priceTaxInclusive, freightInvoicable, resolvedLeadDays);
        }
        var tokens = new LinkedHashSet<String>();
        for (String part : supportedTypesCsv.split(",")) {
            if (part != null && !part.isBlank()) {
                tokens.add(InvoiceType.parse(part).name());
            }
        }
        if (tokens.isEmpty() && sellerType == SellerType.SELF_OPERATED) {
            tokens.add(InvoiceType.NORMAL.name());
            tokens.add(InvoiceType.SPECIAL.name());
        }
        return new MerchantTaxPolicy(tokens, priceTaxInclusive, freightInvoicable, resolvedLeadDays);
    }

    public boolean supportsOnlineInvoicing() {
        return !supportedInvoiceTypes.isEmpty();
    }

    public boolean supportsInvoiceType(String rawInvoiceType) {
        InvoiceType parsed = InvoiceType.parse(rawInvoiceType);
        return supportedInvoiceTypes.contains(parsed.name());
    }

    public String toCsv() {
        if (supportedInvoiceTypes.isEmpty()) {
            return "";
        }
        return String.join(",", supportedInvoiceTypes);
    }
}
