package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;

/** 删除买家云端收货地址响应 DTO。 */
public record BuyerAddressDeleteResponseDTO(String id, boolean deleted, String promotedDefaultId)
        implements
            HttpData {}
