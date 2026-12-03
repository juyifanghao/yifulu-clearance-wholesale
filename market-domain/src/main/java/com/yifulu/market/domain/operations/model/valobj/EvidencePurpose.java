package com.yifulu.market.domain.operations.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import java.util.Optional;

/** 受控业务凭证用途分类值对象：资质、商品实拍、银行水单、售后/盘点、电子发票、仓库入库单。 */
public enum EvidencePurpose implements CodedEnum {
    QUALIFICATION, PRODUCT, PAYMENT, AFTERSALES, INVOICE, WAREHOUSE_RECEIPT;

    @Override
    public ErrorCode invalidError() {
        return OperationsErrorCode.INVALID_EVIDENCE_PURPOSE;
    }

    public static Optional<EvidencePurpose> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (EvidencePurpose value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public static EvidencePurpose parse(String raw) {
        return tryParse(raw).orElseThrow(() -> new BusinessException(OperationsErrorCode.INVALID_EVIDENCE_PURPOSE));
    }

    public boolean isQualification() {
        return this == QUALIFICATION;
    }

    public boolean isProduct() {
        return this == PRODUCT;
    }

    public boolean isPayment() {
        return this == PAYMENT;
    }

    public boolean isAfterSales() {
        return this == AFTERSALES;
    }

    public boolean isInvoice() {
        return this == INVOICE;
    }

    public boolean isWarehouseReceipt() {
        return this == WAREHOUSE_RECEIPT;
    }

    /** 允许上传 PDF 电子文档的凭证用途。 */
    public boolean allowsPdf() {
        return this == INVOICE || this == WAREHOUSE_RECEIPT;
    }

    /** 强制仅允许 PDF 电子文档的凭证用途。 */
    public boolean requiresPdf() {
        return this == INVOICE;
    }

    /** 非平台受限凭证（上传本人可直接读取，无需额外平台审核/财务权限）。 */
    public boolean isOwnerReadable() {
        return this != INVOICE && this != WAREHOUSE_RECEIPT;
    }
}
