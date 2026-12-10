package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record AttributeHistoricalRefundRequestDTO(
        @NotBlank String shipmentId,
        @NotBlank String lineId,
        @Positive int quantity,
        String reason,
        String afterSalesId,
        String refundReceiptEvidenceId,
        String carrierEvidenceId) {
    public AttributeHistoricalRefundRequestDTO(String shipmentId, String lineId, int quantity, String reason) {
        this(shipmentId, lineId, quantity, reason, null, null, null);
    }

    /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
    public Object fingerprintFields() {
        var fields = new java.util.TreeMap<String, Object>();
        fields.put("shipmentId", shipmentId);
        fields.put("lineId", lineId);
        fields.put("quantity", quantity);
        fields.put("reason", reason);
        if (afterSalesId != null)
            fields.put("afterSalesId", afterSalesId);
        if (refundReceiptEvidenceId != null)
            fields.put("refundReceiptEvidenceId", refundReceiptEvidenceId);
        if (carrierEvidenceId != null)
            fields.put("carrierEvidenceId", carrierEvidenceId);
        return fields;
    }
}
