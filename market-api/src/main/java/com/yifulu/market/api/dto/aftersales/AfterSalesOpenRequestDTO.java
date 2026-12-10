package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;
import java.util.Map;

public record AfterSalesOpenRequestDTO(
        @NotBlank String orderId,
        @NotBlank String type,
        @NotEmpty(message = "EMPTY_REFUND") Map<String, Integer> quantities,
        boolean includeFreight,
        String reason,
        List<String> evidenceIds,
        String refundPool,
        String shipmentId) {
    public AfterSalesOpenRequestDTO(String orderId, String type, Map<String, Integer> quantities,
            boolean includeFreight, String reason, List<String> evidenceIds) {
        this(orderId, type, quantities, includeFreight, reason, evidenceIds, null, null);
    }

    /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
    public Object fingerprintFields() {
        var fields = new java.util.TreeMap<String, Object>();
        fields.put("orderId", orderId);
        fields.put("type", type);
        fields.put("quantities", quantities);
        fields.put("includeFreight", includeFreight);
        fields.put("reason", reason);
        fields.put("evidenceIds", evidenceIds);
        if (refundPool != null)
            fields.put("refundPool", refundPool);
        if (shipmentId != null)
            fields.put("shipmentId", shipmentId);
        return fields;
    }
}
