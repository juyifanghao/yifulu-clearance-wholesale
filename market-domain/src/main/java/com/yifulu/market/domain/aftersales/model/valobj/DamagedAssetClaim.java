package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓批次受损/退回子资产索赔明细值对象（记录物理子资产编号、受损数量与协商金额）。 */
public record DamagedAssetClaim(String assetRef, int damagedQty, long agreedAmountCents) {
    public DamagedAssetClaim {
        assetRef = Checks.text(assetRef, "ASSET_REF", 80);
        Checks.qty(damagedQty);
        Checks.amount(agreedAmountCents);
        require(agreedAmountCents > 0, CommonErrorCode.INVALID_AMOUNT);
    }
}
