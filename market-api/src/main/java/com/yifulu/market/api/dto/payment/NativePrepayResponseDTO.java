package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record NativePrepayResponseDTO(
        String codeUrl,
        String outTradeNo,
        boolean simulated,
        Instant expiresAt) implements HttpData {}
