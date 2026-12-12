package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;

/** 清仓受损或退回子资产索赔明细传输对象。 */
public record DamagedAssetClaimDTO(
        String assetRef,
        int damagedQty,
        long agreedAmountCents) implements HttpData {}
