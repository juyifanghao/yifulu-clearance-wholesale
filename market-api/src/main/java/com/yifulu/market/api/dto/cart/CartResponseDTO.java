package com.yifulu.market.api.dto.cart;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;

public record CartResponseDTO(
        String id,
        long version,
        String ownerId,
        List<CartItemResponseDTO> items) implements HttpData {}
