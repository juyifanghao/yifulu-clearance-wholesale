package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;

public record PrepayResponseDTO(
        String timeStamp,
        String nonceStr,
        String packageValue,
        String signType,
        String paySign) implements HttpData {}
