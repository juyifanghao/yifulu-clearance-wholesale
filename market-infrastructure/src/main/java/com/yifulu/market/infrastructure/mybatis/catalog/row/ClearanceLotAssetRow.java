package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 清仓批次物理资产子表行对象（对应 clearance_lot_asset）。 */
public record ClearanceLotAssetRow(
        String lotId,
        String merchantId,
        int seqNo,
        String assetRef,
        String assetRefNorm,
        String name,
        int quantity,
        String unit,
        Long allocatedPriceCents) {
    public ClearanceLotAssetRow(
            String lotId,
            String merchantId,
            int seqNo,
            String assetRef,
            String assetRefNorm,
            String name,
            int quantity,
            String unit) {
        this(lotId, merchantId, seqNo, assetRef, assetRefNorm, name, quantity, unit, null);
    }
}
