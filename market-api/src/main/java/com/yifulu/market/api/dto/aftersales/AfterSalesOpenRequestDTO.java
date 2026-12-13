package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import java.util.List;
import java.util.Map;

public record AfterSalesOpenRequestDTO(
        @NotBlank String orderId,
        @NotBlank String type,
        Map<String, Integer> quantities,
        boolean includeFreight,
        String reason,
        List<String> evidenceIds,
        String refundPool,
        String shipmentId,
        String resolutionMode,
        Map<String, Long> requestedLineAmountsCents,
        List<DamagedAssetClaimDTO> assetClaims) {
    public AfterSalesOpenRequestDTO(String orderId, String type, Map<String, Integer> quantities,
            boolean includeFreight, String reason, List<String> evidenceIds) {
        this(orderId, type, quantities, includeFreight, reason, evidenceIds, null, null, null, null, null);
    }

    public AfterSalesOpenRequestDTO(String orderId, String type, Map<String, Integer> quantities,
            boolean includeFreight, String reason, List<String> evidenceIds,
            String refundPool, String shipmentId) {
        this(orderId, type, quantities, includeFreight, reason, evidenceIds, refundPool, shipmentId, null, null, null);
    }

    /** 按数量退货/仅退款模式下 quantities 必须非空；定额折价/部分子资产退回模式允许省略 quantities。 */
    @AssertTrue(message = "EMPTY_REFUND")
    private boolean isQuantityRefundPayloadPresent() {
        if (resolutionMode != null
                && !resolutionMode.isBlank()
                && !"QUANTITY_REFUND".equals(resolutionMode.trim())) {
            return true;
        }
        return quantities != null && !quantities.isEmpty();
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
        if (resolutionMode != null)
            fields.put("resolutionMode", resolutionMode);
        if (requestedLineAmountsCents != null)
            fields.put("requestedLineAmountsCents", requestedLineAmountsCents);
        if (assetClaims != null)
            fields.put("assetClaims", assetClaims);
        return fields;
    }
}
