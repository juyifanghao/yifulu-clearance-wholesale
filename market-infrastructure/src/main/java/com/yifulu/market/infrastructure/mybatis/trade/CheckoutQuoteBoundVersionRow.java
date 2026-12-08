package com.yifulu.market.infrastructure.mybatis.trade;

/** 结算预览快照绑定版本子表只读行模型（对应 checkout_quote_bound_version）。 */
public record CheckoutQuoteBoundVersionRow(
        String quoteId,
        String boundKey,
        long boundVersion) {}
