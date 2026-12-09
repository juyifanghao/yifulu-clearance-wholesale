package com.yifulu.market.api.dto;

/** 关闭未支付订单的多态响应契约：买家视角返回 {@link TradeOrderResponseDTO}，平台财务视角返回 {@link FinanceOrderResponseDTO}。 */
public sealed interface ClosedOrderResponseDTO extends HttpData
        permits TradeOrderResponseDTO, FinanceOrderResponseDTO {
}
