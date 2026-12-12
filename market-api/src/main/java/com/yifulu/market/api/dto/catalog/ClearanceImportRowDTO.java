package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import java.time.Instant;
import java.util.List;
import java.util.Set;

/** 清仓资产批次批量导入单行输入。 */
public record ClearanceImportRowDTO(
        String title,
        String category,
        String saleMode,
        List<AssetLineRequestDTO> assets,
        long priceCents,
        boolean negotiable,
        DisclosureRequestDTO disclosure,
        Set<DeliveryMethod> deliveryMethods,
        long deliveryFeeCents,
        Instant expiresAt) {}
