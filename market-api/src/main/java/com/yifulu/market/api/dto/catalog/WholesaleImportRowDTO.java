package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 批发商品批量导入单行输入。 */
public record WholesaleImportRowDTO(
        String spuId,
        String skuCode,
        String title,
        String category,
        String unit,
        int minOrderQty,
        int purchaseStep,
        List<TierRequestDTO> tiers,
        String mixedGroupId,
        Set<DeliveryMethod> deliveryMethods,
        long deliveryFeeCents,
        String description,
        List<String> images,
        int stock,
        Map<String, String> specs) {}
