package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 清仓批次公开图片子表行对象（对应 clearance_lot_image）。 */
public record ClearanceLotImageRow(
        String lotId,
        int seqNo,
        String imageRef) {}
