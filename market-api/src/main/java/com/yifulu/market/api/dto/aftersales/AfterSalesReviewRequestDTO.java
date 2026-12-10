package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;

public record AfterSalesReviewRequestDTO(
        @NotBlank String afterSalesId,
        boolean approve,
        String reason,
        String returnDisposition) {
    public AfterSalesReviewRequestDTO(String afterSalesId, boolean approve, String reason) {
        this(afterSalesId, approve, reason, null);
    }

    /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
    public Object fingerprintFields() {
        var fields = new java.util.TreeMap<String, Object>();
        fields.put("afterSalesId", afterSalesId);
        fields.put("approve", approve);
        fields.put("reason", reason);
        if (returnDisposition != null)
            fields.put("returnDisposition", returnDisposition);
        return fields;
    }
}
