package com.yifulu.market.api.dto.trade;

/** 一键清理买家失效商品收藏请求 DTO（无必填参数，支持空 JSON 对象 {}）。 */
public record BuyerFavoriteClearStaleRequestDTO(Boolean dryRun) {}
