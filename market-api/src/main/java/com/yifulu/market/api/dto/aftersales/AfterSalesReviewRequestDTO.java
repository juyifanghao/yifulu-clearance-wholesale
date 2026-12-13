package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;
import java.util.Map;

public record AfterSalesReviewRequestDTO(
        @NotBlank String afterSalesId,
        boolean approve,
        String reason,
        String returnDisposition,
        Boolean counterOffer,
        Map<String, Long> approvedOrCounterLineAmountsCents) {
    public AfterSalesReviewRequestDTO(String afterSalesId, boolean approve, String reason) {
        this(afterSalesId, approve, reason, null, null, null);
    }

    public AfterSalesReviewRequestDTO(String afterSalesId, boolean approve, String reason, String returnDisposition) {
        this(afterSalesId, approve, reason, returnDisposition, null, null);
    }

    /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
    public Object fingerprintFields() {
        var fields = new java.util.TreeMap<String, Object>();
        fields.put("afterSalesId", afterSalesId);
        fields.put("approve", approve);
        fields.put("reason", reason);
        if (returnDisposition != null)
            fields.put("returnDisposition", returnDisposition);
        if (counterOffer != null)
            fields.put("counterOffer", counterOffer);
        if (approvedOrCounterLineAmountsCents != null)
            fields.put("approvedOrCounterLineAmountsCents", approvedOrCounterLineAmountsCents);
        return fields;
    }
}
