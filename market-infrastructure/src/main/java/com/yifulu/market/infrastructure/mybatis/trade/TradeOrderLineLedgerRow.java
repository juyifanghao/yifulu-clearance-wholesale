package com.yifulu.market.infrastructure.mybatis.trade;

/** 交易订单行轻量级账本只读投影（仅含主键与 8 个可变整型列，免拉取 MEDIUMTEXT disclosure_snapshot）。 */
public record TradeOrderLineLedgerRow(
        String lineId,
        int shippedQty,
        int receivedQty,
        int heldQty,
        int paidRefundQty,
        long heldCents,
        long paidRefundCents,
        int unshippedRefundedQty,
        int inTransitRefundedQty) {}
